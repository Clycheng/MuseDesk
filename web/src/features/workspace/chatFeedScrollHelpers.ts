import { resolveThreadWorkspaceId, type ThreadAttentionInfo } from '@musedesk/core';
import type { Thread, WorkspaceInfo } from '@/types/musedesk';

export interface SessionDividerAnchor {
  threadId: string;
  firstUnreadIndex: number;
  firstUnreadMsgId: string;
}

export const NEAR_BOTTOM_THRESHOLD_PX = 84;
export const SCROLL_BOTTOM_MIN_OVERFLOW_PX = 120;
export const SMOOTH_SCROLL_SUPPRESS_MS = 500;
export const ATTENTION_HIGHLIGHT_MS = 1600;
export const JUMP_BOTTOM_SYNC_DELAY_MS = 280;

export const ATTENTION_ANCHOR_SELECTORS = [
  '[data-pending-approval-card="true"]',
  '[data-testid="workflow-approval-card"]',
  '[data-testid="workflow-blocked-card"]',
  '[data-relay-paused-card="true"]',
  '[data-testid="new-messages-divider"]',
] as const;

export const ATTENTION_HIGHLIGHT_CLASSES = [
  'ring-2',
  'ring-[var(--accent)]/70',
  'ring-offset-2',
  'ring-offset-[var(--bg)]',
  'rounded-2xl',
  'transition-shadow',
] as const;

export function isNearBottom(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_THRESHOLD_PX;
}

export function shouldShowScrollBottomButton(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return !isNearBottom(scrollHeight, scrollTop, clientHeight) && scrollHeight > clientHeight + SCROLL_BOTTOM_MIN_OVERFLOW_PX;
}

export function shouldSuppressSmoothScrollEvent(nearBottom: boolean, nowMs: number, suppressUntilMs: number): boolean {
  return !nearBottom && nowMs < suppressUntilMs;
}

export function isAnchorNearBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
  anchorBottomOffsetTop: number,
): boolean {
  const contentBelowAnchor = scrollHeight - (scrollTop + anchorBottomOffsetTop);
  return scrollHeight <= clientHeight + NEAR_BOTTOM_THRESHOLD_PX || contentBelowAnchor <= SCROLL_BOTTOM_MIN_OVERFLOW_PX;
}

export function resolveSessionDividerAnchor(
  prev: SessionDividerAnchor | null,
  threadId: string | null,
  attention: Pick<ThreadAttentionInfo, 'firstUnreadMessageId' | 'firstUnreadMessageIndex'> | undefined,
  autoFollow: boolean,
  isHidden: boolean,
): SessionDividerAnchor | null {
  if (!threadId || !attention?.firstUnreadMessageId) return prev;
  if (autoFollow && !isHidden) return prev;
  if (prev && prev.threadId === threadId) return prev;
  return {
    threadId,
    firstUnreadIndex: attention.firstUnreadMessageIndex,
    firstUnreadMsgId: attention.firstUnreadMessageId,
  };
}

export function resolveTargetWorkspaceSwitch(
  targetThread: Thread | undefined,
  workspaces: WorkspaceInfo[],
  selectedWorkspaceId: string,
): string | null {
  if (!targetThread || selectedWorkspaceId === 'all') return null;
  const targetWsId = resolveThreadWorkspaceId(targetThread, workspaces);
  return selectedWorkspaceId !== targetWsId ? targetWsId || 'all' : null;
}

export function buildWorkflowStepSelector(
  stepId: string,
  status: string,
  escapeFn?: (value: string) => string,
): string {
  if (status === 'blocked') return '[data-testid="workflow-blocked-card"]';
  const esc =
    escapeFn ??
    (typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape
      : (v: string) => v.replace(/["\\]/g, '\\$&'));
  return `[data-workflow-deliverable-step="${esc(stepId)}"]`;
}
