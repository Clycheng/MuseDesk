import { useI18nStore } from '@/lib/i18n';
import { clearDebouncedHostSync, hostWS, type WsConnectionStatus } from '@/lib/ws';
import type { CreateWorkspaceResult, UploadLocalFileResult, WorkspaceStore } from '@/stores/slices/types';

export {
  arrayBufferToBase64,
  base64ToBytes,
  getNotificationLang,
  isNodeVersionBelow,
  loadHostReadState,
  loadHostSelectedWorkspaceId,
  readStateStorageKey,
  resolveRawThreadId,
  resolveThreadDisplayName,
  safeGetLocalStorage,
  safeSetLocalStorage,
  saveHostReadState,
  saveHostSelectedWorkspaceId,
  scopeAgentId,
  scopedThreadKey,
  shouldPushBrowserNotification,
  stripHostScope,
} from '@/stores/slices/storeStorageAndCodecHelpers';

export const NOTIFY_LEVEL_STORAGE_KEY = 'musedesk.notifyLevel';
export const COMPLETION_DEBOUNCE_MS = 1800;
export const GENESIS_START_ACK_TIMEOUT_MS = 12_000;
export const GENESIS_STAGE_STALL_TIMEOUT_MS = 150_000;

export const pendingFileChunks: Record<
  string,
  { chunks: Array<Uint8Array<ArrayBuffer> | null>; received: number; total: number; mimeType: string }
> = {};

export const pendingDirectDownloads = new Map<string, { fileName: string }>();

export interface PendingUploadSession {
  resolveResult: (res: UploadLocalFileResult) => void;
  onAck?: (chunkIndex: number, ok: boolean, error?: string) => void;
  timer: number;
}

export const pendingUploads = new Map<string, PendingUploadSession>();

export interface PendingWorkspaceCreate {
  switchActive: boolean;
  resolve: (res: CreateWorkspaceResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export const pendingWorkspaceCreates = new Map<string, PendingWorkspaceCreate>();

export function settleWorkspaceCreate(
  requestId: string | undefined,
  res: CreateWorkspaceResult,
): { switchActive: boolean } {
  if (!requestId) return { switchActive: true };
  const entry = pendingWorkspaceCreates.get(requestId);
  if (!entry) return { switchActive: true };
  clearTimeout(entry.timer);
  pendingWorkspaceCreates.delete(requestId);
  entry.resolve(res);
  return { switchActive: entry.switchActive };
}

export function rejectAllPendingWorkspaceCreates(reason: string) {
  for (const [reqId, entry] of pendingWorkspaceCreates.entries()) {
    clearTimeout(entry.timer);
    pendingWorkspaceCreates.delete(reqId);
    entry.resolve({ ok: false, error: reason });
  }
}

export function rejectAllPendingUploads(reason: string) {
  rejectAllPendingWorkspaceCreates(reason);
  for (const [reqId, sess] of pendingUploads.entries()) {
    window.clearTimeout(sess.timer);
    pendingUploads.delete(reqId);
    sess.onAck?.(-1, false, reason);
    sess.resolveResult({ ok: false, error: reason });
  }
}

export const streamingMsgId: Record<string, string> = {};
export const handoffTimers: Record<string, number> = {};
export const upgradeFallbackTimers: Record<string, number> = {};
export const genesisWatchdogTimers: Record<string, number> = {};
export const diagnosticsTimers: Record<string, number> = {};

export const viewerState = {
  visible: typeof document !== 'undefined' ? !document.hidden : true,
  atBottom: true,
};

export const completionDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function clearGenesisWatchdog(hostId: string) {
  const existing = genesisWatchdogTimers[hostId];
  if (existing !== undefined) { window.clearTimeout(existing); delete genesisWatchdogTimers[hostId]; }
}

export function clearCompletionTimer(tid: string) {
  const existing = completionDebounceTimers.get(tid);
  if (existing !== undefined) { clearTimeout(existing); completionDebounceTimers.delete(tid); }
}

export function clearAllCompletionTimers() {
  clearDebouncedHostSync();
  for (const timer of completionDebounceTimers.values()) clearTimeout(timer);
  completionDebounceTimers.clear();
}

export const pendingGenesisUploadAcks = new Map<
  string,
  { resolve: (ack: { ok: boolean; error?: string; done?: boolean }) => void; timer: number }
>();

export function clearPendingGenesisUploadAcks(reason = 'upload cancelled', genesisId?: string) {
  const prefix = genesisId ? `${genesisId}:` : '';
  for (const [key, item] of pendingGenesisUploadAcks.entries()) {
    if (prefix && !key.startsWith(prefix)) continue;
    window.clearTimeout(item.timer);
    item.resolve({ ok: false, error: reason });
    pendingGenesisUploadAcks.delete(key);
  }
}

export function clearUpgradeFallbackTimer(hostId?: string) {
  if (!hostId) {
    for (const key of Object.keys(upgradeFallbackTimers)) { window.clearTimeout(upgradeFallbackTimers[key]); delete upgradeFallbackTimers[key]; }
    return;
  }
  if (upgradeFallbackTimers[hostId] !== undefined) { window.clearTimeout(upgradeFallbackTimers[hostId]); delete upgradeFallbackTimers[hostId]; }
}

export function clearHandoffTimer(threadId?: string) {
  if (!threadId) {
    for (const key of Object.keys(handoffTimers)) { window.clearTimeout(handoffTimers[key]); delete handoffTimers[key]; }
    return;
  }
  if (handoffTimers[threadId] !== undefined) { window.clearTimeout(handoffTimers[threadId]); delete handoffTimers[threadId]; }
}

let createGroupTimer: number | null = null;
export function clearCreateGroupTimer() {
  if (createGroupTimer !== null) { window.clearTimeout(createGroupTimer); createGroupTimer = null; }
}
export function setCreateGroupTimer(id: number | null) { createGroupTimer = id; }

export function clearDiagnosticsTimer(hostId?: string) {
  if (!hostId) {
    for (const k of Object.keys(diagnosticsTimers)) { window.clearTimeout(diagnosticsTimers[k]); delete diagnosticsTimers[k]; }
    return;
  }
  if (diagnosticsTimers[hostId] !== undefined) { window.clearTimeout(diagnosticsTimers[hostId]); delete diagnosticsTimers[hostId]; }
}

export function handleHostWsStatus(
  set: (partial: Partial<WorkspaceStore>) => void,
  get: () => WorkspaceStore,
  status: WsConnectionStatus,
) {
  if (status !== 'connected') {
    rejectAllPendingUploads('主机连接已断开，上传中断，请重连后重试');
    if (get().creatingGroup) {
      clearCreateGroupTimer();
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      set({
        wsStatus: status,
        creatingGroup: false,
        createGroupError: isZh ? '电脑连接已断开，建群未完成，请重连后重试' : 'Connection lost while creating group. Reconnect and try again.',
      });
      return;
    }
  }
  set({ wsStatus: status });
}

export function connectHostSocket(
  hostId: string,
  set: (partial: Partial<WorkspaceStore>) => void,
  get: () => WorkspaceStore,
) {
  hostWS.connect(
    hostId,
    (env) => get().handleEnvelope(env),
    (status) => handleHostWsStatus(set, get, status),
    {
      onRevoked: () => {
        const isZh = useI18nStore.getState().locale === 'zh-CN';
        const curHost = get().hosts.find((h) => h.id === hostId);
        const isolated = curHost?.accessMode === 'isolated_tenant';
        get().flash(
          isolated
            ? isZh ? '你已被主机拥有者移出独立隔离区，连接已断开' : 'You have been removed from this isolated workspace'
            : isZh ? '你已被移出该共享主机，连接已断开' : 'You have been removed from this shared host',
        );
        void get().syncServer();
      },
    },
  );
}
