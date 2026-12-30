mod commands;
mod commands_d3;
mod commands_d4;
mod commands_d5;
mod config;
#[cfg(test)]
mod config_tests;
mod connectivity;
mod diagnostics;
mod diagnostics_redact;
mod engines;
mod engines_store;
#[cfg(test)]
mod engines_tests;
mod maintenance;
#[cfg(unix)]
#[path = "process_unix.rs"]
mod process;
#[cfg(unix)]
mod process_unix_signal;
#[cfg(windows)]
#[path = "process_windows.rs"]
mod process;
mod shortcuts;
mod sidecar;
mod sidecar_pair;
mod sidecar_state;
mod sidecar_supervisor;
#[cfg(all(test, unix))]
mod sidecar_tests;
mod sidecar_unbind;
mod tenants;
mod tray;
mod updater;
mod updater_download;
#[cfg(test)]
mod updater_download_tests;
mod window_state;
#[cfg(test)]
mod window_state_tests;

use crate::sidecar::{SidecarListener, SidecarManager};
use crate::sidecar_state::{LogEntry, NodeStatusKind, NodeStatusSnapshot};
use crate::tray::TrayController;
pub use crate::window_state::{
    focus_primary_window, open_workbench_window, show_control_window, toggle_primary_window,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

pub struct AppState {
    pub sidecar: Arc<SidecarManager>,
    pub server_url: Arc<RwLock<String>>,
    pub d4: Arc<commands_d4::WaveD4State>,
    pub d5: Arc<commands_d5::WaveD5State>,
    quitting: AtomicBool,
    _isolated_lock: Option<process::DesktopInstanceLock>,
}

impl AppState {
    pub fn current_server_url(&self) -> String {
        self.server_url
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| config::DEFAULT_SERVER_URL.to_string())
    }

    pub fn mark_quitting(&self) {
        self.quitting.store(true, Ordering::SeqCst);
    }

    pub fn is_quitting(&self) -> bool {
        self.quitting.load(Ordering::SeqCst)
    }
}

struct TauriSidecarBridge {
    app: AppHandle,
}

impl SidecarListener for TauriSidecarBridge {
    fn on_status(&self, snapshot: &NodeStatusSnapshot) {
        if let Some(ctrl) = self.app.try_state::<TrayController<tauri::Wry>>() {
            ctrl.update_status(snapshot);
        }
        commands_d4::maybe_notify_circuit_breaker(&self.app, snapshot);
        let _ = self.app.emit_to("control", "sidecar://status", snapshot);
    }

    fn on_log(&self, entry: &LogEntry) {
        let _ = self.app.emit_to("control", "sidecar://log", entry);
    }
}

fn trigger_graceful_quit(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.mark_quitting();
        state.sidecar.shutdown();
    }
    app.exit(0);
}

#[cfg(unix)]
#[doc(hidden)]
pub fn new_sidecar_for_integration(musedesk_home: std::path::PathBuf) -> Arc<SidecarManager> {
    SidecarManager::new(musedesk_home, config::DEFAULT_SERVER_URL.to_string())
}

#[cfg(unix)]
#[doc(hidden)]
pub fn install_unix_termination_watcher(
    on_terminate: impl FnOnce(i32) + Send + 'static,
) -> Result<(), String> {
    process_unix_signal::install_termination_watcher(on_terminate)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let runtime_home = config::resolve_runtime_musedesk_home().unwrap_or_else(|err| {
        eprintln!("[musedesk-desktop] {err}");
        config::RuntimeHome {
            path: std::env::temp_dir().join("musedesk-fallback"),
            is_isolated_override: true,
        }
    });

    // Guard single-instance per isolated home directory (`<home>/desktop.lock`) instead of the
    // global socket so QA/dev/multi-profile runs coexist cleanly with an installed default app.
    let isolated_lock = if runtime_home.is_isolated_override {
        match process::DesktopInstanceLock::acquire(&runtime_home.path) {
            Ok(lock) => Some(lock),
            Err(err) => {
                eprintln!("[musedesk-desktop] {err}");
                return;
            }
        }
    } else {
        None
    };

    let desktop_cfg = config::load_desktop_config(&runtime_home.path);
    let initial_shortcut_enabled = desktop_cfg.global_shortcut_enabled;
    let d5 = commands_d5::WaveD5State::new(
        runtime_home.path.clone(),
        initial_shortcut_enabled,
        desktop_cfg.main_window_bounds.clone(),
    );
    let sidecar = SidecarManager::new(runtime_home.path, desktop_cfg.server_url.clone());

    let app_state = AppState {
        sidecar: Arc::clone(&sidecar),
        server_url: Arc::new(RwLock::new(desktop_cfg.server_url)),
        d4: Arc::new(commands_d4::WaveD4State::new()),
        d5,
        quitting: AtomicBool::new(false),
        _isolated_lock: isolated_lock,
    };

    let mut builder = tauri::Builder::default();
    if !runtime_home.is_isolated_override {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            focus_primary_window(app);
        }));
    }

    let app = builder
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![])))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let quitting = window
                    .app_handle()
                    .try_state::<AppState>()
                    .map(|s| s.is_quitting())
                    .unwrap_or(false);
                if !quitting {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) if window.label() == "main" => {
                if let Some(state) = window.app_handle().try_state::<AppState>() {
                    state.d5.window_saver.record_window_event(window);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_status,
            commands::get_logs,
            commands::clear_logs,
            commands::start_node,
            commands::stop_node,
            commands::restart_node,
            commands::pair_node,
            commands::get_settings,
            commands::update_server_url,
            commands::set_autostart,
            commands::open_workbench,
            commands::open_external_url,
            commands::list_api_engines,
            commands::upsert_api_engine,
            commands::delete_api_engine,
            commands::list_local_tenants,
            commands_d3::maintenance_status,
            commands_d3::maintenance_dry_run,
            commands_d3::maintenance_clean,
            commands_d3::maintenance_set_auto,
            commands_d3::dismiss_low_disk_notice,
            commands_d3::check_for_updates,
            commands_d4::download_update,
            commands_d4::cancel_update_download,
            commands_d4::open_downloaded_file,
            commands_d4::unbind_node,
            commands_d4::export_diagnostics,
            commands_d4::set_notifications_enabled,
            commands_d5::probe_server_health,
            commands_d5::set_global_shortcut,
            commands_d5::get_shortcut_status,
            commands_d5::set_theme_mode,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let state = app.state::<AppState>();

            #[cfg(unix)]
            {
                let sig_handle = handle.clone();
                if let Err(err) = process_unix_signal::install_termination_watcher(move |sig| {
                    if let Some(st) = sig_handle.try_state::<AppState>() {
                        st.sidecar.push_system_log(format!(
                            "收到系统终止信号 ({sig})，正在优雅清理本地节点进程组…"
                        ));
                    }
                    trigger_graceful_quit(&sig_handle);
                    std::thread::sleep(std::time::Duration::from_millis(800));
                    std::process::exit(0);
                }) {
                    state
                        .sidecar
                        .push_system_log(format!("注册系统信号清理器失败: {err}"));
                }
            }

            let bridge = Arc::new(TauriSidecarBridge {
                app: handle.clone(),
            });
            state.sidecar.set_listener(bridge);

            let shortcut_status = shortcuts::apply_global_shortcut(
                &handle,
                &state.d5.shortcut,
                initial_shortcut_enabled,
            );
            if let Some(ref conflict) = shortcut_status.conflict_message {
                state.sidecar.push_system_log(conflict.clone());
            }

            let initial_snap = state.sidecar.snapshot();
            let tray_ctrl = tray::setup_tray(
                &handle,
                &initial_snap,
                |app_h| {
                    if let Some(st) = app_h.try_state::<AppState>() {
                        if open_workbench_window(app_h, &st).is_err() {
                            show_control_window(app_h);
                        }
                    }
                },
                show_control_window,
                |app_h| {
                    if let Some(st) = app_h.try_state::<AppState>() {
                        let sc = Arc::clone(&st.sidecar);
                        let _ = std::thread::spawn(move || {
                            if let Err(err) = sc.restart() {
                                sc.push_system_log(err);
                            }
                        });
                    }
                },
                trigger_graceful_quit,
            )?;
            app.manage(tray_ctrl);

            let start_snap = state.sidecar.start().unwrap_or_else(|err| {
                state.sidecar.push_system_log(err);
                state.sidecar.snapshot()
            });
            match start_snap.status {
                NodeStatusKind::NotPaired | NodeStatusKind::ExternalRunning | NodeStatusKind::Crashed => {
                    show_control_window(&handle);
                }
                _ if open_workbench_window(&handle, &state).is_err() => show_control_window(&handle),
                _ => {}
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building MuseDesk desktop application");

    app.run(|app_handle, event| match event {
        RunEvent::ExitRequested { api, .. } => {
            if !app_handle
                .try_state::<AppState>()
                .map(|s| s.is_quitting())
                .unwrap_or(false)
            {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.sidecar.shutdown();
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows, .. } if !has_visible_windows => {
            focus_primary_window(app_handle);
        }
        _ => {}
    });
}
