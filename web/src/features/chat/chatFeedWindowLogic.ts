import type { ChatMessage } from '@/types/musedesk';
import type { SessionDividerAnchor } from '@/features/chat/chatMessageFeedLogic';

export const INITIAL_VISIBLE_MESSAGES = 10;
export const LOAD_MORE_STEP = 10;
export const TOP_AUTOLOAD_THRESHOLD_PX = 120;
export const FEED_REVEAL_MESSAGE_EVENT = 'musedesk:feed-reveal-message';
const PENDING_REVEAL_TTL_MS = 5000;

export interface FeedRevealMessageDetail {
  threadId: string;
  messageId?: string;
  dbId?: number;
}

let pendingReveal: (FeedRevealMessageDetail & { expiresAt: number }) | null = null;

export function dispatchFeedRevealMessage(detail: FeedRevealMessageDetail): void {
  if (!detail.threadId) return;
  pendingReveal = { ...detail, expiresAt: Date.now() + PENDING_REVEAL_TTL_MS };
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent<FeedRevealMessageDetail>(FEED_REVEAL_MESSAGE_EVENT, { detail }));
  }
}

export function getPendingFeedRevealForThread(threadId: string): FeedRevealMessageDetail | null {
  if (!pendingReveal || !threadId) return null;
  if (Date.now() > pendingReveal.expiresAt) {
    pendingReveal = null;
    return null;
  }
  if (pendingReveal.threadId !== threadId) return null;
  return { threadId: pendingReveal.threadId, messageId: pendingReveal.messageId, dbId: pendingReveal.dbId };
}

export function clearPendingFeedReveal(): void {
  pendingReveal = null;
}

export interface VisibleMessageEntry {
  m: ChatMessage;
  origIdx: number;
}

export interface SlicedMessagesWindow {
  entries: VisibleMessageEntry[];
  totalVisibleCount: number;
  hiddenMemoryCount: number;
}

export interface SliceWindowOptions {
  threadId: string;
  sessionDividerAnchor?: SessionDividerAnchor;
  highlightedStepId?: string | null;
  forceIncludeMessageId?: string | null;
  forceIncludeDbId?: number | null;
  isHiddenCompletedApproval: (m: ChatMessage) => boolean;
}

export function sliceVisibleMessagesWindow(
  messages: ChatMessage[],
  windowSize: number,
  options: SliceWindowOptions,
): SlicedMessagesWindow {
  const visible: VisibleMessageEntry[] = [];
  for (let origIdx = 0; origIdx < messages.length; origIdx += 1) {
    const m = messages[origIdx];
    if (!options.isHiddenCompletedApproval(m)) visible.push({ m, origIdx });
  }

  const effectiveLimit = Math.max(INITIAL_VISIBLE_MESSAGES, Math.floor(windowSize || INITIAL_VISIBLE_MESSAGES));
  let startIdx = Math.max(0, visible.length - effectiveLimit);

  const expandTo = (idx: number) => {
    if (idx >= 0 && idx < startIdx) startIdx = idx;
  };

  const anchor = options.sessionDividerAnchor;
  if (anchor && anchor.threadId === options.threadId && anchor.firstUnreadMsgId) {
    expandTo(visible.findIndex(({ m }) => m.id === anchor.firstUnreadMsgId));
  }
  if (options.forceIncludeMessageId) {
    expandTo(visible.findIndex(({ m }) => m.id === options.forceIncludeMessageId));
  }
  if (typeof options.forceIncludeDbId === 'number' && options.forceIncludeDbId > 0) {
    const targetDbId = Math.floor(options.forceIncludeDbId);
    expandTo(visible.findIndex(({ m }) => m.dbId === targetDbId));
  }
  if (options.highlightedStepId) {
    expandTo(visible.findIndex(({ m }) => m.workflowMeta?.stepId === options.highlightedStepId));
  }

  return {
    entries: startIdx > 0 ? visible.slice(startIdx) : visible,
    totalVisibleCount: visible.length,
    hiddenMemoryCount: startIdx,
  };
}

export type TopLoadAction = 'expand_memory' | 'fetch_server' | 'idle';

export function resolveTopLoadAction(params: {
  hiddenMemoryCount: number;
  hasMoreBefore: boolean;
  loadingOlder: boolean;
}): TopLoadAction {
  if (params.hiddenMemoryCount > 0) return 'expand_memory';
  if (params.hasMoreBefore && !params.loadingOlder) return 'fetch_server';
  return 'idle';
}

export function shouldTriggerTopAutoLoad(params: {
  armed: boolean;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  prevScrollTop: number | null;
  thresholdPx?: number;
}): boolean {
  const { armed, scrollTop, scrollHeight, clientHeight, prevScrollTop, thresholdPx = TOP_AUTOLOAD_THRESHOLD_PX } = params;
  if (!armed) return false;
  if (scrollHeight <= clientHeight + 24) return false;
  if (scrollTop > thresholdPx) return false;
  if (prevScrollTop !== null && scrollTop > prevScrollTop) return false;
  return true;
}
