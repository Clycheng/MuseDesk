import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AttentionKind, HostAttentionSummary, ThreadAttentionInfo } from '@musedesk/core';
import type { Thread, WorkspaceInfo } from '@/types/musedesk';
import {
  ATTENTION_ANCHOR_SELECTORS, ATTENTION_HIGHLIGHT_CLASSES, ATTENTION_HIGHLIGHT_MS,
  buildWorkflowStepSelector, isAnchorNearBottom, isNearBottom, JUMP_BOTTOM_SYNC_DELAY_MS,
  resolveSessionDividerAnchor, resolveTargetWorkspaceSwitch, type SessionDividerAnchor,
  shouldShowScrollBottomButton, shouldSuppressSmoothScrollEvent, SMOOTH_SCROLL_SUPPRESS_MS,
} from './chatFeedScrollHelpers';

export type { SessionDividerAnchor } from './chatFeedScrollHelpers';

export interface ChatFeedScrollAndJumpInput {
  activeThread: Thread | null; activeThreadId: string | null;
  activeThreadAttention: ThreadAttentionInfo | undefined;
  attentionSummaryRef: MutableRefObject<HostAttentionSummary>;
  threads: Thread[]; workspaces: WorkspaceInfo[]; selectedWorkspaceId: string;
  isSimple: boolean; simpleTab: 'chats' | 'team';
  pendingJump: { threadId: string; kind?: AttentionKind; nonce: number } | null;
  selectWorkspace: (wsId: string) => void; selectThread: (threadId: string | null) => void;
  markThreadRead: (threadId: string) => void; setViewerReadingState: (visible: boolean, atBottom: boolean) => void;
  clearPendingJump: () => void; setSimpleTab: (tab: 'chats' | 'team') => void;
  setTalentStudioOpen: (open: boolean) => void; setSbOpen: (open: boolean) => void;
  setHighlightedStepId: React.Dispatch<React.SetStateAction<string | null>>;
}

const isDocVisible = () => (typeof document === 'undefined' ? true : !document.hidden);

export function useChatFeedScrollAndJump({
  activeThread, activeThreadId, activeThreadAttention, attentionSummaryRef,
  threads, workspaces, selectedWorkspaceId, isSimple, simpleTab, pendingJump,
  selectWorkspace, selectThread, markThreadRead, setViewerReadingState, clearPendingJump,
  setSimpleTab, setTalentStudioOpen, setSbOpen, setHighlightedStepId,
}: ChatFeedScrollAndJumpInput) {
  const feedRef = useRef<HTMLDivElement>(null), feedInnerRef = useRef<HTMLDivElement>(null);
  const autoFollowRef = useRef(true), pendingScrollRef = useRef(false);
  const highlightCleanupRef = useRef<(() => void) | null>(null);
  const jumpBottomSyncTimerRef = useRef<number | null>(null), smoothScrollSuppressUntilRef = useRef<number>(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [sessionDividerAnchor, setSessionDividerAnchor] = useState<SessionDividerAnchor | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{ threadId: string; nonce: number } | null>(null);

  useEffect(() => () => {
    highlightCleanupRef.current?.(); highlightCleanupRef.current = null;
    if (jumpBottomSyncTimerRef.current !== null) { window.clearTimeout(jumpBottomSyncTimerRef.current); jumpBottomSyncTimerRef.current = null; }
  }, []);

  useEffect(() => {
    const syncVisibility = () => {
      const visible = isDocVisible();
      setViewerReadingState(visible, autoFollowRef.current);
      if (visible && autoFollowRef.current && activeThreadId) markThreadRead(activeThreadId);
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    return () => { document.removeEventListener('visibilitychange', syncVisibility); window.removeEventListener('focus', syncVisibility); };
  }, [activeThreadId, markThreadRead, setViewerReadingState]);

  useEffect(() => {
    if (!activeThread || !activeThreadAttention?.firstUnreadMessageId) return;
    setSessionDividerAnchor((prev) => resolveSessionDividerAnchor(prev, activeThread.id, activeThreadAttention, autoFollowRef.current, !isDocVisible()));
  }, [activeThread?.id, activeThreadAttention?.firstUnreadMessageId, activeThreadAttention?.firstUnreadMessageIndex]);

  const scrollToBottom = (smooth = false) => {
    const el = feedRef.current;
    if (!el) return;
    autoFollowRef.current = true;
    setViewerReadingState(isDocVisible(), true); setShowScrollBottom(false);
    smoothScrollSuppressUntilRef.current = smooth ? Date.now() + SMOOTH_SCROLL_SUPPRESS_MS : 0;
    if (activeThreadId) markThreadRead(activeThreadId);
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); else el.scrollTop = el.scrollHeight;
  };

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const nearBottom = isNearBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
    const visible = isDocVisible();
    if (nearBottom) smoothScrollSuppressUntilRef.current = 0;
    else if (shouldSuppressSmoothScrollEvent(nearBottom, Date.now(), smoothScrollSuppressUntilRef.current)) return;
    autoFollowRef.current = nearBottom;
    setViewerReadingState(visible, nearBottom);
    setShowScrollBottom(shouldShowScrollBottomButton(el.scrollHeight, el.scrollTop, el.clientHeight));
    if (nearBottom && visible && activeThreadId) markThreadRead(activeThreadId);
  };

  useEffect(() => {
    const hasThread = Boolean(activeThread);
    const info = activeThreadId ? attentionSummaryRef.current.byThreadId[activeThreadId] : undefined;
    setSessionDividerAnchor(activeThreadId && info?.firstUnreadMessageId ? { threadId: activeThreadId, firstUnreadIndex: info.firstUnreadMessageIndex, firstUnreadMsgId: info.firstUnreadMessageId } : null);
    const isTargetedJump = pendingScrollRef.current;
    autoFollowRef.current = hasThread && !isTargetedJump;
    setViewerReadingState(isDocVisible(), hasThread && !isTargetedJump); setShowScrollBottom(false);
    if (activeThreadId && !isTargetedJump && typeof document !== 'undefined' && !document.hidden) markThreadRead(activeThreadId);
    if (!isTargetedJump) requestAnimationFrame(() => { if (feedRef.current) feedRef.current.scrollTop = hasThread ? feedRef.current.scrollHeight : 0; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, Boolean(activeThread)]);

  useEffect(() => {
    if (!activeThread || !feedInnerRef.current || !feedRef.current) return;
    const feed = feedRef.current;
    const ro = new ResizeObserver(() => {
      if (autoFollowRef.current) { feed.scrollTop = feed.scrollHeight; return; }
      setShowScrollBottom(shouldShowScrollBottomButton(feed.scrollHeight, feed.scrollTop, feed.clientHeight));
    });
    ro.observe(feedInnerRef.current);
    return () => ro.disconnect();
  }, [activeThreadId, Boolean(activeThread)]);

  const jumpToAttentionTarget = (target: { threadId: string; kind?: AttentionKind }) => {
    const nextWs = resolveTargetWorkspaceSwitch(threads.find((th) => th.id === target.threadId), workspaces, selectedWorkspaceId);
    if (nextWs) selectWorkspace(nextWs);
    if (isSimple && simpleTab !== 'chats') setSimpleTab('chats');
    setTalentStudioOpen(false); setSbOpen(false); pendingScrollRef.current = true;
    selectThread(target.threadId);
    setPendingScrollTarget({ threadId: target.threadId, nonce: Date.now() + Math.random() });
  };

  useEffect(() => {
    if (!pendingJump) return;
    jumpToAttentionTarget(pendingJump); clearPendingJump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJump?.nonce]);

  useEffect(() => {
    if (!pendingScrollTarget || activeThreadId !== pendingScrollTarget.threadId) return;
    let cancelled = false, raf2: number | null = null;
    const targetTid = pendingScrollTarget.threadId;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const container = feedRef.current;
        pendingScrollRef.current = false;
        setPendingScrollTarget((cur) => (cur?.nonce === pendingScrollTarget.nonce ? null : cur));
        if (!container) return;
        let anchorEl: HTMLElement | null = null;
        for (const sel of ATTENTION_ANCHOR_SELECTORS) { const m = container.querySelectorAll<HTMLElement>(sel); if (m.length > 0) { anchorEl = m[m.length - 1]; break; } }
        if (!anchorEl) { scrollToBottom(true); return; }
        const anchorNearBottom = isAnchorNearBottom(container.scrollHeight, container.scrollTop, container.clientHeight, anchorEl.getBoundingClientRect().bottom - container.getBoundingClientRect().top);
        autoFollowRef.current = anchorNearBottom; setViewerReadingState(isDocVisible(), anchorNearBottom);
        if (anchorNearBottom) setShowScrollBottom(false);
        anchorEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (jumpBottomSyncTimerRef.current !== null) window.clearTimeout(jumpBottomSyncTimerRef.current);
        jumpBottomSyncTimerRef.current = window.setTimeout(() => {
          jumpBottomSyncTimerRef.current = null;
          const live = feedRef.current;
          if (live && isNearBottom(live.scrollHeight, live.scrollTop, live.clientHeight)) { autoFollowRef.current = true; setViewerReadingState(isDocVisible(), true); setShowScrollBottom(false); }
        }, JUMP_BOTTOM_SYNC_DELAY_MS);
        highlightCleanupRef.current?.(); highlightCleanupRef.current = null;
        const targetEl = anchorEl;
        targetEl.classList.add(...ATTENTION_HIGHLIGHT_CLASSES); targetEl.setAttribute('data-attention-highlighted', 'true');
        const cleanup = () => { window.clearTimeout(timer); targetEl.classList.remove(...ATTENTION_HIGHLIGHT_CLASSES); targetEl.removeAttribute('data-attention-highlighted'); if (highlightCleanupRef.current === cleanup) highlightCleanupRef.current = null; };
        const timer = window.setTimeout(cleanup, ATTENTION_HIGHLIGHT_MS);
        highlightCleanupRef.current = cleanup;
        if (typeof document !== 'undefined' && !document.hidden) markThreadRead(targetTid);
      });
    });
    return () => { cancelled = true; cancelAnimationFrame(raf1); if (raf2 !== null) cancelAnimationFrame(raf2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, pendingScrollTarget?.nonce]);

  const handleJumpToWorkflowStep = (stepId: string, status: string) => {
    const target = feedRef.current?.querySelector(buildWorkflowStepSelector(stepId, status));
    if (!(target instanceof HTMLElement)) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (status !== 'blocked') { setHighlightedStepId(stepId); window.setTimeout(() => setHighlightedStepId((cur) => (cur === stepId ? null : cur)), ATTENTION_HIGHLIGHT_MS); }
  };

  return { feedRef, feedInnerRef, autoFollowRef, smoothScrollSuppressUntilRef, showScrollBottom, setShowScrollBottom, sessionDividerAnchor, setSessionDividerAnchor, scrollToBottom, handleFeedScroll, jumpToAttentionTarget, handleJumpToWorkflowStep };
}

export type ChatFeedScrollAndJumpState = ReturnType<typeof useChatFeedScrollAndJump>;
