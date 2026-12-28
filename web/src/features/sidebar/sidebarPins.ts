export const MAX_PINNED_THREADS = 12;
export const SIDEBAR_PINS_EVENT = 'musedesk:sidebar-pins-changed';

export function sidebarPinsStorageKey(hostId?: string | null): string {
  const clean = (hostId || '').trim();
  return `musedesk:pins:v1:${clean || 'local'}`;
}

export function sidebarDismissedPinsStorageKey(hostId?: string | null): string {
  const clean = (hostId || '').trim();
  return `musedesk:pins-dismissed:v1:${clean || 'local'}`;
}

export function sanitizePinnedIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_PINNED_THREADS) break;
  }
  return out;
}

function resolveDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readPinnedThreadIds(
  hostId?: string | null,
  storage: Pick<Storage, 'getItem'> | null = resolveDefaultStorage(),
): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(sidebarPinsStorageKey(hostId));
    if (!raw) return [];
    return sanitizePinnedIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function writePinnedThreadIds(
  hostId: string | null | undefined,
  ids: string[],
  storage: Pick<Storage, 'setItem'> | null = resolveDefaultStorage(),
): string[] {
  const clean = sanitizePinnedIds(ids);
  if (storage) {
    try {
      storage.setItem(sidebarPinsStorageKey(hostId), JSON.stringify(clean));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }
  return clean;
}

export function togglePinnedThreadId(currentIds: readonly string[], threadId: string): string[] {
  const target = threadId.trim();
  const base = sanitizePinnedIds(currentIds);
  if (!target) return base;
  if (base.includes(target)) {
    return base.filter((id) => id !== target);
  }
  return sanitizePinnedIds([target, ...base]);
}

export function readDismissedDefaultPinIds(
  hostId?: string | null,
  storage: Pick<Storage, 'getItem'> | null = resolveDefaultStorage(),
): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(sidebarDismissedPinsStorageKey(hostId));
    if (!raw) return [];
    return sanitizePinnedIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function writeDismissedDefaultPinIds(
  hostId: string | null | undefined,
  ids: string[],
  storage: Pick<Storage, 'setItem'> | null = resolveDefaultStorage(),
): string[] {
  const clean = sanitizePinnedIds(ids);
  if (storage) {
    try {
      storage.setItem(sidebarDismissedPinsStorageKey(hostId), JSON.stringify(clean));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }
  return clean;
}

/**
 * Prepends the host's dedicated platform secretary DM thread to the pinned list by default
 * unless the user explicitly unpinned/dismissed it, without duplicating existing entries.
 */
export function mergeDefaultSecretaryPin(
  pinnedIds: readonly string[],
  secretaryDmThreadId: string | null,
  dismissedIds?: readonly string[],
): string[] {
  const base = sanitizePinnedIds(pinnedIds);
  const secId = (secretaryDmThreadId || '').trim();
  if (!secId) return base;
  if (dismissedIds && dismissedIds.some((id) => id.trim() === secId)) {
    return base;
  }
  if (base.includes(secId)) {
    return base;
  }
  return sanitizePinnedIds([secId, ...base]);
}

/**
 * Lazily filters persisted pin IDs against currently visible scoped threads
 * without mutating or erasing pins belonging to other workspaces.
 */
export function filterScopedPinnedIds(
  pinnedIds: readonly string[],
  visibleThreadIds: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of pinnedIds) {
    if (!id || seen.has(id) || !visibleThreadIds.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
