import { useSyncExternalStore } from 'react';

export const READING_PREFS_STORAGE_KEY = 'musedesk:reading-prefs:v1';

export type ReadingFontSize = 'default' | 'large' | 'xlarge';
export type ReadingDensity = 'compact' | 'comfortable' | 'relaxed';
export interface ReadingPrefs {
  readonly fontSize: ReadingFontSize;
  readonly density: ReadingDensity;
}

export const DEFAULT_READING_PREFS: Readonly<ReadingPrefs> = Object.freeze({
  fontSize: 'default',
  density: 'comfortable',
});

const VALID_FONTS = new Set<ReadingFontSize>(['default', 'large', 'xlarge']);
const VALID_DENSITIES = new Set<ReadingDensity>(['compact', 'comfortable', 'relaxed']);
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedPrefs: Readonly<ReadingPrefs> = DEFAULT_READING_PREFS;
let memoryFallback: Readonly<ReadingPrefs> | null = null;
let storageBound = false;

function freezePrefs(next: ReadingPrefs): Readonly<ReadingPrefs> {
  return next.fontSize === DEFAULT_READING_PREFS.fontSize && next.density === DEFAULT_READING_PREFS.density
    ? DEFAULT_READING_PREFS
    : Object.freeze({ fontSize: next.fontSize, density: next.density });
}

export function normalizeReadingPrefs(raw: unknown): ReadingPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_READING_PREFS };
  const rec = raw as Record<string, unknown>;
  return {
    fontSize: VALID_FONTS.has(rec.fontSize as ReadingFontSize) ? (rec.fontSize as ReadingFontSize) : DEFAULT_READING_PREFS.fontSize,
    density: VALID_DENSITIES.has(rec.density as ReadingDensity) ? (rec.density as ReadingDensity) : DEFAULT_READING_PREFS.density,
  };
}

function readStorageRaw(): { ok: true; raw: string | null } | { ok: false } {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis) || !globalThis.localStorage) return { ok: false };
    return { ok: true, raw: globalThis.localStorage.getItem(READING_PREFS_STORAGE_KEY) };
  } catch {
    return { ok: false };
  }
}

export function getReadingPrefs(): Readonly<ReadingPrefs> {
  const res = readStorageRaw();
  if (!res.ok) return memoryFallback ?? cachedPrefs;
  memoryFallback = null;
  if (res.raw === cachedRaw) return cachedPrefs;
  cachedRaw = res.raw;
  let parsed: Readonly<ReadingPrefs> = DEFAULT_READING_PREFS;
  if (res.raw) {
    try { parsed = freezePrefs(normalizeReadingPrefs(JSON.parse(res.raw))); } catch { parsed = DEFAULT_READING_PREFS; }
  }
  if (parsed.fontSize !== cachedPrefs.fontSize || parsed.density !== cachedPrefs.density) cachedPrefs = parsed;
  return cachedPrefs;
}

function notifyListeners(): void {
  for (const fn of listeners) fn();
}

export function setReadingPrefs(patch: Partial<ReadingPrefs>): Readonly<ReadingPrefs> {
  const current = getReadingPrefs();
  const merged = normalizeReadingPrefs({
    fontSize: patch.fontSize ?? current.fontSize,
    density: patch.density ?? current.density,
  });
  if (merged.fontSize === current.fontSize && merged.density === current.density) return current;
  const next = freezePrefs(merged);
  cachedPrefs = next;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const serialized = JSON.stringify(next);
      globalThis.localStorage.setItem(READING_PREFS_STORAGE_KEY, serialized);
      cachedRaw = serialized;
      memoryFallback = null;
    } else {
      cachedRaw = undefined;
      memoryFallback = next;
    }
  } catch {
    cachedRaw = undefined;
    memoryFallback = next;
  }
  notifyListeners();
  return next;
}

export function subscribeReadingPrefs(listener: () => void): () => void {
  if (!storageBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    storageBound = true;
    window.addEventListener('storage', (e) => {
      if (e.key === null || e.key === READING_PREFS_STORAGE_KEY) { cachedRaw = undefined; notifyListeners(); }
    });
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getServerReadingPrefs = (): Readonly<ReadingPrefs> => DEFAULT_READING_PREFS;

export function useReadingPrefs(): Readonly<ReadingPrefs> {
  try { return useSyncExternalStore(subscribeReadingPrefs, getReadingPrefs, getServerReadingPrefs); } catch { return getReadingPrefs(); }
}
