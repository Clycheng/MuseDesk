import { desktopApi } from './api';
import { CollabCard } from './components/CollabCard';
import { EnginesPanel } from './components/EnginesPanel';
import { LogPanel } from './components/LogPanel';
import { MaintenancePanel } from './components/MaintenancePanel';
import { OnboardingBar } from './components/OnboardingBar';
import { PairForm } from './components/PairForm';
import { SettingsPanel } from './components/SettingsPanel';
import { StatusCard } from './components/StatusCard';
import { UnbindSection } from './components/UnbindSection';
import { UnsignedGuideCard } from './components/UnsignedGuideCard';
import { UpdateBanner } from './components/UpdateBanner';
import { formatBytes } from './enginePresets';
import { useDesktopConsole } from './useDesktopConsole';
import { useDesktopPreferences } from './useDesktopPreferences';
import { useUpdateDownload } from './useUpdateDownload';

function BrandMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <path
        d="M12 50V20C12 14.8 18.4 12.3 22.2 16.4L38 33.5"
        stroke="#0055E5"
        strokeWidth="10.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.48"
      />
      <path
        d="M26 33.5L41.8 16.4C45.6 12.3 52 14.8 52 20V50"
        stroke="#0055E5"
        strokeWidth="10.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function formatPlatformLabel(platform: string): string {
  const lower = platform.toLowerCase();
  if (lower.includes('mac') || lower.includes('darwin')) return 'macOS';
  if (lower.includes('win')) return 'Windows';
  return platform;
}

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

export function App() {
  const c = useDesktopConsole();
  const prefs = useDesktopPreferences(c.settings, c.patchSettings);
  const download = useUpdateDownload();
  const stderrCount = c.logs.filter((entry) => entry.stream === 'stderr').length;
  const isPaired = Boolean(c.status && c.status.paired && c.status.status !== 'notPaired');

  function handleOpenEngineSetup() {
    c.setEngineEditorOpen(true);
    scrollToSection('section-engines');
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-group">
          <BrandMark />
          <h1 className="brand-title">MuseDesk 节点控制台</h1>
          {c.settings && (
            <>
              <span className="meta-pill">v{c.settings.appVersion}</span>
              <span className="meta-pill">{formatPlatformLabel(c.settings.platform)}</span>
            </>
          )}
        </div>

        <div className="top-actions">
          <button type="button" className="btn btn-sm" onClick={() => c.setLogsOpen(true)}>
            日志
            <span className={`log-badge ${stderrCount > 0 ? 'log-badge-err' : ''}`}>
              {c.logs.length}
            </span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={c.busyAction !== null || !c.status}
            onClick={() => void c.handleOpenWorkbench()}
          >
            打开工作台
          </button>
        </div>
      </header>

      <main className="main-container">
        {c.bootError && (
          <div className="alert alert-error" role="alert">
            <span>连接本地桌面壳失败：{c.bootError}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void c.loadInitialState()}
            >
              重试
            </button>
          </div>
        )}

        <UpdateBanner
          updateInfo={c.updateInfo}
          showUpToDate={c.showUpToDate}
          updateError={c.updateError}
          checking={c.checkingUpdate}
          download={download}
          onRetryCheck={() => {
            download.reset();
            void c.handleCheckForUpdates(true);
          }}
          onOpenExternalUrl={(url) => void c.handleOpenExternalUrl(url)}
          onDismiss={() => {
            download.reset();
            c.dismissUpdateBanner();
          }}
        />

        {c.maintenance?.shouldShowLowDiskNotice && (
          <section className="low-disk-banner" role="status" aria-label="低磁盘空间提示">
            <span>
              磁盘可用空间偏低（剩余 {formatBytes(c.maintenance.report.disk.freeBytes)}，
              {c.maintenance.report.disk.freePercent.toFixed(1)}%），建议到下方「存储与性能管家」安全释放托管缓存。
            </span>
            <div className="action-row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => scrollToSection('section-maintenance')}
              >
                去清理
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void c.handleDismissLowDiskNotice()}
              >
                24 小时内不再提醒
              </button>
            </div>
          </section>
        )}

        {c.unbindNotice && (
          <div className="alert alert-success" role="status">
            <span className="alert-text">{c.unbindNotice}</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => c.setUnbindNotice(null)}
            >
              知道了
            </button>
          </div>
        )}

        {!c.status || !c.settings ? (
          <section className="card">
            <p className="card-subtitle">正在读取本地节点状态…</p>
          </section>
        ) : (
          <>
            <OnboardingBar
              status={c.status}
              readyEngineCount={c.engines.readyCount}
              onJumpToPair={() => scrollToSection('section-pair')}
              onStartNode={() => void c.runNodeAction('start', desktopApi.startNode)}
              onOpenEngineSetup={handleOpenEngineSetup}
              onOpenWorkbench={() => void c.handleOpenWorkbench()}
            />

            <StatusCard
              status={c.status}
              busyAction={c.busyAction}
              actionError={c.actionError}
              healthProbe={prefs.healthProbe}
              probingHealth={prefs.probingHealth}
              probeError={prefs.probeError}
              onProbeHealth={() => void prefs.probeHealth(c.settings?.serverUrl)}
              onStart={() => void c.runNodeAction('start', desktopApi.startNode)}
              onStop={() => void c.runNodeAction('stop', desktopApi.stopNode)}
              onRestart={() => void c.runNodeAction('restart', desktopApi.restartNode)}
              onOpenWorkbench={() => void c.handleOpenWorkbench()}
              onOpenLogs={() => c.setLogsOpen(true)}
              onDismissError={() => c.setActionError(null)}
            />

            <PairForm
              paired={isPaired}
              defaultServerUrl={c.settings.serverUrl}
              onPair={c.handlePair}
              onOpenWorkbench={() => void c.handleOpenWorkbench()}
            />

            {isPaired && (
              <UnbindSection
                isExternalRunning={c.status.status === 'externalRunning'}
                onUnbind={c.handleUnbindNode}
              />
            )}

            <EnginesPanel
              summary={c.engines}
              editorOpen={c.engineEditorOpen}
              onEditorOpenChange={c.setEngineEditorOpen}
              onUpsert={c.handleUpsertEngine}
              onDelete={c.handleDeleteEngine}
            />

            <CollabCard
              status={c.status}
              readyEngineCount={c.engines.readyCount}
              tenants={c.tenants}
              onRefreshTenants={c.handleRefreshTenants}
              onOpenWorkbench={() => void c.handleOpenWorkbench()}
              onOpenEngineSetup={handleOpenEngineSetup}
            />

            <MaintenancePanel
              maintenance={c.maintenance}
              onRefresh={c.handleRefreshMaintenance}
              onDryRun={c.handleDryRunMaintenance}
              onClean={c.handleCleanMaintenance}
              onSetAuto={c.handleSetAutoMaintenance}
            />

            <SettingsPanel
              settings={c.settings}
              checkingUpdate={c.checkingUpdate}
              themeMode={prefs.themeMode}
              shortcutStatus={prefs.shortcutStatus}
              onCheckUpdates={() => {
                download.reset();
                void c.handleCheckForUpdates(true);
              }}
              onUpdateServerUrl={c.handleUpdateServerUrl}
              onToggleAutostart={c.handleToggleAutostart}
              onToggleNotifications={c.handleToggleNotifications}
              onToggleShortcut={prefs.handleToggleShortcut}
              onChangeThemeMode={prefs.handleSetThemeMode}
              onExportDiagnostics={() => desktopApi.exportDiagnostics()}
              onOpenLocalFile={(path, reveal) => desktopApi.openDownloadedFile(path, reveal)}
            />

            <UnsignedGuideCard platform={c.settings.platform} />
          </>
        )}
      </main>

      <LogPanel
        open={c.logsOpen}
        logs={c.logs}
        onClose={() => c.setLogsOpen(false)}
        onClear={c.handleClearLogs}
      />
    </div>
  );
}
