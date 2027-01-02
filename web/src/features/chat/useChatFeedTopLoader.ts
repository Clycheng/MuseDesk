import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import {
  FEED_REVEAL_MESSAGE_EVENT, type FeedRevealMessageDetail, getPendingFeedRevealForThread,
  INITIAL_VISIBLE_MESSAGES, LOAD_MORE_STEP, resolveTopLoadAction,
  shouldTriggerTopAutoLoad, TOP_AUTOLOAD_THRESHOLD_PX,
} from '@/features/chat/chatFeedWindowLogic';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' && typeof useLayoutEffect === 'function' ? useLayoutEffect : useEffect;
const TOP_LOAD_DEBOUNCE_MS = 180;
const ARM_DELAY_MS = 220;
const SERVER_LOCK_FALLBACK_MS = 8000;

export interface UseChatFeedTopLoaderParams {
  threadId: string;
  messageCount: number;
  oldestDbId: number;
  hasMoreBefore: boolean;
  loadingOlder: boolean;
  feedRef?: RefObject<HTMLDivElement | null>;
  autoFollowRef?: MutableRefObject<boolean>;
  fetchThreadMessages: (fullTid: string, opts?: { beforeId?: number; afterId?: number; limit?: number }) => boolean;
}

export function useChatFeedTopLoader({
  threadId, messageCount, oldestDbId, hasMoreBefore, loadingOlder, feedRef, autoFollowRef, fetchThreadMessages,
}: UseChatFeedTopLoaderParams) {
  const [windowState, setWindowState] = useState<{ threadId: string; limit: number }>({
    threadId, limit: INITIAL_VISIBLE_MESSAGES,
  });
  const [revealState, setRevealState] = useState<FeedRevealMessageDetail | null>(() => getPendingFeedRevealForThread(threadId));
  const visibleLimit = windowState.threadId === threadId ? windowState.limit : INITIAL_VISIBLE_MESSAGES;
  const activeReveal = revealState && revealState.threadId === threadId ? revealState : null;

  const armedRef = useRef(false);
  const prevScrollTopRef = useRef<number | null>(null);
  const lastTriggerAtRef = useRef(0);
  const inFlightServerRef = useRef(false);
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAnchorRef = useRef<{ threadId: string; prevScrollHeight: number; prevScrollTop: number } | null>(null);
  const hiddenMemoryCountRef = useRef(0);
  const latestRef = useRef({ threadId, hasMoreBefore, loadingOlder, oldestDbId });
  latestRef.current = { threadId, hasMoreBefore, loadingOlder, oldestDbId };

  const clearLockTimer = useCallback(() => {
    if (lockTimerRef.current !== null) { clearTimeout(lockTimerRef.current); lockTimerRef.current = null; }
  }, []);

  useEffect(() => {
    setWindowState({ threadId, limit: INITIAL_VISIBLE_MESSAGES });
    const pending = getPendingFeedRevealForThread(threadId);
    setRevealState(pending);
    if (pending && autoFollowRef) autoFollowRef.current = false;
    armedRef.current = false;
    prevScrollTopRef.current = null;
    inFlightServerRef.current = false;
    pendingAnchorRef.current = null;
    clearLockTimer();
    const timer = setTimeout(() => {
      armedRef.current = true;
      const el = feedRef?.current;
      if (el) prevScrollTopRef.current = el.scrollTop;
    }, ARM_DELAY_MS);
    return () => { clearTimeout(timer); clearLockTimer(); };
  }, [threadId, feedRef, autoFollowRef, clearLockTimer]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onReveal = (evt: Event) => {
      const detail = (evt as CustomEvent<FeedRevealMessageDetail>).detail;
      if (!detail || detail.threadId !== latestRef.current.threadId) return;
      if (autoFollowRef) autoFollowRef.current = false;
      setRevealState(detail);
    };
    window.addEventListener(FEED_REVEAL_MESSAGE_EVENT, onReveal);
    return () => window.removeEventListener(FEED_REVEAL_MESSAGE_EVENT, onReveal);
  }, [threadId, autoFollowRef]);

  useEffect(() => {
    if (!loadingOlder) { inFlightServerRef.current = false; clearLockTimer(); }
  }, [loadingOlder, clearLockTimer]);

  const triggerLoadOlder = useCallback((source: 'auto' | 'manual') => {
    const cur = latestRef.current;
    const action = resolveTopLoadAction({
      hiddenMemoryCount: hiddenMemoryCountRef.current,
      hasMoreBefore: cur.hasMoreBefore,
      loadingOlder: cur.loadingOlder || inFlightServerRef.current,
    });
    if (action === 'idle') return;
    const now = Date.now();
    if (source === 'auto' && now - lastTriggerAtRef.current < TOP_LOAD_DEBOUNCE_MS) return;
    lastTriggerAtRef.current = now;
    if (autoFollowRef) autoFollowRef.current = false;
    const el = feedRef?.current;
    if (el) pendingAnchorRef.current = { threadId: cur.threadId, prevScrollHeight: el.scrollHeight, prevScrollTop: el.scrollTop };
    setWindowState((prev) => ({
      threadId: cur.threadId,
      limit: (prev.threadId === cur.threadId ? prev.limit : INITIAL_VISIBLE_MESSAGES) + LOAD_MORE_STEP,
    }));
    if (action === 'expand_memory') return;
    const hasBeforeId = cur.oldestDbId > 0;
    if (hasBeforeId) {
      inFlightServerRef.current = true;
      clearLockTimer();
      lockTimerRef.current = setTimeout(() => { inFlightServerRef.current = false; lockTimerRef.current = null; }, SERVER_LOCK_FALLBACK_MS);
    }
    const sent = fetchThreadMessages(cur.threadId, hasBeforeId ? { beforeId: cur.oldestDbId, limit: LOAD_MORE_STEP } : { limit: LOAD_MORE_STEP });
    if (!sent && hasBeforeId) { inFlightServerRef.current = false; clearLockTimer(); }
  }, [feedRef, autoFollowRef, fetchThreadMessages, clearLockTimer]);

  useIsomorphicLayoutEffect(() => {
    const anchor = pendingAnchorRef.current;
    const el = feedRef?.current;
    if (!anchor || !el || anchor.threadId !== threadId || loadingOlder) return;
    const delta = el.scrollHeight - anchor.prevScrollHeight;
    if (delta > 0) { el.scrollTop = anchor.prevScrollTop + delta; prevScrollTopRef.current = el.scrollTop; }
    pendingAnchorRef.current = null;
  }, [threadId, visibleLimit, messageCount, loadingOlder, feedRef]);

  useEffect(() => {
    const el = feedRef?.current;
    if (!el) return;
    const onScroll = () => {
      const curTop = el.scrollTop;
      const prevTop = prevScrollTopRef.current;
      prevScrollTopRef.current = curTop;
      if (curTop > TOP_AUTOLOAD_THRESHOLD_PX) armedRef.current = true;
      if (shouldTriggerTopAutoLoad({ armed: armedRef.current, scrollTop: curTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, prevScrollTop: prevTop })) {
        triggerLoadOlder('auto');
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [feedRef, threadId, triggerLoadOlder]);

  return {
    visibleLimit,
    revealMessageId: activeReveal?.messageId ?? null,
    revealDbId: activeReveal?.dbId ?? null,
    syncHiddenMemoryCount: (count: number) => { hiddenMemoryCountRef.current = count; },
    handleManualLoadOlder: () => triggerLoadOlder('manual'),
  };
}
