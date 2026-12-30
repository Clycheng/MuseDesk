import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Thread, WorkspaceInfo } from '@/types/musedesk';
import { resolveThreadWorkspaceId, type AttentionKind, type HostAttentionSummary, type ThreadAttentionInfo } from '@musedesk/core';

export interface SessionDividerAnchor { threadId: string; firstUnreadIndex: number; firstUnreadMsgId: string; }

export interface ChatFeedScrollAndJumpInput {
  activeThread: Thread | null;
  activeThreadId: string | null;
  activeThreadAttention: ThreadAttentionInfo | undefined;
  attentionSummaryRef: MutableRefObject<HostAttentionSummary>;
  threads: Thread[];
  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  isSimple: boolean;
  simpleTab: 'chats' | 'team';
  pendingJump: { threadId: string; kind?: AttentionKind; nonce: number } | null;
  selectWorkspace: (wsId: string) => void;
  selectThread: (threadId: string | null) => void;
  markThreadRead: (threadId: string) => void;
  setViewerReadingState: (visible: boolean, atBottom: boolean) => void;
  clearPendingJump: () => void;
  setSimpleTab: (tab: 'chats' | 'team') => void;
  setTalentStudioOpen: (open: boolean) => void;
  setSbOpen: (open: boolean) => void;
  setHighlightedStepId: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useChatFeedScrollAndJump({
  activeThread, activeThreadId, activeThreadAttention, attentionSummaryRef,
  threads, workspaces, selectedWorkspaceId, isSimple, simpleTab, pendingJump,
  selectWorkspace, selectThread, markThreadRead, setViewerReadingState, clearPendingJump,
  setSimpleTab, setTalentStudioOpen, setSbOpen, setHighlightedStepId,
}: ChatFeedScrollAndJumpInput) {
  const feedRef = useRef<HTMLDivElement>(null);
  const feedInnerRef = useRef<HTMLDivElement>(null);
  const autoFollowRef = useRef(true);
  const pendingScrollRef = useRef(false);
  const highlightCleanupRef = useRef<(() => void) | null>(null);
  const jumpBottomSyncTimerRef = useRef<number | null>(null);
  const smoothScrollSuppressUntilRef = useRef<number>(0);

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [sessionDividerAnchor, setSessionDividerAnchor] = useState<SessionDividerAnchor | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{ threadId: string; nonce: number } | null>(null);

  useEffect(() => {
    return () => {
      highlightCleanupRef.current?.();
      highlightCleanupRef.current = null;
      if (jumpBottomSyncTimerRef.current !== null) {
        window.clearTimeout(jumpBottomSyncTimerRef.current);
        jumpBottomSyncTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const syncVisibility = () => {
      const visible = typeof document === 'undefined' ? true : !document.hidden;
      setViewerReadingState(visible, autoFollowRef.current);
      if (visible && autoFollowRef.current && activeThreadId) markThreadRead(activeThreadId);
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    return () => { document.removeEventListener('visibilitychange', syncVisibility); window.removeEventListener('focus', syncVisibility); };
  }, [activeThreadId, markThreadRead, setViewerReadingState]);

  // Lock the "New messages" divider only when user scrolled up or tab is hidden and a new unread message arrives
  useEffect(() => {
    if (!activeThread || !activeThreadAttention?.firstUnreadMessageId) return;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (autoFollowRef.current && !isHidden) return;
    setSessionDividerAnchor((prev) =>
      prev && prev.threadId === activeThread.id
        ? prev
        : { threadId: activeThread.id, firstUnreadIndex: activeThreadAttention.firstUnreadMessageIndex, firstUnreadMsgId: activeThreadAttention.firstUnreadMessageId! },
    );
  }, [activeThread?.id, activeThreadAttention?.firstUnreadMessageId, activeThreadAttention?.firstUnreadMessageIndex]);

  const scrollToBottom = (smooth = false) => {
    const el = feedRef.current;
    if (!el) return;
    autoFollowRef.current = true;
    setViewerReadingState(typeof document === 'undefined' ? true : !document.hidden, true);
    setShowScrollBottom(false);
    smoothScrollSuppressUntilRef.current = smooth ? Date.now() + 500 : 0;
    if (activeThreadId) markThreadRead(activeThreadId);
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
  };

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 84;
    const visible = typeof document === 'undefined' ? true : !document.hidden;
    if (nearBottom) {
      smoothScrollSuppressUntilRef.current = 0;
    } else if (Date.now() < smoothScrollSuppressUntilRef.current) {
      return;
    }
    autoFollowRef.current = nearBottom;
    setViewerReadingState(visible, nearBottom);
    setShowScrollBottom(!nearBottom && el.scrollHeight > el.clientHeight + 120);
    if (nearBottom && visible && activeThreadId) markThreadRead(activeThreadId);
  };

  // Switch thread -> capture unread divider anchor, mark read if visible, and snap to bottom unless a targeted jump is pending
  useEffect(() => {
    const hasThread = Boolean(activeThread);
    const info = activeThreadId ? attentionSummaryRef.current.byThreadId[activeThreadId] : undefined;
    setSessionDividerAnchor(
      activeThreadId && info?.firstUnreadMessageId
        ? { threadId: activeThreadId, firstUnreadIndex: info.firstUnreadMessageIndex, firstUnreadMsgId: info.firstUnreadMessageId }
        : null,
    );

    const isTargetedJump = pendingScrollRef.current;
    autoFollowRef.current = hasThread && !isTargetedJump;
    setViewerReadingState(typeof document === 'undefined' ? true : !document.hidden, hasThread && !isTargetedJump);
    setShowScrollBottom(false);
    if (activeThreadId && !isTargetedJump && typeof document !== 'undefined' && !document.hidden) markThreadRead(activeThreadId);
    if (!isTargetedJump) {
      requestAnimationFrame(() => { if (feedRef.current) feedRef.current.scrollTop = hasThread ? feedRef.current.scrollHeight : 0; });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, Boolean(activeThread)]);

  // ChatGPT-style ResizeObserver: continuously follow streaming tokens, work logs, thoughts & loaded images
  useEffect(() => {
    if (!activeThread) return;
    const inner = feedInnerRef.current;
    const feed = feedRef.current;
    if (!inner || !feed) return;
    const ro = new ResizeObserver(() => {
      if (autoFollowRef.current) { feed.scrollTop = feed.scrollHeight; return; }
      const dist = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
      setShowScrollBottom(dist >= 84 && feed.scrollHeight > feed.clientHeight + 120);
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [activeThreadId, Boolean(activeThread)]);

  const jumpToAttentionTarget = (target: { threadId: string; kind?: AttentionKind }) => {
    const targetThread = threads.find((th) => th.id === target.threadId);
    if (targetThread) {
      const targetWsId = resolveThreadWorkspaceId(targetThread, workspaces);
      if (selectedWorkspaceId !== 'all' && selectedWorkspaceId !== targetWsId) {
        selectWorkspace(targetWsId || 'all');
      }
    }
    if (isSimple && simpleTab !== 'chats') setSimpleTab('chats');
    setTalentStudioOpen(false);
    setSbOpen(false);
    pendingScrollRef.current = true;
    selectThread(target.threadId);
    setPendingScrollTarget({ threadId: target.threadId, nonce: Date.now() + Math.random() });
  };

  useEffect(() => {
    if (!pendingJump) return;
    jumpToAttentionTarget(pendingJump);
    clearPendingJump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJump?.nonce]);

  useEffect(() => {
    if (!pendingScrollTarget || activeThreadId !== pendingScrollTarget.threadId) return;
    let cancelled = false;
    let raf2: number | null = null;
    const targetTid = pendingScrollTarget.threadId;

    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const container = feedRef.current;
        pendingScrollRef.current = false;
        setPendingScrollTarget((cur) => (cur?.nonce === pendingScrollTarget.nonce ? null : cur));
        if (!container) return;

        const selectors = [
          '[data-pending-approval-card="true"]', '[data-testid="workflow-approval-card"]',
          '[data-testid="workflow-blocked-card"]', '[data-relay-paused-card="true"]', '[data-testid="new-messages-divider"]',
        ];
        let anchorEl: HTMLElement | null = null;
        for (const sel of selectors) {
          const matches = container.querySelectorAll<HTMLElement>(sel);
          if (matches.length > 0) { anchorEl = matches[matches.length - 1]; break; }
        }
        if (anchorEl) {
          const containerRect = container.getBoundingClientRect();
          const anchorRect = anchorEl.getBoundingClientRect();
          const contentBelowAnchor = container.scrollHeight - (container.scrollTop + (anchorRect.bottom - containerRect.top));
          const anchorNearBottom = container.scrollHeight <= container.clientHeight + 84 || contentBelowAnchor <= 120;
          const visible = typeof document === 'undefined' ? true : !document.hidden;
          autoFollowRef.current = anchorNearBottom;
          setViewerReadingState(visible, anchorNearBottom);
          if (anchorNearBottom) setShowScrollBottom(false);
          anchorEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (jumpBottomSyncTimerRef.current !== null) window.clearTimeout(jumpBottomSyncTimerRef.current);
          jumpBottomSyncTimerRef.current = window.setTimeout(() => {
            jumpBottomSyncTimerRef.current = null;
            const live = feedRef.current;
            if (!live) return;
            if (live.scrollHeight - live.scrollTop - live.clientHeight < 84) {
              autoFollowRef.current = true;
              setViewerReadingState(typeof document === 'undefined' ? true : !document.hidden, true);
              setShowScrollBottom(false);
            }
          }, 280);
          highlightCleanupRef.current?.();
          highlightCleanupRef.current = null;
          const highlightClasses = ['ring-2', 'ring-[var(--accent)]/70', 'ring-offset-2', 'ring-offset-[var(--bg)]', 'rounded-2xl', 'transition-shadow'];
          const targetEl = anchorEl;
          targetEl.classList.add(...highlightClasses);
          targetEl.setAttribute('data-attention-highlighted', 'true');
          const cleanup = () => {
            window.clearTimeout(timer);
            targetEl.classList.remove(...highlightClasses);
            targetEl.removeAttribute('data-attention-highlighted');
            if (highlightCleanupRef.current === cleanup) highlightCleanupRef.current = null;
          };
          const timer = window.setTimeout(cleanup, 1600);
          highlightCleanupRef.current = cleanup;
          if (typeof document !== 'undefined' && !document.hidden) markThreadRead(targetTid);
        } else {
          scrollToBottom(true);
        }
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, pendingScrollTarget?.nonce]);

  const handleJumpToWorkflowStep = (stepId: string, status: string) => {
    const container = feedRef.current;
    if (!container) return;
    if (status === 'blocked') {
      const el = container.querySelector('[data-testid="workflow-blocked-card"]');
      if (el instanceof HTMLElement) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const target = container.querySelector(`[data-workflow-deliverable-step="${CSS.escape(stepId)}"]`);
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedStepId(stepId);
      window.setTimeout(() => setHighlightedStepId((cur) => (cur === stepId ? null : cur)), 1600);
    }
  };

  return {
    feedRef, feedInnerRef, autoFollowRef, smoothScrollSuppressUntilRef,
    showScrollBottom, setShowScrollBottom, sessionDividerAnchor, setSessionDividerAnchor,
    scrollToBottom, handleFeedScroll, jumpToAttentionTarget, handleJumpToWorkflowStep,
  };
}

export type ChatFeedScrollAndJumpState = ReturnType<typeof useChatFeedScrollAndJump>;
