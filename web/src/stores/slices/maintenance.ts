import { isNonOwnerHost } from '@/features/team/teamApi';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type {
  HostMaintenanceState,
  HostMaintenanceStatus,
  MaintenanceConfig,
  MaintenanceConfigPatch,
  MaintenanceReport,
  WsEnvelope,
} from '@/types/musedesk';

export type MaintenanceSlice = Pick<
  WorkspaceStore,
  'requestMaintenanceStatus' | 'runMaintenanceDryRun' | 'runMaintenanceClean' | 'updateMaintenanceConfig'
>;

const maintenanceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const OFFLINE_ERROR = '主机当前离线，请在本机终端运行 musedesk-node maintenance dry-run --json 或 clean --json。';
const TIMEOUT_ERROR = '自维护请求超时，请确认本机节点在线且版本已更新后重试。';
const MAINT_EVENTS = new Set([
  'maintenance.state',
  'maintenance.dry_run.result',
  'maintenance.run.result',
  'maintenance.config.result',
]);

export function clearMaintenanceTimer(hostId?: string) {
  if (hostId) {
    const t = maintenanceTimers.get(hostId);
    if (t) clearTimeout(t);
    maintenanceTimers.delete(hostId);
    return;
  }
  for (const t of maintenanceTimers.values()) clearTimeout(t);
  maintenanceTimers.clear();
}

function getOwnerHost(get: StoreGet, hostId: string) {
  if (!hostId) return null;
  const host = get().hosts.find((h) => h.id === hostId);
  return !host || isNonOwnerHost(host) ? null : host;
}

function setHostMaintenance(get: StoreGet, set: StoreSet, hostId: string, next: HostMaintenanceState) {
  set({ hostMaintenanceByHostId: { ...get().hostMaintenanceByHostId, [hostId]: next } });
}

function sendOwnerCommand(
  get: StoreGet,
  set: StoreSet,
  hostId: string,
  cmd: string,
  body: Record<string, unknown>,
  pendingStatus: HostMaintenanceStatus,
  timeoutMs: number,
) {
  const host = getOwnerHost(get, hostId);
  if (!host) return;
  const prev = get().hostMaintenanceByHostId[hostId];
  if (prev && (prev.status === 'cleaning' || prev.status === 'dry_running')) return;
  if (host.status !== 'online' || get().wsStatus !== 'connected') {
    setHostMaintenance(get, set, hostId, { ...prev, status: 'error', error: OFFLINE_ERROR, updatedAt: Date.now() });
    return;
  }
  clearMaintenanceTimer(hostId);
  setHostMaintenance(get, set, hostId, { ...prev, status: pendingStatus, error: undefined, updatedAt: Date.now() });
  if (!hostWS.send(cmd, '', '', body)) {
    setHostMaintenance(get, set, hostId, { ...prev, status: 'error', error: OFFLINE_ERROR, updatedAt: Date.now() });
    return;
  }
  const timer = setTimeout(() => {
    maintenanceTimers.delete(hostId);
    const cur = get().hostMaintenanceByHostId[hostId];
    if (cur?.status === pendingStatus) {
      setHostMaintenance(get, set, hostId, { ...cur, status: 'error', error: TIMEOUT_ERROR, updatedAt: Date.now() });
    }
  }, timeoutMs);
  maintenanceTimers.set(hostId, timer);
}

export function createMaintenanceSlice(set: StoreSet, get: StoreGet): MaintenanceSlice {
  return {
    requestMaintenanceStatus: (hostId) =>
      sendOwnerCommand(get, set, hostId, 'maintenance.status', {}, 'loading', 12_000),
    runMaintenanceDryRun: (hostId, includeDevCaches = false) =>
      sendOwnerCommand(get, set, hostId, 'maintenance.dry_run', { includeDevCaches }, 'dry_running', 20_000),
    runMaintenanceClean: (hostId) =>
      sendOwnerCommand(get, set, hostId, 'maintenance.run', {}, 'cleaning', 25_000),
    updateMaintenanceConfig: (hostId, patch: MaintenanceConfigPatch) =>
      sendOwnerCommand(get, set, hostId, 'maintenance.config.update', { ...patch }, 'updating', 12_000),
  };
}

export function dispatchMaintenanceEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (!MAINT_EVENTS.has(env.type)) return false;
  clearMaintenanceTimer(hostId);
  if (!getOwnerHost(get, hostId)) return true;
  const prev = get().hostMaintenanceByHostId[hostId];
  if (b.ok === false) {
    const errMsg = typeof b.error === 'string' && b.error.trim() ? b.error.trim() : '自维护操作失败';
    setHostMaintenance(get, set, hostId, { ...prev, status: 'error', error: errMsg, updatedAt: Date.now() });
    return true;
  }
  const incomingReport = b.report && typeof b.report === 'object' ? (b.report as MaintenanceReport) : undefined;
  const incomingConfig = b.config && typeof b.config === 'object' ? (b.config as MaintenanceConfig) : undefined;
  const mergedReport = incomingReport
    ? incomingConfig
      ? { ...incomingReport, config: incomingConfig }
      : incomingReport
    : prev?.report && incomingConfig
      ? { ...prev.report, config: incomingConfig }
      : prev?.report;

  if (env.type === 'maintenance.dry_run.result') {
    setHostMaintenance(get, set, hostId, {
      ...prev,
      status: 'ready',
      report: mergedReport,
      dryRunReport: incomingReport ?? prev?.dryRunReport,
      error: undefined,
      updatedAt: Date.now(),
    });
    return true;
  }
  if (env.type === 'maintenance.run.result') {
    const freed = incomingReport?.totalFreedBytes ?? 0;
    setHostMaintenance(get, set, hostId, {
      ...prev,
      status: 'ready',
      report: mergedReport,
      dryRunReport: undefined,
      lastRunFreedBytes: freed,
      error: undefined,
      updatedAt: Date.now(),
    });
    get().flash(freed > 0 ? '安全释放完成' : '安全巡检完成，暂无可释放冗余');
    return true;
  }
  setHostMaintenance(get, set, hostId, { ...prev, status: 'ready', report: mergedReport, error: undefined, updatedAt: Date.now() });
  return true;
}
