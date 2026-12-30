import { useEffect, useState, type FormEvent } from 'react';
import type {
  DesktopSettings,
  DiagnosticsExportResult,
  GlobalShortcutStatus,
  ThemeMode,
} from '../api';
import { formatBytes } from '../enginePresets';
import { DEFAULT_SERVER_URL, extractErrorMessage, validateServerUrl } from '../validation';
import { ShortcutThemeRows } from './ShortcutThemeRows';

interface SettingsPanelProps {
  settings: DesktopSettings;
  checkingUpdate: boolean;
  themeMode: ThemeMode;
  shortcutStatus: GlobalShortcutStatus | null;
  onCheckUpdates: () => void;
  onUpdateServerUrl: (serverUrl: string) => Promise<void>;
  onToggleAutostart: (enabled: boolean) => Promise<void>;
  onToggleNotifications: (enabled: boolean) => Promise<void>;
  onToggleShortcut: (enabled: boolean) => Promise<void>;
  onChangeThemeMode: (mode: ThemeMode) => Promise<void>;
  onExportDiagnostics: () => Promise<DiagnosticsExportResult>;
  onOpenLocalFile: (path: string, revealInFolder: boolean) => Promise<void>;
}

export function SettingsPanel({
  settings,
  checkingUpdate,
  themeMode,
  shortcutStatus,
  onCheckUpdates,
  onUpdateServerUrl,
  onToggleAutostart,
  onToggleNotifications,
  onToggleShortcut,
  onChangeThemeMode,
  onExportDiagnostics,
  onOpenLocalFile,
}: SettingsPanelProps) {
  const [serverInput, setServerInput] = useState(settings.serverUrl);
  const [savingUrl, setSavingUrl] = useState(false);
  const [togglingAutostart, setTogglingAutostart] = useState(false);
  const [togglingNotify, setTogglingNotify] = useState(false);
  const [exportingDiag, setExportingDiag] = useState(false);
  const [diagResult, setDiagResult] = useState<DiagnosticsExportResult | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setServerInput(settings.serverUrl);
  }, [settings.serverUrl]);

  const urlChanged = serverInput.trim() !== settings.serverUrl;
  const notificationsOn = settings.notificationsEnabled ?? true;

  async function handleSaveUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const check = validateServerUrl(serverInput);
    if (!check.ok) {
      setError(check.error);
      return;
    }

    setSavingUrl(true);
    try {
      await onUpdateServerUrl(check.value);
      setServerInput(check.value);
      setNotice('服务器地址已保存');
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setSavingUrl(false);
    }
  }

  async function handleAutostartClick() {
    setError(null);
    setNotice(null);
    setTogglingAutostart(true);
    try {
      await onToggleAutostart(!settings.autostart);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setTogglingAutostart(false);
    }
  }

  async function handleNotificationsClick() {
    setError(null);
    setNotice(null);
    setTogglingNotify(true);
    try {
      await onToggleNotifications(!notificationsOn);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setTogglingNotify(false);
    }
  }

  async function handleExportDiagnostics() {
    setError(null);
    setNotice(null);
    setExportingDiag(true);
    try {
      const res = await onExportDiagnostics();
      setDiagResult(res);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setExportingDiag(false);
    }
  }

  async function handleCopyPath() {
    try {
      await navigator.clipboard.writeText(settings.musedeskHome);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      setError('当前环境无法访问剪贴板，请手动复制路径');
    }
  }

  return (
    <section className="card" aria-label="桌面端设置">
      <div className="card-header">
        <h2 className="card-title">桌面端设置</h2>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span className="alert-text">{error}</span>
        </div>
      )}
      {notice && (
        <div className="alert alert-success" role="status">
          <span>{notice}</span>
        </div>
      )}

      <div className="setting-row">
        <div>
          <div className="setting-label">开机自动启动</div>
          <div className="setting-hint">登录系统后自动在托盘拉起 MuseDesk 本地节点</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.autostart}
          aria-label="开机自动启动"
          className="switch"
          disabled={togglingAutostart}
          onClick={() => void handleAutostartClick()}
        >
          <span className="switch-thumb" />
        </button>
      </div>

      <div className="setting-row">
        <div>
          <div className="setting-label">系统提醒通知</div>
          <div className="setting-hint">
            节点崩溃熔断、磁盘空间偏低（24 小时节流）或发现新版本时发送系统提醒
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={notificationsOn}
          aria-label="系统提醒通知"
          className="switch"
          disabled={togglingNotify}
          onClick={() => void handleNotificationsClick()}
        >
          <span className="switch-thumb" />
        </button>
      </div>

      <ShortcutThemeRows
        themeMode={themeMode}
        shortcutStatus={shortcutStatus}
        defaultShortcutEnabled={settings.globalShortcutEnabled ?? true}
        onToggleShortcut={onToggleShortcut}
        onChangeThemeMode={onChangeThemeMode}
        onError={setError}
      />

      <form className="setting-row setting-row-col" onSubmit={handleSaveUrl} noValidate>
        <div>
          <label className="setting-label" htmlFor="settings-server-url">
            服务器地址
          </label>
          <div className="setting-hint">
            默认 {DEFAULT_SERVER_URL}，支持自建 HTTPS 服务或本机联调 http://127.0.0.1
          </div>
        </div>
        <div className="input-row">
          <input
            id="settings-server-url"
            type="url"
            className="input mono"
            value={serverInput}
            disabled={savingUrl}
            onChange={(e) => {
              setServerInput(e.target.value);
              setNotice(null);
            }}
          />
          <button type="submit" className="btn" disabled={savingUrl || !urlChanged}>
            {savingUrl ? '保存中…' : '保存地址'}
          </button>
        </div>
      </form>

      <div className="setting-row">
        <div style={{ minWidth: 0 }}>
          <div className="setting-label">本地数据目录</div>
          <div className="setting-hint mono" title={settings.musedeskHome}>
            {settings.musedeskHome}
          </div>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void handleCopyPath()}>
          {copiedPath ? '已复制' : '复制路径'}
        </button>
      </div>

      <div className="setting-row setting-row-col">
        <div className="paired-collapsed">
          <div>
            <div className="setting-label">脱敏诊断报告</div>
            <div className="setting-hint">
              一键导出系统信息与脱敏日志（不含 API Key、Token 与聊天内容），便于排查问题
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={exportingDiag}
            onClick={() => void handleExportDiagnostics()}
          >
            {exportingDiag ? '导出中…' : '导出诊断报告'}
          </button>
        </div>

        {diagResult && (
          <div className="diag-receipt" role="status">
            <div className="mono" title={diagResult.filePath}>
              已导出 {diagResult.fileName}（{formatBytes(diagResult.sizeBytes)} · 含{' '}
              {diagResult.logCount} 条脱敏日志）
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void onOpenLocalFile(diagResult.filePath, true)}
            >
              打开所在文件夹
            </button>
          </div>
        )}
      </div>

      <div className="setting-row">
        <div>
          <div className="setting-label">版本与更新</div>
          <div className="setting-hint">
            当前版本 v{settings.appVersion}，通过官方 desktop-channel 通道检测新版本
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={checkingUpdate}
          onClick={onCheckUpdates}
        >
          {checkingUpdate ? '检查中…' : '检查更新'}
        </button>
      </div>

      <div className="setting-row">
        <div className="setting-hint">
          关闭窗口会收进系统托盘继续运行；如需彻底退出，请在托盘菜单点击「退出 MuseDesk」。
        </div>
      </div>
    </section>
  );
}
