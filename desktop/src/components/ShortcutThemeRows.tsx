import { useState } from 'react';
import type { GlobalShortcutStatus, ThemeMode } from '../api';
import { extractErrorMessage } from '../validation';

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

interface ShortcutThemeRowsProps {
  themeMode: ThemeMode;
  shortcutStatus: GlobalShortcutStatus | null;
  defaultShortcutEnabled: boolean;
  onToggleShortcut: (enabled: boolean) => Promise<void>;
  onChangeThemeMode: (mode: ThemeMode) => Promise<void>;
  onError: (msg: string | null) => void;
}

export function ShortcutThemeRows({
  themeMode,
  shortcutStatus,
  defaultShortcutEnabled,
  onToggleShortcut,
  onChangeThemeMode,
  onError,
}: ShortcutThemeRowsProps) {
  const [togglingShortcut, setTogglingShortcut] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);

  const shortcutOn = shortcutStatus?.enabled ?? defaultShortcutEnabled;
  const shortcutAccelerator = shortcutStatus?.accelerator ?? 'CmdOrCtrl+Shift+M';

  async function handleShortcutClick() {
    onError(null);
    setTogglingShortcut(true);
    try {
      await onToggleShortcut(!shortcutOn);
    } catch (err: unknown) {
      onError(extractErrorMessage(err));
    } finally {
      setTogglingShortcut(false);
    }
  }

  async function handleThemeClick(mode: ThemeMode) {
    if (mode === themeMode || savingTheme) return;
    onError(null);
    setSavingTheme(true);
    try {
      await onChangeThemeMode(mode);
    } catch (err: unknown) {
      onError(extractErrorMessage(err));
    } finally {
      setSavingTheme(false);
    }
  }

  return (
    <>
      <div className="setting-row">
        <div>
          <div className="setting-label">
            全局快捷呼出 <span className="meta-pill mono">{shortcutAccelerator}</span>
          </div>
          <div className="setting-hint">
            随时按快捷键快速呼出或隐藏工作台窗口
            {shortcutStatus?.registered ? '（已生效）' : shortcutOn ? '' : '（已关闭）'}
          </div>
          {shortcutStatus?.conflictMessage && (
            <div className="shortcut-conflict" role="status">
              {shortcutStatus.conflictMessage}
            </div>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={shortcutOn}
          aria-label="全局快捷呼出"
          className="switch"
          disabled={togglingShortcut}
          onClick={() => void handleShortcutClick()}
        >
          <span className="switch-thumb" />
        </button>
      </div>

      <div className="setting-row">
        <div>
          <div className="setting-label">界面外观主题</div>
          <div className="setting-hint">切换本地控制台的浅色、深色或自动跟随系统</div>
        </div>
        <div className="tab-group" role="tablist" aria-label="界面外观主题">
          {THEME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={themeMode === opt.id}
              className={`tab-btn ${themeMode === opt.id ? 'active' : ''}`}
              disabled={savingTheme}
              onClick={() => void handleThemeClick(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
