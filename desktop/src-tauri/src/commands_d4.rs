use crate::commands::ensure_control_window;
use crate::config;
use crate::diagnostics::{self, DiagnosticsExportResult};
use crate::engines;
use crate::maintenance::{self, MaintenanceSubcommand, LOW_DISK_NOTICE_COOLDOWN_MS};
use crate::sidecar_state::NodeStatusSnapshot;
use crate::sidecar_unbind::UnbindResult;
use crate::tenants;
use crate::updater::{self, UpdateCheckResult};
use crate::updater_download::{self, DownloadedUpdateResult};
use crate::AppState;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

pub struct WaveD4State {
    download_in_progress: AtomicBool,
    download_cancel: Mutex<Arc<AtomicBool>>,
    allowed_local_files: Mutex<HashSet<PathBuf>>,
    last_notified_low_disk_ms: AtomicI64,
    last_notified_update_version: Mutex<Option<String>>,
    circuit_breaker_notified: AtomicBool,
}

impl Default for WaveD4State {
    fn default() -> Self {
        Self::new()
    }
}

impl WaveD4State {
    pub fn new() -> Self {
        Self {
            download_in_progress: AtomicBool::new(false),
            download_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            allowed_local_files: Mutex::new(HashSet::new()),
            last_notified_low_disk_ms: AtomicI64::new(0),
            last_notified_update_version: Mutex::new(None),
            circuit_breaker_notified: AtomicBool::new(false),
        }
    }

    pub fn register_allowed_file(&self, path: &Path) {
        let normalized = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if let Ok(mut set) = self.allowed_local_files.lock() {
            set.insert(normalized);
        }
    }

    pub fn verify_allowed_file(&self, raw: &str) -> Result<PathBuf, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("文件路径不能为空".to_string());
        }
        let candidate = PathBuf::from(trimmed);
        let canonical = fs::canonicalize(&candidate)
            .map_err(|_| "目标文件不存在或已被移除".to_string())?;
        if !canonical.is_file() {
            return Err("目标路径不是有效文件".to_string());
        }
        let allowed = self
            .allowed_local_files
            .lock()
            .map(|set| set.contains(&canonical))
            .unwrap_or(false);
        if !allowed {
            return Err("出于安全考虑，仅允许打开本客户端已校验的更新包或导出的诊断报告".to_string());
        }
        Ok(strip_windows_verbatim_prefix(canonical))
    }

    pub fn cancel_active_download(&self) -> bool {
        if !self.download_in_progress.load(Ordering::SeqCst) {
            return false;
        }
        if let Ok(flag) = self.download_cancel.lock() {
            flag.store(true, Ordering::SeqCst);
        }
        true
    }
}

pub fn notify_if_enabled(app: &AppHandle, home: &Path, title: &str, body: &str) {
    if !config::load_desktop_config(home).notifications_enabled {
        return;
    }
    let _ = app.notification().builder().title(title).body(body).show();
}

pub fn maybe_notify_circuit_breaker(app: &AppHandle, snapshot: &NodeStatusSnapshot) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if !snapshot.circuit_broken {
        state.d4.circuit_breaker_notified.store(false, Ordering::SeqCst);
        return;
    }
    if !state.d4.circuit_breaker_notified.swap(true, Ordering::SeqCst) {
        notify_if_enabled(
            app,
            state.sidecar.musedesk_home(),
            "MuseDesk 本地节点已熔断停止",
            "5 分钟内连续异常退出 5 次，已暂停自动重启；请打开控制台查看日志或导出诊断报告。",
        );
    }
}

pub fn maybe_notify_low_disk(
    app: &AppHandle,
    home: &Path,
    d4: &WaveD4State,
    should_show: bool,
    now_ms: i64,
) {
    if !should_show {
        return;
    }
    let last = d4.last_notified_low_disk_ms.load(Ordering::SeqCst);
    if last > 0 && now_ms.saturating_sub(last) < LOW_DISK_NOTICE_COOLDOWN_MS {
        return;
    }
    d4.last_notified_low_disk_ms.store(now_ms, Ordering::SeqCst);
    notify_if_enabled(
        app,
        home,
        "MuseDesk 磁盘空间偏低",
        "数据分区可用空间不足，建议前往控制台「存储与性能管家」安全释放托管缓存。",
    );
}

pub fn maybe_notify_new_version(
    app: &AppHandle,
    home: &Path,
    d4: &WaveD4State,
    result: &UpdateCheckResult,
) {
    if !result.has_update {
        return;
    }
    let should_notify = {
        let mut slot = d4
            .last_notified_update_version
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if slot.as_deref() == Some(result.latest_version.as_str()) {
            false
        } else {
            *slot = Some(result.latest_version.clone());
            true
        }
    };
    if should_notify {
        notify_if_enabled(
            app,
            home,
            "MuseDesk 发现新版本",
            &format!(
                "新版本 v{} 已发布，可在控制台一键下载并校验 SHA256。",
                result.latest_version
            ),
        );
    }
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    url: String,
    expected_sha256: String,
) -> Result<DownloadedUpdateResult, String> {
    ensure_control_window(&window)?;
    let d4 = Arc::clone(&state.d4);
    if d4
        .download_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("更新包正在下载中，请稍候或先取消当前下载".to_string());
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut slot) = d4.download_cancel.lock() {
        *slot = Arc::clone(&cancel_flag);
    }
    let app_version = app.package_info().version.to_string();
    let emit_app = app.clone();
    let d4_worker = Arc::clone(&d4);

    let res = tauri::async_runtime::spawn_blocking(move || {
        struct DownloadGuard(Arc<WaveD4State>);
        impl Drop for DownloadGuard {
            fn drop(&mut self) {
                self.0.download_in_progress.store(false, Ordering::SeqCst);
            }
        }
        let _guard = DownloadGuard(Arc::clone(&d4_worker));

        let updates_dir = updater_download::default_updates_dir();
        let downloaded = updater_download::download_verified_update(
            &url,
            &expected_sha256,
            &updates_dir,
            &app_version,
            &cancel_flag,
            |progress| {
                let _ = emit_app.emit_to("control", "updater://progress", &progress);
            },
        )?;
        d4_worker.register_allowed_file(Path::new(&downloaded.file_path));
        Ok(downloaded)
    })
    .await
    .map_err(|e| format!("更新包下载任务中断: {e}"))?;

    if let Ok(ref ok) = res {
        state.sidecar.push_system_log(format!(
            "更新包下载并完成 SHA256 强校验：{} ({} 字节)",
            ok.file_name, ok.size_bytes
        ));
    }
    res
}

#[tauri::command]
pub fn cancel_update_download(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    ensure_control_window(&window)?;
    Ok(state.d4.cancel_active_download())
}

#[tauri::command]
pub fn open_downloaded_file(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    reveal_in_folder: Option<bool>,
) -> Result<(), String> {
    ensure_control_window(&window)?;
    let verified = state.d4.verify_allowed_file(&path)?;
    if reveal_in_folder.unwrap_or(false) {
        app.opener()
            .reveal_item_in_dir(&verified)
            .map_err(|e| format!("打开所在文件夹失败: {e}"))
    } else {
        app.opener()
            .open_path(verified.to_string_lossy().as_ref(), None::<&str>)
            .map_err(|e| format!("打开文件失败: {e}"))
    }
}

#[tauri::command]
pub async fn unbind_node(
    window: WebviewWindow,
    state: State<'_, AppState>,
    archive_data: Option<bool>,
    local_only: Option<bool>,
) -> Result<UnbindResult, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let archive = archive_data.unwrap_or(false);
    let local = local_only.unwrap_or(false);

    tauri::async_runtime::spawn_blocking(move || sidecar.unbind(archive, local))
        .await
        .map_err(|e| format!("解绑节点任务执行中断: {e}"))?
}

#[tauri::command]
pub async fn export_diagnostics(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<DiagnosticsExportResult, String> {
    ensure_control_window(&window)?;
    let sidecar = Arc::clone(&state.sidecar);
    let d4 = Arc::clone(&state.d4);
    let app_version = app.package_info().version.to_string();

    tauri::async_runtime::spawn_blocking(move || {
        let home = sidecar.musedesk_home().to_path_buf();
        let snap = sidecar.snapshot();
        let logs = sidecar.logs();
        let eng = engines::list_api_engines(&home);
        let maint = sidecar.resolve_sidecar_binary().and_then(|bin| {
            maintenance::run_maintenance_report(&bin, &home, MaintenanceSubcommand::Status)
        });
        let tnt = tenants::scan_local_tenants(&home);
        let now = updater::now_epoch_ms();

        let report = diagnostics::build_diagnostics_report(
            &app_version,
            &snap,
            &logs,
            eng.as_ref().map_err(|e| e.as_str()),
            maint.as_ref().map_err(|e| e.as_str()),
            tnt.as_ref().map_err(|e| e.as_str()),
            now,
        );
        let exported = diagnostics::export_diagnostics_file(None, &report, logs.len(), now)?;
        d4.register_allowed_file(Path::new(&exported.file_path));
        sidecar.push_system_log(format!("已导出脱敏诊断报告：{}", exported.file_name));
        Ok(exported)
    })
    .await
    .map_err(|e| format!("导出诊断报告任务中断: {e}"))?
}

#[tauri::command]
pub async fn set_notifications_enabled(
    window: WebviewWindow,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    ensure_control_window(&window)?;
    let home = state.sidecar.musedesk_home().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let saved = config::update_desktop_config(&home, |cfg| {
            cfg.notifications_enabled = enabled;
        })?;
        Ok(saved.notifications_enabled)
    })
    .await
    .map_err(|e| format!("更新系统提醒设置中断: {e}"))?
}

fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            if !stripped.starts_with("UNC\\") {
                return PathBuf::from(stripped);
            }
        }
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn enforces_allowed_local_file_whitelist_and_cancel_flag() {
        let dir = tempdir().unwrap();
        let allowed = dir.path().join("verified-installer.dmg");
        let forbidden = dir.path().join("other-file.txt");
        fs::write(&allowed, b"ok").unwrap();
        fs::write(&forbidden, b"no").unwrap();

        let state = WaveD4State::new();
        assert!(state.verify_allowed_file(&forbidden.to_string_lossy()).is_err());
        assert!(state.verify_allowed_file("").is_err());

        state.register_allowed_file(&allowed);
        assert!(state.verify_allowed_file(&allowed.to_string_lossy()).is_ok());
        assert!(state.verify_allowed_file(&forbidden.to_string_lossy()).is_err());

        // Cancel returns false when idle, true when active.
        assert!(!state.cancel_active_download());
        state.download_in_progress.store(true, Ordering::SeqCst);
        let flag = Arc::new(AtomicBool::new(false));
        *state.download_cancel.lock().unwrap() = Arc::clone(&flag);
        assert!(state.cancel_active_download());
        assert!(flag.load(Ordering::SeqCst));
    }
}
