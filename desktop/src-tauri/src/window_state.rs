use crate::config;
use crate::sidecar_state::NodeStatusKind;
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, Window};
use tauri_plugin_opener::OpenerExt;

pub const DEFAULT_MAIN_WIDTH: u32 = 1280;
pub const DEFAULT_MAIN_HEIGHT: u32 = 820;
pub const MIN_MAIN_WIDTH: u32 = 900;
pub const MAX_MAIN_WIDTH: u32 = 3840;
pub const MIN_MAIN_HEIGHT: u32 = 600;
pub const MAX_MAIN_HEIGHT: u32 = 2160;
const SAVE_DEBOUNCE: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorWorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl MonitorWorkArea {
    fn contains_point(&self, px: i32, py: i32) -> bool {
        let right = self.x.saturating_add(self.width as i32);
        let bottom = self.y.saturating_add(self.height as i32);
        px >= self.x && px < right && py >= self.y && py < bottom
    }
}

/// Validates saved logical window bounds against the currently attached monitors.
/// Clamps width/height to `[900..=3840] x [600..=2160]` and ensures both the window
/// center and titlebar top lie within an active monitor work area. Returns `None`
/// when off-screen (e.g., unplugged external display) so the caller safely centers.
pub fn validate_restore_bounds(
    saved: &WindowBounds,
    monitors: &[MonitorWorkArea],
) -> Option<WindowBounds> {
    if monitors.is_empty() {
        return None;
    }

    let mut width = saved.width.clamp(MIN_MAIN_WIDTH, MAX_MAIN_WIDTH);
    let mut height = saved.height.clamp(MIN_MAIN_HEIGHT, MAX_MAIN_HEIGHT);

    let center_x = saved.x.saturating_add((width / 2) as i32);
    let center_y = saved.y.saturating_add((height / 2) as i32);

    let monitor = monitors.iter().find(|m| {
        m.contains_point(center_x, center_y)
            && saved.y >= m.y
            && saved.y < m.y.saturating_add(m.height as i32)
    })?;

    if monitor.width >= MIN_MAIN_WIDTH {
        width = width.min(monitor.width);
    }
    if monitor.height >= MIN_MAIN_HEIGHT {
        height = height.min(monitor.height);
    }

    let max_x = monitor
        .x
        .saturating_add(monitor.width.saturating_sub(width) as i32);
    let max_y = monitor
        .y
        .saturating_add(monitor.height.saturating_sub(height) as i32);
    let x = saved.x.clamp(monitor.x, max_x.max(monitor.x));
    let y = saved.y.clamp(monitor.y, max_y.max(monitor.y));

    Some(WindowBounds {
        x,
        y,
        width,
        height,
        maximized: saved.maximized,
    })
}

/// Collects logical work areas from all currently online monitors via Tauri.
pub fn collect_monitor_work_areas(app: &AppHandle) -> Vec<MonitorWorkArea> {
    let Ok(monitors) = app.available_monitors() else {
        return Vec::new();
    };
    monitors
        .into_iter()
        .map(|m| {
            let scale = m.scale_factor().max(0.5);
            let wa = m.work_area();
            MonitorWorkArea {
                x: (wa.position.x as f64 / scale).round() as i32,
                y: (wa.position.y as f64 / scale).round() as i32,
                width: (wa.size.width as f64 / scale).round().max(1.0) as u32,
                height: (wa.size.height as f64 / scale).round().max(1.0) as u32,
            }
        })
        .collect()
}

/// Captures current logical bounds of the `main` workbench window.
/// Returns `None` while minimized (Windows reports off-screen `-32000` coords).
pub fn capture_window_bounds(
    window: &Window,
    previous: Option<&WindowBounds>,
) -> Option<WindowBounds> {
    if window.is_minimized().unwrap_or(false) {
        return None;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        if let Some(prev) = previous {
            return Some(WindowBounds {
                maximized: true,
                ..prev.clone()
            });
        }
    }
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let width = ((size.width as f64 / scale).round() as u32).clamp(MIN_MAIN_WIDTH, MAX_MAIN_WIDTH);
    let height =
        ((size.height as f64 / scale).round() as u32).clamp(MIN_MAIN_HEIGHT, MAX_MAIN_HEIGHT);
    Some(WindowBounds {
        x: (pos.x as f64 / scale).round() as i32,
        y: (pos.y as f64 / scale).round() as i32,
        width,
        height,
        maximized,
    })
}

/// 500ms debounced persistence worker for `main` window geometry to prevent disk I/O storms
/// during live drag/resize operations.
pub struct WindowBoundsSaver {
    musedesk_home: PathBuf,
    last_known: Mutex<Option<WindowBounds>>,
    pending: Mutex<Option<(WindowBounds, Instant)>>,
    worker_running: AtomicBool,
}

impl WindowBoundsSaver {
    pub fn new(musedesk_home: PathBuf, initial: Option<WindowBounds>) -> Arc<Self> {
        Arc::new(Self {
            musedesk_home,
            last_known: Mutex::new(initial),
            pending: Mutex::new(None),
            worker_running: AtomicBool::new(false),
        })
    }

    pub fn record_window_event(self: &Arc<Self>, window: &Window) {
        let prev = self.last_known.lock().ok().and_then(|g| g.clone());
        let Some(bounds) = capture_window_bounds(window, prev.as_ref()) else {
            return;
        };
        if let Ok(mut last) = self.last_known.lock() {
            *last = Some(bounds.clone());
        }
        self.schedule_save(bounds);
    }

    pub fn schedule_save(self: &Arc<Self>, bounds: WindowBounds) {
        let deadline = Instant::now() + SAVE_DEBOUNCE;
        if let Ok(mut slot) = self.pending.lock() {
            *slot = Some((bounds, deadline));
        }
        if self
            .worker_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            let saver = Arc::clone(self);
            let _ = thread::spawn(move || saver.run_debounce_loop());
        }
    }

    fn run_debounce_loop(&self) {
        loop {
            let next = self.pending.lock().ok().and_then(|g| g.clone());
            let Some((_, deadline)) = next else {
                self.worker_running.store(false, Ordering::SeqCst);
                // Re-check once after clearing flag to prevent a missed signal race.
                let has_more = self.pending.lock().ok().is_some_and(|g| g.is_some());
                if has_more
                    && self
                        .worker_running
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                {
                    continue;
                }
                return;
            };
            let now = Instant::now();
            if now < deadline {
                thread::sleep((deadline - now).min(Duration::from_millis(120)));
                continue;
            }
            let ready = {
                let mut slot = self
                    .pending
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                match slot.as_ref() {
                    Some((_, d)) if Instant::now() >= *d => slot.take().map(|(b, _)| b),
                    _ => None,
                }
            };
            if let Some(to_save) = ready {
                let _ = config::update_desktop_config(&self.musedesk_home, |cfg| {
                    cfg.main_window_bounds = Some(to_save);
                });
            }
        }
    }
}

pub fn show_control_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("control") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// Returns true when a navigation inside the remote workbench window should be
/// allowed in-place rather than blocked or bounced to the system browser.
///
/// Permits:
/// - `about:blank` (initial empty document)
/// - `about:srcdoc` (sandboxed `<iframe srcDoc={...}>` HTML file previews)
/// - same-origin URLs matching `current_server`
/// - `blob:` URLs whose embedded origin matches `current_server` (e.g. PDF/media previews)
pub(crate) fn is_allowed_workbench_navigation(url: &Url, current_server: &str) -> bool {
    let raw = url.as_str();
    if raw == "about:blank" || raw == "about:srcdoc" {
        return true;
    }
    if config::is_same_origin(url, current_server) {
        return true;
    }
    if url.scheme() == "blob" {
        if let Ok(inner) = Url::parse(url.path()) {
            return config::is_same_origin(&inner, current_server);
        }
    }
    false
}

pub fn open_workbench_window(app: &AppHandle, state: &AppState) -> Result<(), String> {
    let server_url = state.current_server_url();
    let target = config::workbench_url(&server_url)?;

    if let Some(win) = app.get_webview_window("main") {
        if let Ok(current) = win.url() {
            if !config::is_same_origin(&current, &server_url) {
                let _ = win.navigate(target);
            }
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }

    let allowed_origin = Arc::clone(&state.server_url);
    let nav_app = app.clone();
    let new_win_app = app.clone();
    let saved = config::load_desktop_config(state.sidecar.musedesk_home()).main_window_bounds;
    let restored = saved
        .as_ref()
        .and_then(|b| validate_restore_bounds(b, &collect_monitor_work_areas(app)));

    // `main` is intentionally NOT bound to any Tauri capability file so remote
    // web pages receive zero Tauri IPC privileges.
    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(target))
        .title("MuseDesk 工作台")
        .min_inner_size(MIN_MAIN_WIDTH as f64, MIN_MAIN_HEIGHT as f64)
        .on_navigation(move |url| {
            let current_server = allowed_origin
                .read()
                .map(|g| g.clone())
                .unwrap_or_else(|_| config::DEFAULT_SERVER_URL.to_string());
            if is_allowed_workbench_navigation(url, &current_server) {
                return true;
            }
            if config::is_safe_external_url(url) {
                let _ = nav_app.opener().open_url(url.as_str(), None::<&str>);
            }
            false
        })
        .on_new_window(move |url, _features| {
            if config::is_safe_external_url(&url) {
                let _ = new_win_app.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        });

    builder = match restored {
        Some(bounds) => builder
            .inner_size(bounds.width as f64, bounds.height as f64)
            .position(bounds.x as f64, bounds.y as f64)
            .maximized(bounds.maximized),
        None => builder
            .inner_size(DEFAULT_MAIN_WIDTH as f64, DEFAULT_MAIN_HEIGHT as f64)
            .center(),
    };

    let win = builder
        .build()
        .map_err(|e| format!("打开工作台窗口失败: {e}"))?;
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

pub fn focus_primary_window(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        let snap = state.sidecar.snapshot();
        if snap.paired
            && snap.status != NodeStatusKind::NotPaired
            && open_workbench_window(app, &state).is_ok()
        {
            return;
        }
    }
    show_control_window(app);
}

pub fn toggle_primary_window(app: &AppHandle) {
    if let Some(main_win) = app.get_webview_window("main") {
        let visible = main_win.is_visible().unwrap_or(false);
        let minimized = main_win.is_minimized().unwrap_or(false);
        let focused = main_win.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = main_win.hide();
            return;
        }
    }
    if let Some(state) = app.try_state::<AppState>() {
        let snap = state.sidecar.snapshot();
        if !snap.paired || snap.status == NodeStatusKind::NotPaired {
            if let Some(ctrl) = app.get_webview_window("control") {
                if ctrl.is_visible().unwrap_or(false) && ctrl.is_focused().unwrap_or(false) {
                    let _ = ctrl.hide();
                    return;
                }
            }
        }
    }
    focus_primary_window(app);
}
