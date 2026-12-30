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

export interface DesktopSettings {
  serverUrl: string;
  musedeskHome: string;
  autostart: boolean;
  appVersion: string;
  platform: string;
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
  onStatusChange: (cb: (snapshot: NodeStatusSnapshot) => void): Promise<UnlistenFn> =>
    listen<NodeStatusSnapshot>('sidecar://status', (event) => cb(event.payload)),
  onLogEntry: (cb: (entry: LogEntry) => void): Promise<UnlistenFn> =>
    listen<LogEntry>('sidecar://log', (event) => cb(event.payload)),
};

export const STATUS_LABELS: Record<NodeStatusKind, string> = {
  notPaired: '未配对',
  starting: '启动中',
  running: '运行中',
  externalRunning: '外部节点运行中',
  crashed: '异常退出',
  stopped: '已停止',
};
