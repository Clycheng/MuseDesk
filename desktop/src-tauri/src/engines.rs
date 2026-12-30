use crate::engines_store::{
    default_accent_color, default_context_window, ensure_engines_array_mut, now_epoch_ms,
    read_engines_root_locked, summarize_engines, write_engines_root_locked, ENGINES_IO_LOCK,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::Path;
use url::{Host, Url};

#[cfg(test)]
pub use crate::engines_store::mask_api_key;

const MIN_CONTEXT_WINDOW: u32 = 4_096;
const MAX_CONTEXT_WINDOW: u32 = 2_000_000;
const RESERVED_BUILTIN_IDS: [&str; 3] = ["claude", "codex", "antigravity"];

/// Secret-free public representation returned over Tauri IPC.
/// Structurally omits `apiKey` so plaintext secrets can never be serialized to the UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PublicApiEngine {
    pub id: String,
    pub display_name: String,
    pub kind: String,
    pub provider: String,
    pub base_url: String,
    pub model: String,
    pub context_window: u32,
    pub accent_color: String,
    pub enabled: bool,
    pub enable_tools: bool,
    pub has_api_key: bool,
    pub api_key_preview: String,
    pub env_var_missing: bool,
    pub ready_for_tenants: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiEnginesSummary {
    pub engines: Vec<PublicApiEngine>,
    pub ready_count: usize,
    pub other_engine_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertApiEngineInput {
    pub id: String,
    pub display_name: String,
    pub kind: String,
    pub provider: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub clear_api_key: bool,
    #[serde(default)]
    pub context_window: u32,
    #[serde(default)]
    pub accent_color: String,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub enable_tools: Option<bool>,
}

pub(crate) fn is_pure_api_kind(kind: &str) -> bool {
    matches!(kind, "api_openai" | "api_anthropic")
}

/// Validates custom engine slug matching Go's `protocol.ValidateCustomEngineID`:
/// `^[a-z0-9][a-z0-9_-]{1,39}$` and rejects built-in IDs (`claude`, `codex`, `antigravity`).
pub fn validate_custom_engine_id(raw: &str) -> Result<String, String> {
    let clean = raw.trim().to_ascii_lowercase();
    let bytes = clean.as_bytes();
    if bytes.len() < 2 || bytes.len() > 40 {
        return Err("引擎 ID 长度需为 2–40 位小写字母/数字/下划线/短横线".to_string());
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return Err("引擎 ID 必须以小写字母或数字开头".to_string());
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
    {
        return Err("引擎 ID 仅允许小写字母、数字、下划线或短横线".to_string());
    }
    if RESERVED_BUILTIN_IDS.contains(&clean.as_str()) {
        return Err(format!("引擎 ID \"{clean}\" 为内置引擎保留名称，请换一个 ID"));
    }
    Ok(clean)
}

/// Validates an API base URL while preserving its path (e.g. `/v1` or `/compatible-mode/v1`).
/// Allows any valid `https://` URL without credentials, or `http://` ONLY on loopback.
pub fn validate_api_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("接口地址（Base URL）不能为空".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("接口地址不能包含控制字符".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "接口地址格式无效".to_string())?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("接口地址不允许包含内嵌账号或密码".to_string());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("接口地址不能包含查询参数或锚点".to_string());
    }
    let host = parsed
        .host()
        .ok_or_else(|| "接口地址缺少有效主机名".to_string())?;
    match parsed.scheme() {
        "https" => {}
        "http" => {
            if !is_loopback_host(&host) {
                return Err(
                    "公网模型接口必须使用 https://（仅本机 Ollama/联调允许 http://127.0.0.1 或 http://localhost）"
                        .to_string(),
                );
            }
        }
        other => {
            return Err(format!(
                "不支持的接口协议 \"{other}://\"，仅支持 https:// 或本机 http://127.0.0.1"
            ));
        }
    }

    let host_str = match host {
        Host::Domain(d) => {
            if d.is_empty() || d.contains(char::is_whitespace) {
                return Err("接口主机名无效".to_string());
            }
            d.to_ascii_lowercase()
        }
        Host::Ipv4(ip) => ip.to_string(),
        Host::Ipv6(ip) => format!("[{ip}]"),
    };
    let origin = match parsed.port() {
        Some(port) => format!("{}://{host_str}:{port}", parsed.scheme()),
        None => format!("{}://{host_str}", parsed.scheme()),
    };
    let path = parsed.path().trim_end_matches('/');
    if path.is_empty() {
        Ok(origin)
    } else {
        Ok(format!("{origin}{path}"))
    }
}

fn is_loopback_host(host: &Host<&str>) -> bool {
    match host {
        Host::Domain(d) => d.eq_ignore_ascii_case("localhost"),
        Host::Ipv4(ip) => *ip == Ipv4Addr::LOCALHOST,
        Host::Ipv6(ip) => *ip == Ipv6Addr::LOCALHOST,
    }
}

pub fn allows_empty_api_key(provider: &str, base_url: &str) -> bool {
    if provider.trim().eq_ignore_ascii_case("ollama") {
        return true;
    }
    Url::parse(base_url.trim())
        .ok()
        .and_then(|u| u.host().map(|h| is_loopback_host(&h)))
        .unwrap_or(false)
}

/// Reads `$MUSEDESK_HOME/engines.json` and returns a secret-free summary of pure API engines.
pub fn list_api_engines(musedesk_home: &Path) -> Result<ApiEnginesSummary, String> {
    let _guard = ENGINES_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let root = read_engines_root_locked(musedesk_home)?;
    Ok(summarize_engines(&root))
}

/// Atomically creates or updates a pure API engine inside `$MUSEDESK_HOME/engines.json` (`0600`),
/// preserving all non-API engines (`plugin_cli`, `claude_compat`) and any unknown JSON fields.
pub fn upsert_api_engine(
    musedesk_home: &Path,
    input: &UpsertApiEngineInput,
) -> Result<ApiEnginesSummary, String> {
    let id = validate_custom_engine_id(&input.id)?;
    let display_name = validate_short_text(&input.display_name, "显示名称", 64)?;
    let kind = input.kind.trim();
    if !is_pure_api_kind(kind) {
        return Err("桌面端仅支持配置纯 API 引擎（api_openai 或 api_anthropic）".to_string());
    }
    let provider_raw = input.provider.trim().to_ascii_lowercase();
    let provider = if provider_raw.is_empty() {
        "custom".to_string()
    } else {
        validate_short_text(&provider_raw, "服务商标识", 40)?
    };
    let base_url = validate_api_base_url(&input.base_url)?;
    let model = validate_short_text(&input.model, "模型名称", 128)?;
    let incoming_key = input.api_key.trim();
    if incoming_key.chars().any(|c| c.is_control()) {
        return Err("API Key 不能包含换行或控制字符".to_string());
    }

    let _guard = ENGINES_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut root = read_engines_root_locked(musedesk_home)?;
    let engines = ensure_engines_array_mut(&mut root)?;

    let existing_idx = engines.iter().position(|entry| {
        entry
            .get("id")
            .and_then(Value::as_str)
            .map(|s| s.eq_ignore_ascii_case(&id))
            .unwrap_or(false)
    });

    let mut target_obj = if let Some(idx) = existing_idx {
        let existing_kind = engines[idx]
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or("");
        if !existing_kind.is_empty() && !is_pure_api_kind(existing_kind) {
            return Err(format!(
                "引擎 ID \"{id}\" 已被其他类型引擎（{existing_kind}）占用，请更换其他 ID"
            ));
        }
        engines[idx].as_object().cloned().unwrap_or_default()
    } else {
        Map::new()
    };

    let existing_key = target_obj
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let final_key = if input.clear_api_key {
        String::new()
    } else if !incoming_key.is_empty() {
        incoming_key.to_string()
    } else {
        existing_key
    };

    if final_key.is_empty() && !allows_empty_api_key(&provider, &base_url) {
        return Err("云端模型接口需要填写 API Key（仅 Ollama / 本机 localhost 可留空）".to_string());
    }

    let context_window = if input.context_window == 0 {
        default_context_window(&provider)
    } else {
        input
            .context_window
            .clamp(MIN_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW)
    };
    let accent_color = {
        let trimmed = input.accent_color.trim();
        if trimmed.is_empty() {
            default_accent_color(&provider).to_string()
        } else {
            validate_short_text(trimmed, "主题色", 24)?
        }
    };
    let enabled = input.enabled.unwrap_or(true);
    let enable_tools = input.enable_tools.unwrap_or(true);
    let now = now_epoch_ms();
    let created_at = target_obj
        .get("createdAt")
        .and_then(Value::as_i64)
        .filter(|v| *v > 0)
        .unwrap_or(now);

    target_obj.insert("id".to_string(), Value::String(id));
    target_obj.insert("displayName".to_string(), Value::String(display_name));
    target_obj.insert("kind".to_string(), Value::String(kind.to_string()));
    target_obj.insert("provider".to_string(), Value::String(provider));
    target_obj.insert("baseUrl".to_string(), Value::String(base_url));
    target_obj.insert("model".to_string(), Value::String(model));
    if final_key.is_empty() {
        target_obj.remove("apiKey");
    } else {
        target_obj.insert("apiKey".to_string(), Value::String(final_key));
    }
    target_obj.insert("contextWindow".to_string(), Value::from(context_window));
    target_obj.insert("accentColor".to_string(), Value::String(accent_color));
    target_obj.insert("enabled".to_string(), Value::Bool(enabled));
    target_obj.insert("enableTools".to_string(), Value::Bool(enable_tools));
    if !target_obj.contains_key("source") {
        target_obj.insert("source".to_string(), Value::String("local".to_string()));
    }
    target_obj.insert("createdAt".to_string(), Value::from(created_at));
    target_obj.insert("updatedAt".to_string(), Value::from(now));

    if let Some(idx) = existing_idx {
        engines[idx] = Value::Object(target_obj);
    } else {
        engines.push(Value::Object(target_obj));
    }

    write_engines_root_locked(musedesk_home, &root)?;
    Ok(summarize_engines(&root))
}

/// Deletes a pure API engine from `$MUSEDESK_HOME/engines.json`, refusing to touch non-API entries.
pub fn delete_api_engine(musedesk_home: &Path, raw_id: &str) -> Result<ApiEnginesSummary, String> {
    let id = validate_custom_engine_id(raw_id)?;
    let _guard = ENGINES_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut root = read_engines_root_locked(musedesk_home)?;
    let engines = ensure_engines_array_mut(&mut root)?;

    let idx = engines
        .iter()
        .position(|entry| {
            entry
                .get("id")
                .and_then(Value::as_str)
                .map(|s| s.eq_ignore_ascii_case(&id))
                .unwrap_or(false)
        })
        .ok_or_else(|| format!("未找到模型引擎 \"{id}\""))?;

    let kind = engines[idx]
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("");
    if !is_pure_api_kind(kind) {
        return Err(format!(
            "引擎 \"{id}\" 类型为 {kind}，请在终端或主工作台管理，桌面端不删除非 API 引擎"
        ));
    }

    engines.remove(idx);
    write_engines_root_locked(musedesk_home, &root)?;
    Ok(summarize_engines(&root))
}

fn validate_short_text(raw: &str, label: &str, max_chars: usize) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{label}不能为空"));
    }
    if trimmed.chars().count() > max_chars {
        return Err(format!("{label}不能超过 {max_chars} 个字符"));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(format!("{label}不能包含控制字符"));
    }
    Ok(trimmed.to_string())
}
