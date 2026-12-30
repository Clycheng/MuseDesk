use crate::config;
use crate::sidecar_state::{LogEntry, NodeStatusSnapshot};
use crate::tray::TrayController;
use crate::{open_workbench_window, AppState};
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use url::Url;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    pub server_url: String,
    pub musedesk_home: String,
    pub autostart: bool,
    pub app_version: String,
    pub platform: String,
}

/// Defense-in-depth window check complementing `capabilities/control.json`.
fn ensure_control_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "control" {
        return Err("forbidden: IPC is strictly restricted to the local control window".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn get_status(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<NodeStatusSnapshot, String> {
    ensure_control_window(&window)?;
    Ok(state.sidecar.snapshot())
}

#[tauri::command]
pub fn get_logs(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<LogEntry>, String> {
    ensure_control_window(&window)?;
    Ok(state.sidecar.logs())
}

#[tauri::command]
pub fn clear_logs(window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    ensure_control_window(&window)?;
    state.sidecar.clear_logs();
    Ok(())
}

#[tauri::command]
pub async fn start_node(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<NodeStatusSnapshot, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    tauri::async_runtime::spawn_blocking(move || sidecar.start())
        .await
        .map_err(|e| format!("启动节点任务执行中断: {e}"))?
}

#[tauri::command]
pub async fn stop_node(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<NodeStatusSnapshot, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    tauri::async_runtime::spawn_blocking(move || sidecar.stop())
        .await
        .map_err(|e| format!("停止节点任务执行中断: {e}"))?
}

#[tauri::command]
pub async fn restart_node(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<NodeStatusSnapshot, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    tauri::async_runtime::spawn_blocking(move || sidecar.restart())
        .await
        .map_err(|e| format!("重启节点任务执行中断: {e}"))?
}

#[tauri::command]
pub async fn pair_node(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    server_url: String,
    code: String,
    host_name: Option<String>,
    force: Option<bool>,
) -> Result<NodeStatusSnapshot, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let url_store = Arc::clone(&state.server_url);
    let canonical = config::validate_server_url(&server_url)?;
    let force_repair = force.unwrap_or(false);

    let result = tauri::async_runtime::spawn_blocking(move || {
        sidecar.pair(&canonical, &code, host_name.as_deref(), force_repair)
    })
    .await
    .map_err(|e| format!("配对任务执行中断: {e}"))??;

    if let Ok(mut guard) = url_store.write() {
        *guard = result.server_url.clone();
    }
    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(target) = config::workbench_url(&result.server_url) {
            let _ = main_win.navigate(target);
        }
    }
    Ok(result)
}

#[tauri::command]
pub fn get_settings(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<DesktopSettings, String> {
    ensure_control_window(&window)?;
    let server_url = state.current_server_url();
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    Ok(DesktopSettings {
        server_url,
        musedesk_home: state.sidecar.musedesk_home().display().to_string(),
        autostart,
        app_version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
    })
}

#[tauri::command]
pub fn update_server_url(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    server_url: String,
) -> Result<DesktopSettings, String> {
    ensure_control_window(&window)?;
    let mut cfg = config::load_desktop_config(state.sidecar.musedesk_home());
    cfg.server_url = server_url;
    let saved = config::save_desktop_config(state.sidecar.musedesk_home(), &cfg)?;

    if let Ok(mut guard) = state.server_url.write() {
        *guard = saved.server_url.clone();
    }
    state.sidecar.update_server_url(saved.server_url.clone());

    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(target) = config::workbench_url(&saved.server_url) {
            let _ = main_win.navigate(target);
        }
    }

    get_settings(app, window, state)
}

#[tauri::command]
pub fn set_autostart(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    ensure_control_window(&window)?;
    let autolaunch = app.autolaunch();
    let res = if enabled {
        autolaunch.enable()
    } else {
        autolaunch.disable()
    };
    let actual = autolaunch.is_enabled().unwrap_or(!enabled);
    if let Some(ctrl) = app.try_state::<TrayController<tauri::Wry>>() {
        ctrl.set_autostart_checked(actual);
    }
    res.map_err(|e| format!("更新开机自启设置失败: {e}"))?;
    Ok(actual)
}

#[tauri::command]
pub fn open_workbench(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    ensure_control_window(&window)?;
    open_workbench_window(&app, &state)
}

#[tauri::command]
pub fn open_external_url(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
) -> Result<(), String> {
    ensure_control_window(&window)?;
    let parsed = Url::parse(url.trim()).map_err(|_| "外部链接格式无效".to_string())?;
    if !config::is_safe_external_url(&parsed) {
        return Err("出于安全考虑，仅支持打开无内嵌凭据的 http(s) 链接".to_string());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| format!("打开系统浏览器失败: {e}"))
}
