import { useI18nStore } from '@/lib/i18n';
import { clearDebouncedHostSync, hostWS, type WsConnectionStatus } from '@/lib/ws';
import type { ReadStateMap } from '@musedesk/core';
import type { Agent, Thread } from '@/types/musedesk';
import type { CreateWorkspaceResult, UploadLocalFileResult, WorkspaceStore } from '@/stores/slices/types';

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

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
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
  if (existing !== undefined) {
    window.clearTimeout(existing);
    delete genesisWatchdogTimers[hostId];
  }
}

export function isNodeVersionBelow(version: string | undefined, minMajor: number, minMinor: number, minPatch = 0): boolean {
  if (!version) return false;
  const m = version.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3] ?? '0');
  if (major !== minMajor) return major < minMajor;
  if (minor !== minMinor) return minor < minMinor;
  return patch < minPatch;
}

export function clearCompletionTimer(tid: string) {
  const existing = completionDebounceTimers.get(tid);
  if (existing !== undefined) {
    clearTimeout(existing);
    completionDebounceTimers.delete(tid);
  }
}

export function clearAllCompletionTimers() {
  clearDebouncedHostSync();
  for (const timer of completionDebounceTimers.values()) {
    clearTimeout(timer);
  }
  completionDebounceTimers.clear();
}

export function safeGetLocalStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetLocalStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage quota or privacy mode errors
  }
}

export function readStateStorageKey(userId: string | undefined, hostId: string): string {
  return `musedesk.readState.v1:${userId || 'self-hosted'}:${hostId}`;
}

export function loadHostReadState(
  userId: string | undefined,
  hostId: string,
): { map: ReadStateMap; persisted: boolean } {
  if (!hostId) return { map: {}, persisted: false };
  const raw = safeGetLocalStorage(readStateStorageKey(userId, hostId));
  if (raw === null) return { map: {}, persisted: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { map: {}, persisted: false };
    }
    const map: ReadStateMap = {};
    for (const [tid, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const obj = val as Record<string, unknown>;
      const countableCount = Number(obj.countableCount);
      const lastTs = Number(obj.lastTs);
      const updatedAt = Number(obj.updatedAt);
      if (!Number.isFinite(countableCount) || countableCount < 0) continue;
      map[tid] = {
        countableCount: Math.floor(countableCount),
        lastTs: Number.isFinite(lastTs) && lastTs > 0 ? lastTs : 0,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now(),
      };
    }
    return { map, persisted: true };
  } catch {
    return { map: {}, persisted: false };
  }
}

export function saveHostReadState(userId: string | undefined, hostId: string, map: ReadStateMap): void {
  if (!hostId) return;
  safeSetLocalStorage(readStateStorageKey(userId, hostId), JSON.stringify(map));
}

export function loadHostSelectedWorkspaceId(hostId: string): string {
  if (!hostId) return 'all';
  const raw = safeGetLocalStorage(`musedesk.selectedWorkspace.v1:${hostId}`);
  return raw?.trim() || 'all';
}

export function saveHostSelectedWorkspaceId(hostId: string, wsId: string): void {
  if (!hostId) return;
  safeSetLocalStorage(`musedesk.selectedWorkspace.v1:${hostId}`, wsId || 'all');
}

export function shouldPushBrowserNotification(): boolean {
  if (typeof document === 'undefined') return false;
  return document.hidden || !document.hasFocus();
}

export function getNotificationLang(): 'zh' | 'en' {
  return useI18nStore.getState().locale === 'zh-CN' ? 'zh' : 'en';
}

export function resolveThreadDisplayName(thread: Thread | undefined, agents: Agent[]): string {
  if (!thread) return 'MuseDesk';
  if (thread.type === 'group') return thread.name || 'MuseDesk';
  return agents.find((a) => a.id === thread.agentId)?.name || thread.name || 'MuseDesk';
}

export const pendingGenesisUploadAcks = new Map<
  string,
  {
    resolve: (ack: { ok: boolean; error?: string; done?: boolean }) => void;
    timer: number;
  }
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
    for (const key of Object.keys(upgradeFallbackTimers)) {
      window.clearTimeout(upgradeFallbackTimers[key]);
      delete upgradeFallbackTimers[key];
    }
    return;
  }
  if (upgradeFallbackTimers[hostId] !== undefined) {
    window.clearTimeout(upgradeFallbackTimers[hostId]);
    delete upgradeFallbackTimers[hostId];
  }
}

export function clearHandoffTimer(threadId?: string) {
  if (!threadId) {
    for (const key of Object.keys(handoffTimers)) {
      window.clearTimeout(handoffTimers[key]);
      delete handoffTimers[key];
    }
    return;
  }
  if (handoffTimers[threadId] !== undefined) {
    window.clearTimeout(handoffTimers[threadId]);
    delete handoffTimers[threadId];
  }
}

let createGroupTimer: number | null = null;
export function clearCreateGroupTimer() {
  if (createGroupTimer !== null) {
    window.clearTimeout(createGroupTimer);
    createGroupTimer = null;
  }
}
export function setCreateGroupTimer(id: number | null) {
  createGroupTimer = id;
}

export function clearDiagnosticsTimer(hostId?: string) {
  if (!hostId) {
    for (const k of Object.keys(diagnosticsTimers)) {
      window.clearTimeout(diagnosticsTimers[k]);
      delete diagnosticsTimers[k];
    }
    return;
  }
  if (diagnosticsTimers[hostId] !== undefined) {
    window.clearTimeout(diagnosticsTimers[hostId]);
    delete diagnosticsTimers[hostId];
  }
}

export function scopedThreadKey(hostId: string, rawTid: string): string {
  if (!rawTid) return '';
  if (hostId && rawTid.startsWith(`${hostId}:`)) return rawTid;
  return hostId ? `${hostId}:${rawTid}` : rawTid;
}

export function stripHostScope(hostId: string, scopedOrRaw: string): string {
  const s = String(scopedOrRaw || '').trim();
  if (!s) return '';
  const prefix = `${hostId}:`;
  return hostId && s.startsWith(prefix) ? s.slice(prefix.length) : s;
}

export function scopeAgentId(hostId: string, rawId: string): string {
  const clean = String(rawId || '').trim();
  if (!clean) return '';
  if (clean.startsWith(`${hostId}:`)) return clean;
  return `${hostId}:${clean}`;
}

export function resolveRawThreadId(threads: Thread[], threadId: string): string {
  const t = threads.find((x) => x.id === threadId);
  if (t) return t.rawId || t.id;
  const idx = threadId.indexOf(':');
  return idx >= 0 ? threadId.slice(idx + 1) : threadId;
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
            ? isZh
              ? '你已被主机拥有者移出独立隔离区，连接已断开'
              : 'You have been removed from this isolated workspace'
            : isZh
              ? '你已被移出该共享主机，连接已断开'
              : 'You have been removed from this shared host',
        );
        void get().syncServer();
      },
    },
  );
}
