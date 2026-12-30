export interface MaintenanceConfig {
  autoEnabled: boolean;
  intervalHours: number;
  idleSessionTTLMinutes: number;
  worktreeTTLDays: number;
  artifactTTLDays: number;
  optInDevCaches: boolean;
}

export type MaintenanceConfigPatch = Partial<MaintenanceConfig>;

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
  action: 'reclaimable' | 'freed' | 'skipped' | (string & {});
  reason?: string;
}

export interface MaintenanceCategoryReport {
  layer: 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | (string & {});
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
  mode: 'status' | 'dry_run' | 'clean' | (string & {});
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

export type HostMaintenanceStatus = 'idle' | 'loading' | 'dry_running' | 'cleaning' | 'updating' | 'ready' | 'error';

export interface HostMaintenanceState {
  status: HostMaintenanceStatus;
  report?: MaintenanceReport;
  dryRunReport?: MaintenanceReport;
  error?: string;
  lastRunFreedBytes?: number;
  updatedAt?: number;
}
