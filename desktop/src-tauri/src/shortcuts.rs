use serde::{Deserialize, Serialize};
use std::str::FromStr;
use std::sync::Mutex;
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const DEFAULT_GLOBAL_SHORTCUT: &str = "CmdOrCtrl+Shift+M";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalShortcutStatus {
    pub accelerator: String,
    pub enabled: bool,
    pub registered: bool,
    pub conflict_message: Option<String>,
}

impl GlobalShortcutStatus {
    pub fn disabled() -> Self {
        Self {
            accelerator: DEFAULT_GLOBAL_SHORTCUT.to_string(),
            enabled: false,
            registered: false,
            conflict_message: None,
        }
    }

    pub fn registered() -> Self {
        Self {
            accelerator: DEFAULT_GLOBAL_SHORTCUT.to_string(),
            enabled: true,
            registered: true,
            conflict_message: None,
        }
    }

    pub fn conflicted(reason: impl Into<String>) -> Self {
        Self {
            accelerator: DEFAULT_GLOBAL_SHORTCUT.to_string(),
            enabled: true,
            registered: false,
            conflict_message: Some(reason.into()),
        }
    }
}

pub struct ShortcutStateHolder {
    inner: Mutex<GlobalShortcutStatus>,
}

impl ShortcutStateHolder {
    pub fn new(initial_enabled: bool) -> Self {
        let initial = if initial_enabled {
            GlobalShortcutStatus {
                accelerator: DEFAULT_GLOBAL_SHORTCUT.to_string(),
                enabled: true,
                registered: false,
                conflict_message: None,
            }
        } else {
            GlobalShortcutStatus::disabled()
        };
        Self {
            inner: Mutex::new(initial),
        }
    }

    pub fn snapshot(&self) -> GlobalShortcutStatus {
        self.inner
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn set(&self, next: GlobalShortcutStatus) {
        *self.inner.lock().unwrap_or_else(|p| p.into_inner()) = next;
    }
}

pub fn parse_default_shortcut() -> Result<Shortcut, String> {
    Shortcut::from_str(DEFAULT_GLOBAL_SHORTCUT)
        .map_err(|e| format!("解析默认全局快捷键 {DEFAULT_GLOBAL_SHORTCUT} 失败: {e}"))
}

/// Applies the desired global shortcut enabled state safely.
/// Never panics or aborts app startup on OS/app hotkey conflicts; degrades gracefully
/// with a clear conflict message surfaced to the settings UI.
pub fn apply_global_shortcut(
    app: &AppHandle,
    holder: &ShortcutStateHolder,
    enabled: bool,
) -> GlobalShortcutStatus {
    let shortcut = match parse_default_shortcut() {
        Ok(sc) => sc,
        Err(err) => {
            let status = GlobalShortcutStatus::conflicted(err);
            holder.set(status.clone());
            return status;
        }
    };

    let gs = app.global_shortcut();
    let _ = gs.unregister(shortcut);

    if !enabled {
        let status = GlobalShortcutStatus::disabled();
        holder.set(status.clone());
        return status;
    }

    match gs.on_shortcut(shortcut, |app_handle, _sc, event| {
        if event.state() == ShortcutState::Pressed {
            crate::toggle_primary_window(app_handle);
        }
    }) {
        Ok(()) => {
            let status = GlobalShortcutStatus::registered();
            holder.set(status.clone());
            status
        }
        Err(err) => {
            let msg = format!(
                "全局快捷键 {DEFAULT_GLOBAL_SHORTCUT} 注册失败（可能已被系统或其他软件占用）：{err}"
            );
            let status = GlobalShortcutStatus::conflicted(msg);
            holder.set(status.clone());
            status
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_default_shortcut_accelerator_cleanly() {
        let parsed = parse_default_shortcut();
        assert!(parsed.is_ok(), "default shortcut must parse: {parsed:?}");
    }

    #[test]
    fn tracks_shortcut_status_transitions_and_conflicts() {
        let holder = ShortcutStateHolder::new(true);
        assert!(holder.snapshot().enabled);
        assert!(!holder.snapshot().registered);

        holder.set(GlobalShortcutStatus::registered());
        let reg = holder.snapshot();
        assert!(reg.enabled && reg.registered && reg.conflict_message.is_none());

        holder.set(GlobalShortcutStatus::conflicted("occupied"));
        let conf = holder.snapshot();
        assert!(conf.enabled && !conf.registered);
        assert_eq!(conf.conflict_message.as_deref(), Some("occupied"));

        holder.set(GlobalShortcutStatus::disabled());
        let dis = holder.snapshot();
        assert!(!dis.enabled && !dis.registered && dis.conflict_message.is_none());
    }
}
