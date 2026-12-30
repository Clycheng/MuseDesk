use crate::commands::ensure_control_window;
use crate::config;
use crate::connectivity::{self, ServerHealthProbeResult};
use crate::shortcuts::{self, GlobalShortcutStatus, ShortcutStateHolder};
use crate::window_state::{WindowBounds, WindowBoundsSaver};
use crate::AppState;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, State, WebviewWindow};

pub struct WaveD5State {
    pub shortcut: ShortcutStateHolder,
    pub window_saver: Arc<WindowBoundsSaver>,
}

impl WaveD5State {
    pub fn new(
        musedesk_home: PathBuf,
        initial_shortcut_enabled: bool,
        initial_bounds: Option<WindowBounds>,
    ) -> Arc<Self> {
        Arc::new(Self {
            shortcut: ShortcutStateHolder::new(initial_shortcut_enabled),
            window_saver: WindowBoundsSaver::new(musedesk_home, initial_bounds),
        })
    }
}

pub fn normalize_theme_mode(raw: &str) -> Result<String, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "system" => Ok("system".to_string()),
        "light" => Ok("light".to_string()),
        "dark" => Ok("dark".to_string()),
        other => Err(format!(
            "不支持的主题模式 \"{other}\"，仅支持 system / light / dark"
        )),
    }
}

#[tauri::command]
pub async fn probe_server_health(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    server_url: Option<String>,
) -> Result<ServerHealthProbeResult, String> {
    ensure_control_window(&window)?;
    let target = server_url
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| state.current_server_url());
    let app_version = app.package_info().version.to_string();

    tauri::async_runtime::spawn_blocking(move || {
        connectivity::probe_server_health(&target, &app_version)
    })
    .await
    .map_err(|e| format!("服务端连通探测任务中断: {e}"))?
}

#[tauri::command]
pub async fn set_global_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<GlobalShortcutStatus, String> {
    ensure_control_window(&window)?;
    let home = state.sidecar.musedesk_home().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        config::update_desktop_config(&home, |cfg| {
            cfg.global_shortcut_enabled = enabled;
        })
    })
    .await
    .map_err(|e| format!("保存快捷键设置中断: {e}"))??;

    let status = shortcuts::apply_global_shortcut(&app, &state.d5.shortcut, enabled);
    if let Some(ref conflict) = status.conflict_message {
        state.sidecar.push_system_log(conflict.clone());
    }
    Ok(status)
}

#[tauri::command]
pub fn get_shortcut_status(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<GlobalShortcutStatus, String> {
    ensure_control_window(&window)?;
    Ok(state.d5.shortcut.snapshot())
}

#[tauri::command]
pub async fn set_theme_mode(
    window: WebviewWindow,
    state: State<'_, AppState>,
    theme_mode: String,
) -> Result<String, String> {
    ensure_control_window(&window)?;
    let normalized = normalize_theme_mode(&theme_mode)?;
    let home = state.sidecar.musedesk_home().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let saved = config::update_desktop_config(&home, |cfg| {
            cfg.theme_mode = normalized;
        })?;
        Ok(saved.theme_mode)
    })
    .await
    .map_err(|e| format!("保存主题设置中断: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_valid_theme_modes_and_rejects_invalid() {
        assert_eq!(normalize_theme_mode("SYSTEM").unwrap(), "system");
        assert_eq!(normalize_theme_mode(" light ").unwrap(), "light");
        assert_eq!(normalize_theme_mode("Dark").unwrap(), "dark");
        assert!(normalize_theme_mode("neon").is_err());
        assert!(normalize_theme_mode("").is_err());
    }
}
