import { useCallback, useEffect, useRef, useState } from 'react';
import {
  desktopApi,
  type ApiEnginesSummary,
  type DesktopSettings,
  type EngineMutationResult,
  type LocalTenantsSummary,
  type LogEntry,
  type NodeStatusSnapshot,
  type UpsertApiEngineInput,
} from './api';
import { CollabCard } from './components/CollabCard';
import { EnginesPanel } from './components/EnginesPanel';
import { LogPanel } from './components/LogPanel';
import { OnboardingBar } from './components/OnboardingBar';
import { PairForm } from './components/PairForm';
import { SettingsPanel } from './components/SettingsPanel';
import { StatusCard } from './components/StatusCard';
import { UnsignedGuideCard } from './components/UnsignedGuideCard';
import { extractErrorMessage, mergeLogEntry, mergeLogSnapshot } from './validation';

const EMPTY_ENGINES: ApiEnginesSummary = { engines: [], readyCount: 0, otherEngineCount: 0 };
const EMPTY_TENANTS: LocalTenantsSummary = { tenantsDir: '', totalCount: 0, totalBytes: 0, tenants: [] };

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
  const [status, setStatus] = useState<NodeStatusSnapshot | null>(null);
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [engines, setEngines] = useState<ApiEnginesSummary>(EMPTY_ENGINES);
  const [tenants, setTenants] = useState<LocalTenantsSummary>(EMPTY_TENANTS);
  const [engineEditorOpen, setEngineEditorOpen] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'start' | 'stop' | 'restart' | 'workbench' | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const mountedRef = useRef(true);
  const statusEpochRef = useRef(0);

  const commitStatus = useCallback((snap: NodeStatusSnapshot) => {
    statusEpochRef.current += 1;
    setStatus(snap);
  }, []);

  const loadInitialState = useCallback(async () => {
    setBootError(null);
    try {
      const [snap, cfg, initialLogs, engineData, tenantData] = await Promise.all([
        desktopApi.getStatus(),
        desktopApi.getSettings(),
        desktopApi.getLogs(),
        desktopApi.listApiEngines().catch(() => null),
        desktopApi.listLocalTenants().catch(() => null),
      ]);
      if (!mountedRef.current) return;
      commitStatus(snap);
      setSettings(cfg);
      setLogs((prev) => mergeLogSnapshot(prev, initialLogs));
      if (engineData) setEngines(engineData);
      if (tenantData) setTenants(tenantData);
    } catch (err: unknown) {
      if (mountedRef.current) setBootError(extractErrorMessage(err));
    }
  }, [commitStatus]);

  useEffect(() => {
    mountedRef.current = true;
    void loadInitialState();

    const unlistenStatus = desktopApi.onStatusChange((snap) => {
      if (mountedRef.current) commitStatus(snap);
    });
    const unlistenLog = desktopApi.onLogEntry((entry) => {
      if (mountedRef.current) setLogs((prev) => mergeLogEntry(prev, entry));
    });

    return () => {
      mountedRef.current = false;
      void unlistenStatus.then((fn) => fn()).catch(() => {});
      void unlistenLog.then((fn) => fn()).catch(() => {});
    };
  }, [loadInitialState, commitStatus]);

  // Refresh uptime every 10s while running; discard stale responses if status changed mid-flight.
  useEffect(() => {
    if (status?.status !== 'running' || busyAction !== null) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      const epochAtRequest = statusEpochRef.current;
      void desktopApi
        .getStatus()
        .then((snap) => {
          if (!cancelled && mountedRef.current && statusEpochRef.current === epochAtRequest) {
            setStatus(snap);
          }
        })
        .catch(() => {});
    }, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [status?.status, busyAction]);

  async function runNodeAction(
    kind: 'start' | 'stop' | 'restart',
    task: () => Promise<NodeStatusSnapshot>,
  ) {
    setActionError(null);
    setBusyAction(kind);
    statusEpochRef.current += 1;
    try {
      commitStatus(await task());
    } catch (err: unknown) {
      setActionError(extractErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleOpenWorkbench() {
    setActionError(null);
    setBusyAction('workbench');
    try {
      await desktopApi.openWorkbench();
    } catch (err: unknown) {
      setActionError(extractErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePair(params: {
    serverUrl: string;
    code: string;
    hostName?: string;
    force?: boolean;
  }) {
    statusEpochRef.current += 1;
    commitStatus(await desktopApi.pairNode(params));
    const [refreshedSettings, refreshedTenants] = await Promise.all([
      desktopApi.getSettings().catch(() => null),
      desktopApi.listLocalTenants().catch(() => null),
    ]);
    if (refreshedSettings) setSettings(refreshedSettings);
    if (refreshedTenants) setTenants(refreshedTenants);
  }

  async function handleUpsertEngine(input: UpsertApiEngineInput): Promise<EngineMutationResult> {
    const result = await desktopApi.upsertApiEngine(input);
    setEngines(result.summary);
    if (result.reloadAction === 'restarted') {
      const snap = await desktopApi.getStatus().catch(() => null);
      if (snap && mountedRef.current) commitStatus(snap);
    }
    return result;
  }

  async function handleDeleteEngine(id: string): Promise<EngineMutationResult> {
    const result = await desktopApi.deleteApiEngine(id);
    setEngines(result.summary);
    if (result.reloadAction === 'restarted') {
      const snap = await desktopApi.getStatus().catch(() => null);
      if (snap && mountedRef.current) commitStatus(snap);
    }
    return result;
  }

  async function handleRefreshTenants() {
    const next = await desktopApi.listLocalTenants();
    if (next && mountedRef.current) setTenants(next);
  }

  async function handleUpdateServerUrl(serverUrl: string) {
    const nextSettings = await desktopApi.updateServerUrl(serverUrl);
    setSettings(nextSettings);
    setStatus((prev) => (prev ? { ...prev, serverUrl: nextSettings.serverUrl } : prev));
  }

  async function handleToggleAutostart(enabled: boolean) {
    const actual = await desktopApi.setAutostart(enabled);
    setSettings((prev) => (prev ? { ...prev, autostart: actual } : prev));
  }

  async function handleClearLogs() {
    await desktopApi.clearLogs();
    setLogs([]);
  }

  function handleOpenEngineSetup() {
    setEngineEditorOpen(true);
    scrollToSection('section-engines');
  }

  const stderrCount = logs.filter((entry) => entry.stream === 'stderr').length;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-group">
          <BrandMark />
          <h1 className="brand-title">MuseDesk 节点控制台</h1>
          {settings && (
            <>
              <span className="meta-pill">v{settings.appVersion}</span>
              <span className="meta-pill">{formatPlatformLabel(settings.platform)}</span>
            </>
          )}
        </div>

        <div className="top-actions">
          <button type="button" className="btn btn-sm" onClick={() => setLogsOpen(true)}>
            日志
            <span className={`log-badge ${stderrCount > 0 ? 'log-badge-err' : ''}`}>
              {logs.length}
            </span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busyAction !== null || !status}
            onClick={() => void handleOpenWorkbench()}
          >
            打开工作台
          </button>
        </div>
      </header>

      <main className="main-container">
        {bootError && (
          <div className="alert alert-error" role="alert">
            <span>连接本地桌面壳失败：{bootError}</span>
            <button type="button" className="btn btn-sm" onClick={() => void loadInitialState()}>
              重试
            </button>
          </div>
        )}

        {!status || !settings ? (
          <section className="card">
            <p className="card-subtitle">正在读取本地节点状态…</p>
          </section>
        ) : (
          <>
            <OnboardingBar
              status={status}
              readyEngineCount={engines.readyCount}
              onJumpToPair={() => scrollToSection('section-pair')}
              onStartNode={() => void runNodeAction('start', desktopApi.startNode)}
              onOpenEngineSetup={handleOpenEngineSetup}
              onOpenWorkbench={() => void handleOpenWorkbench()}
            />

            <StatusCard
              status={status}
              busyAction={busyAction}
              actionError={actionError}
              onStart={() => void runNodeAction('start', desktopApi.startNode)}
              onStop={() => void runNodeAction('stop', desktopApi.stopNode)}
              onRestart={() => void runNodeAction('restart', desktopApi.restartNode)}
              onOpenWorkbench={() => void handleOpenWorkbench()}
              onOpenLogs={() => setLogsOpen(true)}
              onDismissError={() => setActionError(null)}
            />

            <PairForm
              paired={status.paired && status.status !== 'notPaired'}
              defaultServerUrl={settings.serverUrl}
              onPair={handlePair}
              onOpenWorkbench={() => void handleOpenWorkbench()}
            />

            <EnginesPanel
              summary={engines}
              editorOpen={engineEditorOpen}
              onEditorOpenChange={setEngineEditorOpen}
              onUpsert={handleUpsertEngine}
              onDelete={handleDeleteEngine}
            />

            <CollabCard
              status={status}
              readyEngineCount={engines.readyCount}
              tenants={tenants}
              onRefreshTenants={handleRefreshTenants}
              onOpenWorkbench={() => void handleOpenWorkbench()}
              onOpenEngineSetup={handleOpenEngineSetup}
            />

            <SettingsPanel
              settings={settings}
              onUpdateServerUrl={handleUpdateServerUrl}
              onToggleAutostart={handleToggleAutostart}
            />

            <UnsignedGuideCard platform={settings.platform} />
          </>
        )}
      </main>

      <LogPanel
        open={logsOpen}
        logs={logs}
        onClose={() => setLogsOpen(false)}
        onClear={handleClearLogs}
      />
    </div>
  );
}
