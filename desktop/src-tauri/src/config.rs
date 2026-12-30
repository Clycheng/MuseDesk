use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use url::{Host, Url};

pub const DEFAULT_SERVER_URL: &str = "https://musedesk.cc";
const DESKTOP_CONFIG_FILE: &str = "desktop.json";
const NODE_CONFIG_FILE: &str = "node.json";
static TMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);
static DESKTOP_CONFIG_IO_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    pub server_url: String,
    #[serde(default = "default_true")]
    pub auto_open_workbench: bool,
    #[serde(default)]
    pub last_low_disk_notice_at: i64,
    #[serde(default)]
    pub last_update_check_at: i64,
    #[serde(default = "default_true")]
    pub notifications_enabled: bool,
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String,
    #[serde(default = "default_true")]
    pub global_shortcut_enabled: bool,
    #[serde(default)]
    pub main_window_bounds: Option<crate::window_state::WindowBounds>,
}

fn default_true() -> bool { true }
fn default_theme_mode() -> String { "system".to_string() }

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            server_url: DEFAULT_SERVER_URL.to_string(),
            auto_open_workbench: true,
            last_low_disk_notice_at: 0,
            last_update_check_at: 0,
            notifications_enabled: true,
            theme_mode: default_theme_mode(),
            global_shortcut_enabled: true,
            main_window_bounds: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NodeBindingInfo {
    pub server_url: String,
    pub host_id: String,
    pub host_name: String,
    pub default_workspace: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawNodeConfig {
    #[serde(default)]
    server_url: String,
    #[serde(default)]
    host_id: String,
    #[serde(default)]
    device_token: String,
    #[serde(default)]
    host_name: String,
    #[serde(default)]
    default_workspace: String,
}

/// Parses `--musedesk-home <DIR>` or `--musedesk-home=<DIR>` from CLI args.
pub fn parse_cli_home_arg(args: &[String]) -> Option<String> {
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--musedesk-home" {
            if let Some(val) = iter.next() {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        } else if let Some(val) = arg.strip_prefix("--musedesk-home=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeHome {
    pub path: PathBuf,
    /// True when the user explicitly overrode `MUSEDESK_HOME` to a non-default
    /// directory (via `--musedesk-home`, `MUSEDESK_DESKTOP_HOME`, or `MUSEDESK_HOME`),
    /// allowing isolated QA/dev/multi-profile instances to coexist alongside a
    /// default installed `MuseDesk.app`.
    pub is_isolated_override: bool,
}

/// Resolves the effective MUSEDESK_HOME directory with strict priority:
/// 1. CLI `--musedesk-home`
/// 2. `MUSEDESK_DESKTOP_HOME`
/// 3. `MUSEDESK_HOME`
/// 4. `<user_home>/.musedesk`
pub fn resolve_musedesk_home_detail(
    cli_override: Option<&str>,
    desktop_env: Option<&str>,
    node_env: Option<&str>,
) -> Result<RuntimeHome, String> {
    let default_home = dirs::home_dir().map(|h| h.join(".musedesk"));
    for candidate in [cli_override, desktop_env, node_env].into_iter().flatten() {
        let trimmed = candidate.trim();
        if !trimmed.is_empty() {
            let resolved = normalize_dir_path(Path::new(trimmed))?;
            let is_isolated_override = default_home
                .as_ref()
                .map(|def| !paths_equivalent(&resolved, def))
                .unwrap_or(true);
            return Ok(RuntimeHome {
                path: resolved,
                is_isolated_override,
            });
        }
    }
    let path = default_home.ok_or_else(|| "无法解析当前用户主目录".to_string())?;
    Ok(RuntimeHome {
        path,
        is_isolated_override: false,
    })
}

pub fn resolve_runtime_musedesk_home() -> Result<RuntimeHome, String> {
    let args: Vec<String> = std::env::args().collect();
    let cli_home = parse_cli_home_arg(&args);
    let desktop_env = std::env::var("MUSEDESK_DESKTOP_HOME").ok();
    let node_env = std::env::var("MUSEDESK_HOME").ok();
    resolve_musedesk_home_detail(
        cli_home.as_deref(),
        desktop_env.as_deref(),
        node_env.as_deref(),
    )
}

fn paths_equivalent(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

fn normalize_dir_path(path: &Path) -> Result<PathBuf, String> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        let cwd = std::env::current_dir()
            .map_err(|e| format!("无法获取当前工作目录以解析数据路径: {e}"))?;
        Ok(cwd.join(path))
    }
}

/// Validates and canonicalizes a MuseDesk server URL.
/// Rules:
/// - Allows any valid `https://` URL without embedded credentials.
/// - Allows `http://` ONLY for loopback (`localhost`, `127.0.0.1`, `[::1]`).
/// - Rejects `javascript:`, `file:`, `data:`, embedded credentials, and non-loopback `http://`.
/// - Returns canonical origin string (`scheme://host[:port]`).
pub fn validate_server_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("服务器地址不能为空".to_string());
    }

    let parsed = Url::parse(trimmed).map_err(|_| "服务器地址格式无效".to_string())?;

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("服务器地址不允许包含内嵌账号或密码".to_string());
    }

    let scheme = parsed.scheme();
    let host = parsed
        .host()
        .ok_or_else(|| "服务器地址缺少有效主机名".to_string())?;

    match scheme {
        "https" => {}
        "http" => {
            if !is_loopback_host(&host) {
                return Err(
                    "出于安全考虑，公网地址必须使用 https://（仅本机联调允许 http://127.0.0.1 或 http://localhost）"
                        .to_string(),
                );
            }
        }
        _ => {
            return Err(format!(
                "不支持的地址协议 \"{scheme}://\"，仅支持 https:// 或本机 http://127.0.0.1"
            ));
        }
    }

    let host_str = match host {
        Host::Domain(d) => {
            if d.is_empty() || d.contains(char::is_whitespace) {
                return Err("服务器主机名无效".to_string());
            }
            d.to_ascii_lowercase()
        }
        Host::Ipv4(ip) => ip.to_string(),
        Host::Ipv6(ip) => format!("[{ip}]"),
    };

    let canonical = match parsed.port() {
        Some(port) => format!("{scheme}://{host_str}:{port}"),
        None => format!("{scheme}://{host_str}"),
    };
    Ok(canonical)
}

fn is_loopback_host(host: &Host<&str>) -> bool {
    match host {
        Host::Domain(d) => d.eq_ignore_ascii_case("localhost"),
        Host::Ipv4(ip) => *ip == Ipv4Addr::LOCALHOST,
        Host::Ipv6(ip) => *ip == Ipv6Addr::LOCALHOST,
    }
}

/// Builds the validated `/app` workbench URL from a configured server URL.
pub fn workbench_url(server_url: &str) -> Result<Url, String> {
    let origin = validate_server_url(server_url)?;
    Url::parse(&format!("{origin}/app")).map_err(|e| format!("构造工作台地址失败: {e}"))
}

/// Checks whether `target` shares exact scheme + host + effective port with `server_url`.
pub fn is_same_origin(target: &Url, server_url: &str) -> bool {
    let Ok(origin) = validate_server_url(server_url) else {
        return false;
    };
    let Ok(base) = Url::parse(&origin) else {
        return false;
    };
    target.scheme() == base.scheme()
        && target.host() == base.host()
        && target.port_or_known_default() == base.port_or_known_default()
}

/// Checks whether a URL is safe to hand off to the system browser.
pub fn is_safe_external_url(target: &Url) -> bool {
    matches!(target.scheme(), "https" | "http")
        && target.username().is_empty()
        && target.password().is_none()
        && target.host().is_some()
}

/// Reads `<musedesk_home>/desktop.json`, falling back to `node.json`'s `serverUrl` or default.
pub fn load_desktop_config(musedesk_home: &Path) -> DesktopConfig {
    let path = musedesk_home.join(DESKTOP_CONFIG_FILE);
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut cfg) = serde_json::from_str::<DesktopConfig>(&raw) {
            if let Ok(valid) = validate_server_url(&cfg.server_url) {
                cfg.server_url = valid;
                cfg.theme_mode = normalize_persisted_theme(&cfg.theme_mode);
                return cfg;
            }
        }
    }
    if let Some(binding) = read_node_binding(musedesk_home) {
        if let Ok(valid) = validate_server_url(&binding.server_url) {
            return DesktopConfig {
                server_url: valid,
                ..DesktopConfig::default()
            };
        }
    }
    DesktopConfig::default()
}

/// Serializes read-modify-write updates on `<musedesk_home>/desktop.json`.
pub fn update_desktop_config(
    musedesk_home: &Path,
    mutate: impl FnOnce(&mut DesktopConfig),
) -> Result<DesktopConfig, String> {
    let _guard = DESKTOP_CONFIG_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut cfg = load_desktop_config(musedesk_home);
    mutate(&mut cfg);
    save_desktop_config_unlocked(musedesk_home, &cfg)
}

/// Persists `<musedesk_home>/desktop.json` atomically.
pub fn save_desktop_config(
    musedesk_home: &Path,
    cfg: &DesktopConfig,
) -> Result<DesktopConfig, String> {
    let _guard = DESKTOP_CONFIG_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    save_desktop_config_unlocked(musedesk_home, cfg)
}

fn normalize_persisted_theme(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "light" => "light".to_string(),
        "dark" => "dark".to_string(),
        _ => "system".to_string(),
    }
}

fn save_desktop_config_unlocked(
    musedesk_home: &Path,
    cfg: &DesktopConfig,
) -> Result<DesktopConfig, String> {
    let canonical_url = validate_server_url(&cfg.server_url)?;
    let sanitized = DesktopConfig {
        server_url: canonical_url,
        auto_open_workbench: cfg.auto_open_workbench,
        last_low_disk_notice_at: cfg.last_low_disk_notice_at,
        last_update_check_at: cfg.last_update_check_at,
        notifications_enabled: cfg.notifications_enabled,
        theme_mode: normalize_persisted_theme(&cfg.theme_mode),
        global_shortcut_enabled: cfg.global_shortcut_enabled,
        main_window_bounds: cfg.main_window_bounds.clone(),
    };
    fs::create_dir_all(musedesk_home).map_err(|e| format!("创建配置目录失败: {e}"))?;
    let target = musedesk_home.join(DESKTOP_CONFIG_FILE);
    let seq = TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = musedesk_home.join(format!("{DESKTOP_CONFIG_FILE}.{}.{seq}.tmp", std::process::id()));
    let payload = serde_json::to_string_pretty(&sanitized).map_err(|e| format!("序列化配置失败: {e}"))?;
    let mut open_opts = OpenOptions::new();
    open_opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open_opts.mode(0o600);
    }
    let mut file = open_opts.open(&tmp).map_err(|e| format!("创建临时配置文件失败: {e}"))?;
    if let Err(e) = file.write_all(payload.as_bytes()).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&tmp);
        return Err(format!("写入临时配置文件失败: {e}"));
    }
    drop(file);
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存配置文件失败: {e}")
    })?;
    Ok(sanitized)
}

/// Read-only inspection of `<musedesk_home>/node.json` matching Go's `config.HasActiveBinding`.
pub fn read_node_binding(musedesk_home: &Path) -> Option<NodeBindingInfo> {
    let path = musedesk_home.join(NODE_CONFIG_FILE);
    let raw = fs::read_to_string(path).ok()?;
    let parsed: RawNodeConfig = serde_json::from_str(&raw).ok()?;
    if parsed.host_id.trim().is_empty() || parsed.device_token.trim().is_empty() {
        return None;
    }
    Some(NodeBindingInfo {
        server_url: parsed.server_url.trim().to_string(),
        host_id: parsed.host_id.trim().to_string(),
        host_name: parsed.host_name.trim().to_string(),
        default_workspace: parsed.default_workspace.trim().to_string(),
    })
}
