import { useSyncExternalStore } from 'react';

export const THREAD_NOTES_STORAGE_KEY = 'musedesk:thread-notes:v1';
export const MAX_THREAD_NOTE_CHARS = 12000;
export const MAX_THREAD_NOTE_THREADS = 60;

export interface ThreadNoteEntry { readonly text: string; readonly updatedAt: number; }
export type ThreadNoteMap = Readonly<Record<string, ThreadNoteEntry>>;

const EMPTY_MAP: ThreadNoteMap = Object.freeze({});
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedMap: ThreadNoteMap = EMPTY_MAP;
let memoryFallback: ThreadNoteMap | null = null;
let storageBound = false;

export function buildThreadNoteKey(hostId?: string | null, threadId?: string | null): string | null {
  const h = typeof hostId === 'string' ? hostId.trim() : '';
  const t = typeof threadId === 'string' ? threadId.trim() : '';
  return h && t ? `${h}::${t}` : null;
}

function isValidNoteKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const idx = key.indexOf('::');
  return idx > 0 && idx < key.length - 2 && key.slice(0, idx).trim().length > 0 && key.slice(idx + 2).trim().length > 0;
}

const clipCodePoints = (raw: string, max = MAX_THREAD_NOTE_CHARS): string =>
  raw.length <= max ? raw : Array.from(raw).slice(0, max).join('');

function freezeBoundedMap(entries: Array<[string, ThreadNoteEntry]>): ThreadNoteMap {
  if (entries.length === 0) return EMPTY_MAP;
  const bounded = entries.length > MAX_THREAD_NOTE_THREADS
    ? [...entries].sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, MAX_THREAD_NOTE_THREADS)
    : entries;
  const out: Record<string, ThreadNoteEntry> = {};
  for (const [k, v] of bounded) out[k] = Object.isFrozen(v) ? v : Object.freeze({ text: v.text, updatedAt: v.updatedAt });
  return Object.freeze(out);
}

function sanitizeNoteMap(raw: unknown): ThreadNoteMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_MAP;
  const entries: Array<[string, ThreadNoteEntry]> = [];
  for (const [k, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!isValidNoteKey(k) || !val || typeof val !== 'object') continue;
    const rec = val as { text?: unknown; updatedAt?: unknown };
    if (typeof rec.text !== 'string' || !rec.text.trim()) continue;
    const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) && rec.updatedAt >= 0 ? rec.updatedAt : 0;
    entries.push([k, Object.freeze({ text: clipCodePoints(rec.text), updatedAt })]);
  }
  return freezeBoundedMap(entries);
}

function getLocalStorage(): Storage | null {
  try { return typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage ? globalThis.localStorage : null; } catch { return null; }
}

export function readThreadNoteMap(): ThreadNoteMap {
  let raw: string | null;
  try {
    const store = getLocalStorage();
    if (!store) return memoryFallback ?? cachedMap;
    raw = store.getItem(THREAD_NOTES_STORAGE_KEY);
  } catch { return memoryFallback ?? cachedMap; }
  memoryFallback = null;
  if (raw === cachedRaw) return cachedMap;
  cachedRaw = raw;
  if (!raw) { cachedMap = EMPTY_MAP; return cachedMap; }
  try { cachedMap = sanitizeNoteMap(JSON.parse(raw)); } catch { cachedMap = EMPTY_MAP; }
  return cachedMap;
}

function persistNoteMap(next: ThreadNoteMap): void {
  cachedMap = next;
  const empty = Object.keys(next).length === 0;
  try {
    const store = getLocalStorage();
    if (!store) { cachedRaw = undefined; memoryFallback = next; }
    else if (empty) {
      if (typeof store.removeItem === 'function') { store.removeItem(THREAD_NOTES_STORAGE_KEY); cachedRaw = null; }
      else { store.setItem(THREAD_NOTES_STORAGE_KEY, '{}'); cachedRaw = '{}'; }
      memoryFallback = null;
    } else { const s = JSON.stringify(next); store.setItem(THREAD_NOTES_STORAGE_KEY, s); cachedRaw = s; memoryFallback = null; }
  } catch { cachedRaw = undefined; memoryFallback = next; }
  for (const fn of listeners) fn();
}

export function flushThreadNoteByKey(key: string | null | undefined, text: string, nowMs = Date.now()): boolean {
  if (!isValidNoteKey(key)) return false;
  const current = readThreadNoteMap();
  if (!text.trim()) {
    if (!(key in current)) return false;
    persistNoteMap(freezeBoundedMap(Object.entries(current).filter(([k]) => k !== key)));
    return true;
  }
  const clipped = clipCodePoints(text);
  if (current[key]?.text === clipped) return false;
  const nextEntries: Array<[string, ThreadNoteEntry]> = Object.entries(current).filter(([k]) => k !== key);
  nextEntries.push([key, Object.freeze({ text: clipped, updatedAt: nowMs })]);
  persistNoteMap(freezeBoundedMap(nextEntries));
  return true;
}

export const setThreadNote = (hostId: string | null | undefined, threadId: string | null | undefined, text: string, nowMs?: number) =>
  flushThreadNoteByKey(buildThreadNoteKey(hostId, threadId), text, nowMs);
export const clearThreadNote = (hostId: string | null | undefined, threadId: string | null | undefined) =>
  flushThreadNoteByKey(buildThreadNoteKey(hostId, threadId), '');
export const getThreadNote = (hostId?: string | null, threadId?: string | null): string => {
  const key = buildThreadNoteKey(hostId, threadId);
  return key ? (readThreadNoteMap()[key]?.text ?? '') : '';
};
export function subscribeThreadNotes(listener: () => void): () => void {
  if (!storageBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    storageBound = true;
    window.addEventListener('storage', (e) => { if (e.key === null || e.key === THREAD_NOTES_STORAGE_KEY) { cachedRaw = undefined; for (const fn of listeners) fn(); } });
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useThreadNote(hostId?: string | null, threadId?: string | null): string {
  try { return useSyncExternalStore(subscribeThreadNotes, () => getThreadNote(hostId, threadId), () => ''); } catch { return getThreadNote(hostId, threadId); }
}
