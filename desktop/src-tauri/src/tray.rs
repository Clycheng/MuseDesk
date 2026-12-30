use crate::sidecar_state::{NodeStatusKind, NodeStatusSnapshot};
use std::sync::{Arc, Mutex};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_autostart::ManagerExt;

pub const MENU_STATUS: &str = "status";
pub const MENU_OPEN_WORKBENCH: &str = "open_workbench";
pub const MENU_OPEN_CONTROL: &str = "open_control";
pub const MENU_RESTART_NODE: &str = "restart_node";
pub const MENU_AUTOSTART: &str = "autostart";
pub const MENU_QUIT: &str = "quit_app";

pub struct TrayController<R: Runtime> {
    status_item: Mutex<MenuItem<R>>,
    autostart_item: Mutex<CheckMenuItem<R>>,
}

impl<R: Runtime> TrayController<R> {
    pub fn update_status(&self, snapshot: &NodeStatusSnapshot) {
        if let Ok(item) = self.status_item.lock() {
            let _ = item.set_text(format_status_label(snapshot));
        }
    }

    pub fn set_autostart_checked(&self, enabled: bool) {
        if let Ok(item) = self.autostart_item.lock() {
            let _ = item.set_checked(enabled);
        }
    }
}

pub fn format_status_label(snapshot: &NodeStatusSnapshot) -> String {
    match snapshot.status {
        NodeStatusKind::Running => match snapshot.pid {
            Some(pid) => format!("状态：节点运行中 (PID {pid})"),
            None => "状态：节点运行中".to_string(),
        },
        NodeStatusKind::ExternalRunning => match snapshot.external_pid {
            Some(pid) if pid > 0 => format!("状态：外部节点运行中 (PID {pid})"),
            _ => "状态：外部节点运行中".to_string(),
        },
        NodeStatusKind::Starting => "状态：节点启动中…".to_string(),
        NodeStatusKind::NotPaired => "状态：未配对（请打开控制台完成配对）".to_string(),
        NodeStatusKind::Crashed => {
            if snapshot.circuit_broken {
                "状态：节点连续异常已熔断".to_string()
            } else if let Some(secs) = snapshot.retry_in_secs {
                format!("状态：节点异常，{secs}s 后重试")
            } else {
                "状态：节点异常退出".to_string()
            }
        }
        NodeStatusKind::Stopped => "状态：节点已停止".to_string(),
    }
}

type TrayAction<R> = Arc<dyn Fn(&AppHandle<R>) + Send + Sync>;

struct TrayCallbacks<R: Runtime> {
    open_workbench: TrayAction<R>,
    open_control: TrayAction<R>,
    restart: TrayAction<R>,
    quit: TrayAction<R>,
}

fn handle_menu_event<R: Runtime>(
    app_handle: &AppHandle<R>,
    event: MenuEvent,
    callbacks: &TrayCallbacks<R>,
) {
    match event.id.as_ref() {
        MENU_OPEN_WORKBENCH => (callbacks.open_workbench)(app_handle),
        MENU_OPEN_CONTROL => (callbacks.open_control)(app_handle),
        MENU_RESTART_NODE => (callbacks.restart)(app_handle),
        MENU_AUTOSTART => {
            let autolaunch = app_handle.autolaunch();
            let currently_enabled = autolaunch.is_enabled().unwrap_or(false);
            let target = !currently_enabled;
            let _ = if target {
                autolaunch.enable()
            } else {
                autolaunch.disable()
            };
            // Always synchronize the native checkmark with actual OS autostart state so
            // failed toggles roll back cleanly instead of lying to the user.
            let actual = autolaunch.is_enabled().unwrap_or(currently_enabled);
            if let Some(ctrl) = app_handle.try_state::<TrayController<R>>() {
                ctrl.set_autostart_checked(actual);
            }
        }
        MENU_QUIT => (callbacks.quit)(app_handle),
        _ => {}
    }
}

pub fn setup_tray<R: Runtime>(
    app: &AppHandle<R>,
    initial_snapshot: &NodeStatusSnapshot,
    on_open_workbench: impl Fn(&AppHandle<R>) + Send + Sync + 'static,
    on_open_control: impl Fn(&AppHandle<R>) + Send + Sync + 'static,
    on_restart: impl Fn(&AppHandle<R>) + Send + Sync + 'static,
    on_quit: impl Fn(&AppHandle<R>) + Send + Sync + 'static,
) -> Result<TrayController<R>, tauri::Error> {
    let status_item = MenuItem::with_id(
        app,
        MENU_STATUS,
        format_status_label(initial_snapshot),
        false,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let open_workbench =
        MenuItem::with_id(app, MENU_OPEN_WORKBENCH, "打开主工作台", true, None::<&str>)?;
    let open_control = MenuItem::with_id(
        app,
        MENU_OPEN_CONTROL,
        "节点控制台与设置",
        true,
        None::<&str>,
    )?;
    let restart_node =
        MenuItem::with_id(app, MENU_RESTART_NODE, "重启本地节点", true, None::<&str>)?;

    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart_item = CheckMenuItem::with_id(
        app,
        MENU_AUTOSTART,
        "开机自动启动",
        true,
        autostart_enabled,
        None::<&str>,
    )?;

    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "退出 MuseDesk", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &status_item,
            &sep1,
            &open_workbench,
            &open_control,
            &restart_node,
            &autostart_item,
            &sep2,
            &quit_item,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let icon_bytes: &[u8] = include_bytes!("../icons/tray-macos.png");
    #[cfg(not(target_os = "macos"))]
    let icon_bytes: &[u8] = include_bytes!("../icons/tray-windows.png");

    let tray_icon = Image::from_bytes(icon_bytes)?;

    let callbacks = Arc::new(TrayCallbacks {
        open_workbench: Arc::new(on_open_workbench),
        open_control: Arc::new(on_open_control),
        restart: Arc::new(on_restart),
        quit: Arc::new(on_quit),
    });
    let menu_callbacks = Arc::clone(&callbacks);

    let base_builder = TrayIconBuilder::with_id("musedesk-tray")
        .tooltip("MuseDesk 本地节点守护")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(move |app_handle, event| {
            handle_menu_event(app_handle, event, &menu_callbacks);
        });

    #[cfg(target_os = "macos")]
    let builder = base_builder.icon_templated(tray_icon);

    #[cfg(not(target_os = "macos"))]
    let builder = base_builder.icon(tray_icon).on_tray_icon_event(move |tray, event| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            (callbacks.open_workbench)(tray.app_handle());
        }
    });

    #[cfg(target_os = "macos")]
    let _ = &callbacks;

    builder.build(app)?;

    Ok(TrayController {
        status_item: Mutex::new(status_item),
        autostart_item: Mutex::new(autostart_item),
    })
}
