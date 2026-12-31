import { useI18nStore } from '@/lib/i18n';
import type { ReadStateMap } from '@musedesk/core';
import type { Agent, Thread } from '@/types/musedesk';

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
