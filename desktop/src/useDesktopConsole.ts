import { useCallback, useEffect, useRef, useState } from 'react';
import {
  desktopApi,
  type ApiEnginesSummary,
  type DesktopSettings,
  type EngineMutationResult,
  type LocalTenantsSummary,
  type LogEntry,
  type MaintenanceReport,
  type MaintenanceStatusPayload,
  type NodeStatusSnapshot,
  type UpdateCheckResult,
  type UpsertApiEngineInput,
} from './api';
import { extractErrorMessage, mergeLogEntry, mergeLogSnapshot } from './validation';

const EMPTY_ENGINES: ApiEnginesSummary = { engines: [], readyCount: 0, otherEngineCount: 0 };
const EMPTY_TENANTS: LocalTenantsSummary = {
  tenantsDir: '',
  totalCount: 0,
  totalBytes: 0,
  tenants: [],
};

export type BusyAction = 'start' | 'stop' | 'restart' | 'workbench' | null;

export function useDesktopConsole() {
  const [status, setStatus] = useState<NodeStatusSnapshot | null>(null);
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [engines, setEngines] = useState<ApiEnginesSummary>(EMPTY_ENGINES);
  const [tenants, setTenants] = useState<LocalTenantsSummary>(EMPTY_TENANTS);
  const [maintenance, setMaintenance] = useState<MaintenanceStatusPayload | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [showUpToDate, setShowUpToDate] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [engineEditorOpen, setEngineEditorOpen] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [unbindNotice, setUnbindNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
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
      const [snap, cfg, initialLogs, engineData, tenantData, maintData] = await Promise.all([
        desktopApi.getStatus(),
        desktopApi.getSettings(),
        desktopApi.getLogs(),
        desktopApi.listApiEngines().catch(() => null),
        desktopApi.listLocalTenants().catch(() => null),
        desktopApi.maintenanceStatus().catch(() => null),
      ]);
      if (!mountedRef.current) return;
      commitStatus(snap);
      setSettings(cfg);
      setLogs((prev) => mergeLogSnapshot(prev, initialLogs));
      if (engineData) setEngines(engineData);
      if (tenantData) setTenants(tenantData);
      if (maintData) setMaintenance(maintData);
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

    // Silent update check 3s after launch (backend enforces 24h throttle when force=false).
    const updateTimer = window.setTimeout(() => {
      void desktopApi
        .checkForUpdates(false)
        .then((res) => {
          if (mountedRef.current && res && res.hasUpdate) {
            setUpdateInfo(res);
            setShowUpToDate(false);
          }
        })
        .catch(() => {});
    }, 3_000);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(updateTimer);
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

  async function handleRefreshMaintenance() {
    const next = await desktopApi.maintenanceStatus();
    if (next && mountedRef.current) setMaintenance(next);
  }

  async function handleDryRunMaintenance(includeDevCaches: boolean): Promise<MaintenanceReport> {
    return desktopApi.maintenanceDryRun(includeDevCaches);
  }

  async function handleCleanMaintenance(): Promise<MaintenanceReport> {
    const cleanReport = await desktopApi.maintenanceClean();
    const refreshed = await desktopApi.maintenanceStatus().catch(() => null);
    if (mountedRef.current) {
      if (refreshed) {
        setMaintenance(refreshed);
      } else {
        setMaintenance((prev) => (prev ? { ...prev, report: cleanReport } : prev));
      }
    }
    return cleanReport;
  }

  async function handleSetAutoMaintenance(enabled: boolean) {
    const updatedCfg = await desktopApi.maintenanceSetAuto(enabled);
    if (mountedRef.current) {
      setMaintenance((prev) =>
        prev ? { ...prev, report: { ...prev.report, config: updatedCfg } } : prev,
      );
    }
  }

  async function handleDismissLowDiskNotice() {
    const ts = await desktopApi.dismissLowDiskNotice();
    if (mountedRef.current) {
      setMaintenance((prev) =>
        prev ? { ...prev, shouldShowLowDiskNotice: false, lastLowDiskNoticeAt: ts } : prev,
      );
    }
  }

  async function handleCheckForUpdates(force: boolean) {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await desktopApi.checkForUpdates(force);
      if (mountedRef.current && res) {
        setUpdateInfo(res);
        setShowUpToDate(force && !res.hasUpdate);
      }
    } catch (err: unknown) {
      if (mountedRef.current) setUpdateError(extractErrorMessage(err));
    } finally {
      if (mountedRef.current) setCheckingUpdate(false);
    }
  }

  async function handleOpenExternalUrl(url: string) {
    setActionError(null);
    try {
      await desktopApi.openExternalUrl(url);
    } catch (err: unknown) {
      setActionError(extractErrorMessage(err));
    }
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

  async function handleToggleNotifications(enabled: boolean) {
    const actual = await desktopApi.setNotificationsEnabled(enabled);
    setSettings((prev) => (prev ? { ...prev, notificationsEnabled: actual } : prev));
  }

  async function handleUnbindNode(params: { archiveData: boolean; localOnly: boolean }) {
    statusEpochRef.current += 1;
    const result = await desktopApi.unbindNode(params);
    if (!mountedRef.current) return;
    commitStatus(result.snapshot);
    const archiveHint =
      result.archivedPath && !result.message.includes(result.archivedPath)
        ? `（旧数据已归档至 ${result.archivedPath}）`
        : '';
    setUnbindNotice(`${result.message}${archiveHint}`);
    const refreshedTenants = await desktopApi.listLocalTenants().catch(() => null);
    if (refreshedTenants && mountedRef.current) setTenants(refreshedTenants);
  }

  async function handleClearLogs() {
    await desktopApi.clearLogs();
    setLogs([]);
  }

  const patchSettings = useCallback((patch: Partial<DesktopSettings>) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  return {
    status,
    settings,
    patchSettings,
    logs,
    engines,
    tenants,
    maintenance,
    updateInfo,
    showUpToDate,
    checkingUpdate,
    updateError,
    engineEditorOpen,
    setEngineEditorOpen,
    bootError,
    actionError,
    setActionError,
    unbindNotice,
    setUnbindNotice,
    busyAction,
    logsOpen,
    setLogsOpen,
    loadInitialState,
    runNodeAction,
    handleOpenWorkbench,
    handlePair,
    handleUpsertEngine,
    handleDeleteEngine,
    handleRefreshTenants,
    handleRefreshMaintenance,
    handleDryRunMaintenance,
    handleCleanMaintenance,
    handleSetAutoMaintenance,
    handleDismissLowDiskNotice,
    handleCheckForUpdates,
    handleOpenExternalUrl,
    handleUpdateServerUrl,
    handleToggleAutostart,
    handleToggleNotifications,
    handleUnbindNode,
    handleClearLogs,
    dismissUpdateBanner: () => {
      setUpdateInfo(null);
      setShowUpToDate(false);
      setUpdateError(null);
    },
  };
}
