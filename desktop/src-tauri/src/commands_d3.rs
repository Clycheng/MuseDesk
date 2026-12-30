use crate::commands::ensure_control_window;
use crate::commands_d4;
use crate::config;
use crate::maintenance::{
    self, MaintenanceConfig, MaintenanceReport, MaintenanceStatusPayload, MaintenanceSubcommand,
};
use crate::updater::{self, UpdateCheckResult};
use crate::AppState;
use std::sync::Arc;
use tauri::{AppHandle, State, WebviewWindow};

#[tauri::command]
pub async fn maintenance_status(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<MaintenanceStatusPayload, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let d4 = Arc::clone(&state.d4);
    let home = sidecar.musedesk_home().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let bin = sidecar.resolve_sidecar_binary()?;
        let report =
            maintenance::run_maintenance_report(&bin, &home, MaintenanceSubcommand::Status)?;
        let cfg = config::load_desktop_config(&home);
        let now = updater::now_epoch_ms();
        let should_show =
            maintenance::should_show_low_disk_notice(&report, cfg.last_low_disk_notice_at, now);
        commands_d4::maybe_notify_low_disk(&app, &home, &d4, should_show, now);
        Ok(MaintenanceStatusPayload {
            report,
            should_show_low_disk_notice: should_show,
            last_low_disk_notice_at: cfg.last_low_disk_notice_at,
        })
    })
    .await
    .map_err(|e| format!("获取存储管家状态中断: {e}"))?
}

#[tauri::command]
pub async fn maintenance_dry_run(
    window: WebviewWindow,
    state: State<'_, AppState>,
    include_dev_caches: Option<bool>,
) -> Result<MaintenanceReport, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let home = sidecar.musedesk_home().to_path_buf();
    let include_l4 = include_dev_caches.unwrap_or(false);

    tauri::async_runtime::spawn_blocking(move || {
        let bin = sidecar.resolve_sidecar_binary()?;
        maintenance::run_maintenance_report(
            &bin,
            &home,
            MaintenanceSubcommand::DryRun {
                include_dev_caches: include_l4,
            },
        )
    })
    .await
    .map_err(|e| format!("存储空间预览任务中断: {e}"))?
}

#[tauri::command]
pub async fn maintenance_clean(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<MaintenanceReport, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let home = sidecar.musedesk_home().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let bin = sidecar.resolve_sidecar_binary()?;
        let report =
            maintenance::run_maintenance_report(&bin, &home, MaintenanceSubcommand::Clean)?;
        sidecar.push_system_log(format!(
            "存储管家安全释放完成：释放 {} 字节",
            report.total_freed_bytes
        ));
        Ok(report)
    })
    .await
    .map_err(|e| format!("安全释放任务中断: {e}"))?
}

#[tauri::command]
pub async fn maintenance_set_auto(
    window: WebviewWindow,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<MaintenanceConfig, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let home = sidecar.musedesk_home().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let bin = sidecar.resolve_sidecar_binary()?;
        maintenance::run_maintenance_set_auto(&bin, &home, enabled)
    })
    .await
    .map_err(|e| format!("更新自动优化开关中断: {e}"))?
}

#[tauri::command]
pub async fn dismiss_low_disk_notice(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<i64, String> {
    ensure_control_window(&window)?;
    let home = state.sidecar.musedesk_home().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let now = updater::now_epoch_ms();
        config::update_desktop_config(&home, |cfg| {
            cfg.last_low_disk_notice_at = now;
        })?;
        Ok(now)
    })
    .await
    .map_err(|e| format!("记录低磁盘提示状态中断: {e}"))?
}

#[tauri::command]
pub async fn check_for_updates(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    force: Option<bool>,
) -> Result<Option<UpdateCheckResult>, String> {
    ensure_control_window(&window)?;
    let current_version = app.package_info().version.to_string();
    let home = state.sidecar.musedesk_home().to_path_buf();
    let d4 = Arc::clone(&state.d4);
    let is_forced = force.unwrap_or(false);

    tauri::async_runtime::spawn_blocking(move || {
        let now = updater::now_epoch_ms();
        let cfg = config::load_desktop_config(&home);
        if !is_forced && updater::is_auto_check_throttled(cfg.last_update_check_at, now) {
            return Ok(None);
        }
        let result = updater::check_for_updates(&current_version)?;
        let checked_at = result.checked_at_ms;
        let _ = config::update_desktop_config(&home, |c| {
            c.last_update_check_at = checked_at;
        });
        commands_d4::maybe_notify_new_version(&app, &home, &d4, &result);
        Ok(Some(result))
    })
    .await
    .map_err(|e| format!("版本更新检查任务中断: {e}"))?
}
