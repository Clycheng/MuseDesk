import { useSyncExternalStore } from 'react';

export const THREAD_DRAFTS_STORAGE_KEY = 'musedesk:thread-drafts:v1';
export const MAX_THREAD_DRAFT_CHARS = 8000;
export const MAX_THREAD_DRAFT_COUNT = 60;

export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?: (key: string) => void; }
export interface ThreadDraftRecord { text: string; updatedAt: number; }
export type ThreadDraftMap = Record<string, ThreadDraftRecord>;

let memoryDrafts: ThreadDraftMap = {};
let hydratedFromDefault = false;
const listeners = new Set<() => void>();

function resolveDefaultStorage(): StorageLike | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function buildThreadDraftKey(hostId?: string | null, threadId?: string | null): string {
  const h = (hostId ?? '').trim(); const t = (threadId ?? '').trim();
  return h && t ? `${h}::${t}` : '';
}

function clipDraftText(raw: string): string {
  return raw.length <= MAX_THREAD_DRAFT_CHARS ? raw : Array.from(raw).slice(0, MAX_THREAD_DRAFT_CHARS).join('');
}

function sanitizeDraftMap(parsed: unknown): ThreadDraftMap {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: ThreadDraftMap = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!k || !v || typeof v !== 'object') continue;
    const rec = v as { text?: unknown; updatedAt?: unknown };
    if (typeof rec.text !== 'string' || !rec.text.trim()) continue;
    out[k] = { text: clipDraftText(rec.text), updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0 };
  }
  return out;
}

function pruneDraftMap(map: ThreadDraftMap): ThreadDraftMap {
  const entries = Object.entries(map);
  if (entries.length <= MAX_THREAD_DRAFT_COUNT) return map;
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const pruned: ThreadDraftMap = {};
  for (const [k, v] of entries.slice(0, MAX_THREAD_DRAFT_COUNT)) pruned[k] = v;
  return pruned;
}

export function readThreadDraftMap(storage?: StorageLike | null): ThreadDraftMap {
  if (storage !== undefined) {
    if (!storage) return {};
    try { const raw = storage.getItem(THREAD_DRAFTS_STORAGE_KEY); return raw ? sanitizeDraftMap(JSON.parse(raw)) : {}; } catch { return {}; }
  }
  if (!hydratedFromDefault) {
    hydratedFromDefault = true;
    const store = resolveDefaultStorage();
    if (store) {
      try { const raw = store.getItem(THREAD_DRAFTS_STORAGE_KEY); if (raw) memoryDrafts = pruneDraftMap(sanitizeDraftMap(JSON.parse(raw))); } catch { /* memory fallback */ }
    }
  }
  return memoryDrafts;
}

function persistDraftMap(map: ThreadDraftMap, storage?: StorageLike | null): void {
  const pruned = pruneDraftMap(map);
  const useDefault = storage === undefined;
  if (useDefault) { memoryDrafts = pruned; hydratedFromDefault = true; }
  const target = useDefault ? resolveDefaultStorage() : storage;
  if (target) {
    try {
      if (Object.keys(pruned).length === 0 && typeof target.removeItem === 'function') target.removeItem(THREAD_DRAFTS_STORAGE_KEY);
      else target.setItem(THREAD_DRAFTS_STORAGE_KEY, JSON.stringify(pruned));
    } catch { /* Safari private mode / quota full: keep memory fallback */ }
  }
  if (useDefault) { for (const fn of listeners) fn(); }
}

export function getThreadDraft(hostId?: string | null, threadId?: string | null, storage?: StorageLike | null): string {
  const key = buildThreadDraftKey(hostId, threadId);
  return key ? readThreadDraftMap(storage)[key]?.text ?? '' : '';
}

export function clearThreadDraft(hostId?: string | null, threadId?: string | null, storage?: StorageLike | null): boolean {
  const key = buildThreadDraftKey(hostId, threadId);
  if (!key) return false;
  const current = readThreadDraftMap(storage);
  if (!(key in current)) return false;
  const next = { ...current };
  delete next[key];
  persistDraftMap(next, storage);
  return true;
}

export function saveThreadDraft(
  hostId: string | null | undefined, threadId: string | null | undefined, text: string,
  opts?: { storage?: StorageLike | null; nowMs?: number },
): boolean {
  const key = buildThreadDraftKey(hostId, threadId);
  if (!key) return false;
  if (!text.trim()) return clearThreadDraft(hostId, threadId, opts?.storage);
  const clipped = clipDraftText(text);
  const current = readThreadDraftMap(opts?.storage);
  if (opts?.nowMs === undefined && current[key]?.text === clipped) return true;
  persistDraftMap({ ...current, [key]: { text: clipped, updatedAt: opts?.nowMs ?? Date.now() } }, opts?.storage);
  return true;
}

export function flushThreadDraftByKey(key: string, text: string, opts?: { storage?: StorageLike | null; nowMs?: number }): boolean {
  const sep = key.indexOf('::');
  return sep > 0 ? saveThreadDraft(key.slice(0, sep), key.slice(sep + 2), text, opts) : false;
}

export function subscribeThreadDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetThreadDraftsMemoryForTest(): void { memoryDrafts = {}; hydratedFromDefault = false; }
export function useThreadDraft(hostId?: string | null, threadId?: string | null): string {
  return useSyncExternalStore(subscribeThreadDrafts, () => getThreadDraft(hostId, threadId), () => '');
}
