use crate::config;
use crate::engines::{self, ApiEnginesSummary, UpsertApiEngineInput};
use crate::sidecar::SidecarManager;
use crate::sidecar_state::{LogEntry, NodeStatusKind, NodeStatusSnapshot};
use crate::tenants::{self, LocalTenantsSummary};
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
    pub notifications_enabled: bool,
    pub theme_mode: String,
    pub global_shortcut_enabled: bool,
    pub app_version: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMutationResult {
    pub summary: ApiEnginesSummary,
    pub reload_action: String,
    pub reload_message: String,
}

/// Defense-in-depth window check complementing `capabilities/control.json`.
pub(crate) fn ensure_control_window(window: &WebviewWindow) -> Result<(), String> {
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
    let desktop_cfg = config::load_desktop_config(state.sidecar.musedesk_home());
    Ok(DesktopSettings {
        server_url,
        musedesk_home: state.sidecar.musedesk_home().display().to_string(),
        autostart,
        notifications_enabled: desktop_cfg.notifications_enabled,
        theme_mode: desktop_cfg.theme_mode,
        global_shortcut_enabled: desktop_cfg.global_shortcut_enabled,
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
    let saved = config::update_desktop_config(state.sidecar.musedesk_home(), |cfg| {
        cfg.server_url = server_url;
    })?;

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

#[tauri::command]
pub async fn list_api_engines(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<ApiEnginesSummary, String> {
    ensure_control_window(&window)?;
    let home = state.sidecar.musedesk_home().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || engines::list_api_engines(&home))
        .await
        .map_err(|e| format!("读取模型引擎列表失败: {e}"))?
}

#[tauri::command]
pub async fn upsert_api_engine(
    window: WebviewWindow,
    state: State<'_, AppState>,
    input: UpsertApiEngineInput,
) -> Result<EngineMutationResult, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let home = sidecar.musedesk_home().to_path_buf();
    let engine_id = input.id.trim().to_ascii_lowercase();

    tauri::async_runtime::spawn_blocking(move || {
        let summary = engines::upsert_api_engine(&home, &input)?;
        // Never log API keys; log only engine ID and reload action.
        let (reload_action, reload_message) = apply_engine_reload(&sidecar);
        sidecar.push_system_log(format!(
            "已更新模型引擎配置 (id={engine_id}, reload={reload_action})"
        ));
        Ok(EngineMutationResult {
            summary,
            reload_action,
            reload_message,
        })
    })
    .await
    .map_err(|e| format!("保存模型引擎配置失败: {e}"))?
}

#[tauri::command]
pub async fn delete_api_engine(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<EngineMutationResult, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let home = sidecar.musedesk_home().to_path_buf();
    let clean_id = id.trim().to_ascii_lowercase();

    tauri::async_runtime::spawn_blocking(move || {
        let summary = engines::delete_api_engine(&home, &clean_id)?;
        let (reload_action, reload_message) = apply_engine_reload(&sidecar);
        sidecar.push_system_log(format!(
            "已删除模型引擎配置 (id={clean_id}, reload={reload_action})"
        ));
        Ok(EngineMutationResult {
            summary,
            reload_action,
            reload_message,
        })
    })
    .await
    .map_err(|e| format!("删除模型引擎配置失败: {e}"))?
}

#[tauri::command]
pub async fn list_local_tenants(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<LocalTenantsSummary, String> {
    ensure_control_window(&window)?;
    let home = state.sidecar.musedesk_home().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || tenants::scan_local_tenants(&home))
        .await
        .map_err(|e| format!("扫描本地租户目录失败: {e}"))?
}

pub(crate) fn apply_engine_reload(sidecar: &Arc<SidecarManager>) -> (String, String) {
    match sidecar.snapshot().status {
        NodeStatusKind::ExternalRunning => (
            "external_restart_required".to_string(),
            "配置已写入 engines.json；当前由外部 musedesk-node 托管，桌面端不会强杀外部进程，请手动重启外部节点使其生效"
                .to_string(),
        ),
        NodeStatusKind::Running | NodeStatusKind::Starting => match sidecar.restart() {
            Ok(_) => (
                "restarted".to_string(),
                "已保存并自动重启本地节点，新配置已生效".to_string(),
            ),
            Err(err) => (
                "restart_failed".to_string(),
                format!("配置已保存，但自动重启本地节点失败：{err}"),
            ),
        },
        _ => (
            "not_running".to_string(),
            "已保存模型配置，本地节点下次启动时将自动加载".to_string(),
        ),
    }
}
