import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  readPinnedThreadIds,
  SIDEBAR_PINS_EVENT,
  sidebarPinsStorageKey,
  togglePinnedThreadId,
  writePinnedThreadIds,
} from '@/features/sidebar/sidebarPins';

export interface SidebarPinsController {
  pinnedIds: string[];
  pinnedSet: ReadonlySet<string>;
  isPinned: (threadId: string) => boolean;
  togglePin: (threadId: string) => boolean;
}

export function useSidebarPins(hostId?: string | null): SidebarPinsController {
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => readPinnedThreadIds(hostId));

  useEffect(() => {
    setPinnedIds(readPinnedThreadIds(hostId));
  }, [hostId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const expectedKey = sidebarPinsStorageKey(hostId);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === expectedKey) {
        setPinnedIds(readPinnedThreadIds(hostId));
      }
    };
    const handleLocalSync = (e: Event) => {
      const detail = (e as CustomEvent<{ key?: string }>).detail;
      if (!detail?.key || detail.key === expectedKey) {
        setPinnedIds(readPinnedThreadIds(hostId));
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(SIDEBAR_PINS_EVENT, handleLocalSync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(SIDEBAR_PINS_EVENT, handleLocalSync);
    };
  }, [hostId]);

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const isPinned = useCallback((threadId: string) => pinnedSet.has(threadId), [pinnedSet]);

  const togglePin = useCallback(
    (threadId: string): boolean => {
      const latest = readPinnedThreadIds(hostId);
      const wasPinned = latest.includes(threadId);
      const next = writePinnedThreadIds(hostId, togglePinnedThreadId(latest, threadId));
      setPinnedIds(next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(SIDEBAR_PINS_EVENT, { detail: { key: sidebarPinsStorageKey(hostId) } }),
        );
      }
      return !wasPinned;
    },
    [hostId],
  );

  return { pinnedIds, pinnedSet, isPinned, togglePin };
}
