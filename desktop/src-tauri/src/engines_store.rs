use crate::engines::{allows_empty_api_key, is_pure_api_kind, ApiEnginesSummary, PublicApiEngine};
use serde_json::{Map, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const ENGINES_FILE_NAME: &str = "engines.json";
const ENGINES_FILE_VERSION: i64 = 1;

pub(crate) static ENGINES_IO_LOCK: Mutex<()> = Mutex::new(());
static ENGINES_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Exact mirror of Go's `config.MaskAPIKey`: never returns plaintext secrets.
pub fn mask_api_key(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if parse_env_var_ref(trimmed).is_some() {
        return trimmed.to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "****".to_string();
    }
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    let prefix = if trimmed.starts_with("sk-ant-") && chars.len() > 11 {
        "sk-ant-".to_string()
    } else if trimmed.starts_with("sk-") && chars.len() > 7 {
        "sk-".to_string()
    } else {
        chars[..3].iter().collect()
    };
    format!("{prefix}****{suffix}")
}

pub(crate) fn parse_env_var_ref(raw: &str) -> Option<&str> {
    let rest = raw.strip_prefix('$')?;
    let bytes = rest.as_bytes();
    if bytes.is_empty() {
        return None;
    }
    let first = bytes[0];
    if !(first.is_ascii_alphabetic() || first == b'_') {
        return None;
    }
    if bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_')
    {
        Some(rest)
    } else {
        None
    }
}

pub(crate) fn default_context_window(provider: &str) -> u32 {
    match provider.trim().to_ascii_lowercase().as_str() {
        "anthropic" => 200_000,
        "ollama" => 32_768,
        _ => 128_000,
    }
}

pub(crate) fn default_accent_color(provider: &str) -> &'static str {
    match provider.trim().to_ascii_lowercase().as_str() {
        "deepseek" => "#2563eb",
        "kimi" => "#7c3aed",
        "qwen" => "#0891b2",
        "openai" => "#059669",
        "anthropic" => "#ea580c",
        "ollama" => "#475569",
        _ => "#0284c7",
    }
}

pub(crate) fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn read_engines_root_locked(musedesk_home: &Path) -> Result<Map<String, Value>, String> {
    let path = musedesk_home.join(ENGINES_FILE_NAME);
    if !path.exists() {
        let mut root = Map::new();
        root.insert("version".to_string(), Value::from(ENGINES_FILE_VERSION));
        root.insert("engines".to_string(), Value::Array(Vec::new()));
        return Ok(root);
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取 engines.json 失败: {e}"))?;
    if raw.trim().is_empty() {
        let mut root = Map::new();
        root.insert("version".to_string(), Value::from(ENGINES_FILE_VERSION));
        root.insert("engines".to_string(), Value::Array(Vec::new()));
        return Ok(root);
    }
    let parsed: Value =
        serde_json::from_str(&raw).map_err(|e| format!("解析 engines.json 失败: {e}"))?;
    let mut obj = parsed
        .as_object()
        .cloned()
        .ok_or_else(|| "engines.json 顶层必须为 JSON 对象".to_string())?;
    if !obj.contains_key("version") {
        obj.insert("version".to_string(), Value::from(ENGINES_FILE_VERSION));
    }
    if !obj.contains_key("engines") {
        obj.insert("engines".to_string(), Value::Array(Vec::new()));
    }
    Ok(obj)
}

pub(crate) fn ensure_engines_array_mut(
    root: &mut Map<String, Value>,
) -> Result<&mut Vec<Value>, String> {
    let entry = root
        .entry("engines".to_string())
        .or_insert_with(|| Value::Array(Vec::new()));
    entry
        .as_array_mut()
        .ok_or_else(|| "engines.json 中的 engines 字段必须为数组".to_string())
}

pub(crate) fn write_engines_root_locked(
    musedesk_home: &Path,
    root: &Map<String, Value>,
) -> Result<(), String> {
    fs::create_dir_all(musedesk_home).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let target = musedesk_home.join(ENGINES_FILE_NAME);
    let seq = ENGINES_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = musedesk_home.join(format!(
        "{ENGINES_FILE_NAME}.{}.{seq}.tmp",
        std::process::id()
    ));
    let payload = serde_json::to_string_pretty(&Value::Object(root.clone()))
        .map_err(|e| format!("序列化 engines.json 失败: {e}"))?;

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(&tmp)
        .map_err(|e| format!("创建 engines.json 临时文件失败: {e}"))?;
    if let Err(e) = file
        .write_all(payload.as_bytes())
        .and_then(|()| file.sync_all())
    {
        drop(file);
        let _ = fs::remove_file(&tmp);
        return Err(format!("写入 engines.json 临时文件失败: {e}"));
    }
    drop(file);
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存 engines.json 失败: {e}")
    })
}

pub(crate) fn summarize_engines(root: &Map<String, Value>) -> ApiEnginesSummary {
    let mut api_engines = Vec::new();
    let mut other_engine_count = 0usize;

    if let Some(arr) = root.get("engines").and_then(Value::as_array) {
        for item in arr {
            let Some(obj) = item.as_object() else {
                continue;
            };
            let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("");
            if !is_pure_api_kind(kind) {
                other_engine_count += 1;
                continue;
            }
            let id = obj.get("id").and_then(Value::as_str).unwrap_or("").trim();
            if id.is_empty() {
                continue;
            }
            let provider = obj
                .get("provider")
                .and_then(Value::as_str)
                .unwrap_or("custom")
                .trim()
                .to_string();
            let base_url = obj
                .get("baseUrl")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let model = obj
                .get("model")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let raw_key = obj
                .get("apiKey")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let env_var_missing = parse_env_var_ref(raw_key)
                .map(|name| {
                    std::env::var(name)
                        .map(|v| v.trim().is_empty())
                        .unwrap_or(true)
                })
                .unwrap_or(false);
            let has_api_key = !raw_key.is_empty();
            let enabled = obj.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            let ready_for_tenants = enabled
                && !base_url.is_empty()
                && !model.is_empty()
                && (allows_empty_api_key(&provider, &base_url)
                    || (has_api_key && !env_var_missing));

            api_engines.push(PublicApiEngine {
                id: id.to_string(),
                display_name: obj
                    .get("displayName")
                    .and_then(Value::as_str)
                    .unwrap_or(id)
                    .to_string(),
                kind: kind.to_string(),
                provider: provider.clone(),
                base_url,
                model,
                context_window: obj
                    .get("contextWindow")
                    .and_then(Value::as_u64)
                    .map(|n| n as u32)
                    .filter(|n| *n > 0)
                    .unwrap_or_else(|| default_context_window(&provider)),
                accent_color: obj
                    .get("accentColor")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| default_accent_color(&provider))
                    .to_string(),
                enabled,
                enable_tools: obj
                    .get("enableTools")
                    .and_then(Value::as_bool)
                    .unwrap_or(true),
                has_api_key,
                api_key_preview: mask_api_key(raw_key),
                env_var_missing,
                ready_for_tenants,
                created_at: obj.get("createdAt").and_then(Value::as_i64).unwrap_or(0),
                updated_at: obj.get("updatedAt").and_then(Value::as_i64).unwrap_or(0),
            });
        }
    }

    let ready_count = api_engines.iter().filter(|e| e.ready_for_tenants).count();
    ApiEnginesSummary {
        engines: api_engines,
        ready_count,
        other_engine_count,
    }
}
