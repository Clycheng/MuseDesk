export interface VaultStats {
  agents: number;
  threads: number;
  messages: number;
  docs: number;
  schedules: number;
  memoryItems: number;
}

export interface CloudVaultMeta {
  exists: boolean;
  sha256?: string;
  sourceHost?: string;
  sizeBytes?: number;
  updatedAt?: number;
  stats?: VaultStats;
  error?: string;
}

export interface SyncStatusSnapshot {
  hostName: string;
  hasPassphrase: boolean;
  autoSync: boolean;
  lastPushAt?: number;
  lastPullAt?: number;
  lastSha256?: string;
  inSync: boolean;
  local: VaultStats;
  cloud: CloudVaultMeta;
}

export interface SyncImportReport {
  agentsMerged: number;
  threadsMerged: number;
  messagesAdded: number;
  docsMerged: number;
  schedulesMerged: number;
  memoryItemsMerged: number;
  workspacesRemapped: number;
}

export type SyncBusyAction = 'push' | 'pull' | 'delete' | null;

export interface SyncNotice {
  kind: 'ok' | 'err';
  text: string;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTime(ms?: number): string {
  if (!ms || ms <= 0) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
