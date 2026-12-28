import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  readDismissedDefaultPinIds,
  readPinnedThreadIds,
  SIDEBAR_PINS_EVENT,
  sidebarDismissedPinsStorageKey,
  sidebarPinsStorageKey,
  togglePinnedThreadId,
  writeDismissedDefaultPinIds,
  writePinnedThreadIds,
} from '@/features/sidebar/sidebarPins';

export interface SidebarPinsController {
  pinnedIds: string[];
  pinnedSet: ReadonlySet<string>;
  dismissedDefaultPinIds: string[];
  isPinned: (threadId: string) => boolean;
  togglePin: (threadId: string, currentlyPinned?: boolean) => boolean;
}

export function useSidebarPins(hostId?: string | null): SidebarPinsController {
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => readPinnedThreadIds(hostId));
  const [dismissedDefaultPinIds, setDismissedDefaultPinIds] = useState<string[]>(() =>
    readDismissedDefaultPinIds(hostId),
  );

  useEffect(() => {
    setPinnedIds(readPinnedThreadIds(hostId));
    setDismissedDefaultPinIds(readDismissedDefaultPinIds(hostId));
  }, [hostId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const expectedKey = sidebarPinsStorageKey(hostId);
    const expectedDismissedKey = sidebarDismissedPinsStorageKey(hostId);
    const reload = () => {
      setPinnedIds(readPinnedThreadIds(hostId));
      setDismissedDefaultPinIds(readDismissedDefaultPinIds(hostId));
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === expectedKey || e.key === expectedDismissedKey) {
        reload();
      }
    };
    const handleLocalSync = (e: Event) => {
      const detail = (e as CustomEvent<{ key?: string }>).detail;
      if (!detail?.key || detail.key === expectedKey || detail.key === expectedDismissedKey) {
        reload();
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
    (threadId: string, currentlyPinned?: boolean): boolean => {
      const target = threadId.trim();
      const latest = readPinnedThreadIds(hostId);
      const latestDismissed = readDismissedDefaultPinIds(hostId);
      const explicitlyPinned = latest.includes(target);
      const effectivePinned = currentlyPinned ?? explicitlyPinned;

      let nextPinned: string[];
      let nextDismissed: string[];
      let nowPinned: boolean;
      if (effectivePinned) {
        nextPinned = writePinnedThreadIds(
          hostId,
          latest.filter((id) => id !== target),
        );
        nextDismissed = !explicitlyPinned
          ? writeDismissedDefaultPinIds(hostId, [target, ...latestDismissed])
          : latestDismissed;
        nowPinned = false;
      } else {
        nextPinned = writePinnedThreadIds(hostId, togglePinnedThreadId(latest, target));
        nextDismissed = writeDismissedDefaultPinIds(
          hostId,
          latestDismissed.filter((id) => id !== target),
        );
        nowPinned = true;
      }
      setPinnedIds(nextPinned);
      setDismissedDefaultPinIds(nextDismissed);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(SIDEBAR_PINS_EVENT, { detail: { key: sidebarPinsStorageKey(hostId) } }),
        );
      }
      return nowPinned;
    },
    [hostId],
  );

  return { pinnedIds, pinnedSet, dismissedDefaultPinIds, isPinned, togglePin };
}
