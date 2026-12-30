import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export type NodeStatusKind =
  | 'notPaired'
  | 'starting'
  | 'running'
  | 'externalRunning'
  | 'crashed'
  | 'stopped';

export interface NodeStatusSnapshot {
  status: NodeStatusKind;
  paired: boolean;
  pid: number | null;
  externalPid: number | null;
  musedeskHome: string;
  serverUrl: string;
  hostId: string | null;
  hostName: string | null;
  retryInSecs: number | null;
  circuitBroken: boolean;
  lastError: string | null;
  uptimeSecs: number;
  sidecarPath: string | null;
}

export interface LogEntry {
  seq: number;
  tsMs: number;
  stream: 'stdout' | 'stderr' | 'system' | string;
  line: string;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface DesktopSettings {
  serverUrl: string;
  musedeskHome: string;
  autostart: boolean;
  notificationsEnabled?: boolean;
  themeMode?: ThemeMode;
  globalShortcutEnabled?: boolean;
  appVersion: string;
  platform: string;
}

export type PureApiEngineKind = 'api_openai' | 'api_anthropic';

export interface PublicApiEngine {
  id: string;
  displayName: string;
  kind: PureApiEngineKind | string;
  provider: string;
  baseUrl: string;
  model: string;
  contextWindow: number;
  accentColor: string;
  enabled: boolean;
  enableTools: boolean;
  hasApiKey: boolean;
  apiKeyPreview: string;
  envVarMissing: boolean;
  readyForTenants: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ApiEnginesSummary {
  engines: PublicApiEngine[];
  readyCount: number;
  otherEngineCount: number;
}

export interface UpsertApiEngineInput {
  id: string;
  displayName: string;
  kind: PureApiEngineKind;
  provider: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearApiKey?: boolean;
  contextWindow?: number;
  accentColor?: string;
  enabled?: boolean;
  enableTools?: boolean;
}

export type EngineReloadAction =
  | 'restarted'
  | 'external_restart_required'
  | 'not_running'
  | 'restart_failed';

export interface EngineMutationResult {
  summary: ApiEnginesSummary;
  reloadAction: EngineReloadAction | string;
  reloadMessage: string;
}

export interface LocalTenantMeta {
  tenantId: string;
  sizeBytes: number;
  fileCount: number;
  lastModifiedMs: number;
  hasDatabase: boolean;
}

export interface LocalTenantsSummary {
  tenantsDir: string;
  totalCount: number;
  totalBytes: number;
  tenants: LocalTenantMeta[];
}

export interface MaintenanceConfig {
  autoEnabled: boolean;
  intervalHours: number;
  idleSessionTTLMinutes: number;
  worktreeTTLDays: number;
  artifactTTLDays: number;
  optInDevCaches: boolean;
}

export interface DiskPartitionStatus {
  path: string;
  totalBytes: number;
  freeBytes: number;
  freePercent: number;
  lowDiskAlert: boolean;
}

export interface MaintenanceItem {
  path: string;
  sizeBytes: number;
  action: 'reclaimable' | 'freed' | 'skipped' | string;
  reason?: string;
}

export interface MaintenanceCategoryReport {
  layer: 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | string;
  id: string;
  label: string;
  safeAuto: boolean;
  itemCount: number;
  reclaimableBytes: number;
  freedBytes: number;
  skippedCount: number;
  items: MaintenanceItem[];
}

export interface MaintenanceReport {
  mode: 'status' | 'dry_run' | 'clean' | string;
  generatedAt: number;
  managedBytes: number;
  totalReclaimableBytes: number;
  totalFreedBytes: number;
  disk: DiskPartitionStatus;
  config: MaintenanceConfig;
  categories: MaintenanceCategoryReport[];
  lastRunAt: number;
  lastAuditSummary?: string;
}

export interface MaintenanceStatusPayload {
  report: MaintenanceReport;
  shouldShowLowDiskNotice: boolean;
  lastLowDiskNoticeAt: number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  signed: boolean;
  notes: string;
  pubDate: string;
  platform: string;
  downloadUrl: string | null;
  sha256: string | null;
  releaseUrl: string;
  checkedAtMs: number;
}

export type UpdateDownloadStatus =
  | 'started'
  | 'downloading'
  | 'verifying'
  | 'verified'
  | 'cancelled'
  | 'failed';

export interface UpdateDownloadProgress {
  status: UpdateDownloadStatus | string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  fileName: string;
  filePath: string | null;
  sha256: string | null;
  error: string | null;
}

export interface DownloadedUpdateResult {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  verified: boolean;
}

export interface UnbindResult {
  snapshot: NodeStatusSnapshot;
  archivedPath: string | null;
  localOnly: boolean;
  message: string;
}

export interface DiagnosticsExportResult {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  logCount: number;
  generatedAtMs: number;
}

export interface ServerHealthProbeResult {
  serverUrl: string;
  probeUrl: string;
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number;
  checkedAtMs: number;
  error: string | null;
}

export interface GlobalShortcutStatus {
  accelerator: string;
  enabled: boolean;
  registered: boolean;
  conflictMessage: string | null;
}

export const desktopApi = {
  getStatus: () => invoke<NodeStatusSnapshot>('get_status'),
  getLogs: () => invoke<LogEntry[]>('get_logs'),
  clearLogs: () => invoke<void>('clear_logs'),
  startNode: () => invoke<NodeStatusSnapshot>('start_node'),
  stopNode: () => invoke<NodeStatusSnapshot>('stop_node'),
  restartNode: () => invoke<NodeStatusSnapshot>('restart_node'),
  pairNode: (params: { serverUrl: string; code: string; hostName?: string; force?: boolean }) =>
    invoke<NodeStatusSnapshot>('pair_node', {
      serverUrl: params.serverUrl,
      code: params.code,
      hostName: params.hostName?.trim() ? params.hostName.trim() : null,
      ...(params.force !== undefined ? { force: params.force } : {}),
    }),
  getSettings: () => invoke<DesktopSettings>('get_settings'),
  updateServerUrl: (serverUrl: string) =>
    invoke<DesktopSettings>('update_server_url', { serverUrl }),
  setAutostart: (enabled: boolean) => invoke<boolean>('set_autostart', { enabled }),
  openWorkbench: () => invoke<void>('open_workbench'),
  openExternalUrl: (url: string) => invoke<void>('open_external_url', { url }),
  listApiEngines: () => invoke<ApiEnginesSummary>('list_api_engines'),
  upsertApiEngine: (input: UpsertApiEngineInput) =>
    invoke<EngineMutationResult>('upsert_api_engine', { input }),
  deleteApiEngine: (id: string) => invoke<EngineMutationResult>('delete_api_engine', { id }),
  listLocalTenants: () => invoke<LocalTenantsSummary>('list_local_tenants'),
  maintenanceStatus: () => invoke<MaintenanceStatusPayload>('maintenance_status'),
  maintenanceDryRun: (includeDevCaches = false) =>
    invoke<MaintenanceReport>('maintenance_dry_run', { includeDevCaches }),
  maintenanceClean: () => invoke<MaintenanceReport>('maintenance_clean'),
  maintenanceSetAuto: (enabled: boolean) =>
    invoke<MaintenanceConfig>('maintenance_set_auto', { enabled }),
  dismissLowDiskNotice: () => invoke<number>('dismiss_low_disk_notice'),
  checkForUpdates: (force = false) =>
    invoke<UpdateCheckResult | null>('check_for_updates', { force }),
  downloadUpdate: (url: string, expectedSha256: string) =>
    invoke<DownloadedUpdateResult>('download_update', { url, expectedSha256 }),
  cancelUpdateDownload: () => invoke<boolean>('cancel_update_download'),
  openDownloadedFile: (path: string, revealInFolder = false) =>
    invoke<void>('open_downloaded_file', { path, revealInFolder }),
  unbindNode: (params?: { archiveData?: boolean; localOnly?: boolean }) =>
    invoke<UnbindResult>('unbind_node', {
      archiveData: params?.archiveData ?? false,
      localOnly: params?.localOnly ?? false,
    }),
  exportDiagnostics: () => invoke<DiagnosticsExportResult>('export_diagnostics'),
  setNotificationsEnabled: (enabled: boolean) =>
    invoke<boolean>('set_notifications_enabled', { enabled }),
  probeServerHealth: (serverUrl?: string) =>
    invoke<ServerHealthProbeResult>('probe_server_health', {
      ...(serverUrl?.trim() ? { serverUrl: serverUrl.trim() } : {}),
    }),
  setGlobalShortcut: (enabled: boolean) =>
    invoke<GlobalShortcutStatus>('set_global_shortcut', { enabled }),
  getShortcutStatus: () => invoke<GlobalShortcutStatus>('get_shortcut_status'),
  setThemeMode: (themeMode: ThemeMode) => invoke<ThemeMode>('set_theme_mode', { themeMode }),
  onStatusChange: (cb: (snapshot: NodeStatusSnapshot) => void): Promise<UnlistenFn> =>
    listen<NodeStatusSnapshot>('sidecar://status', (event) => cb(event.payload)),
  onLogEntry: (cb: (entry: LogEntry) => void): Promise<UnlistenFn> =>
    listen<LogEntry>('sidecar://log', (event) => cb(event.payload)),
  onUpdateDownloadProgress: (
    cb: (progress: UpdateDownloadProgress) => void,
  ): Promise<UnlistenFn> =>
    listen<UpdateDownloadProgress>('updater://progress', (event) => cb(event.payload)),
};

export const STATUS_LABELS: Record<NodeStatusKind, string> = {
  notPaired: '未配对',
  starting: '启动中',
  running: '运行中',
  externalRunning: '外部节点运行中',
  crashed: '异常退出',
  stopped: '已停止',
};
