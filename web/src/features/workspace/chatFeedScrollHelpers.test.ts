import { describe, expect, it } from 'vitest';
import type { Thread, WorkspaceInfo } from '@/types/musedesk';
import {
  ATTENTION_ANCHOR_SELECTORS,
  ATTENTION_HIGHLIGHT_CLASSES,
  ATTENTION_HIGHLIGHT_MS,
  buildWorkflowStepSelector,
  isAnchorNearBottom,
  isNearBottom,
  JUMP_BOTTOM_SYNC_DELAY_MS,
  NEAR_BOTTOM_THRESHOLD_PX,
  resolveSessionDividerAnchor,
  resolveTargetWorkspaceSwitch,
  SCROLL_BOTTOM_MIN_OVERFLOW_PX,
  shouldShowScrollBottomButton,
  shouldSuppressSmoothScrollEvent,
  SMOOTH_SCROLL_SUPPRESS_MS,
} from './chatFeedScrollHelpers';

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_a', name: 'A', rootPath: '/code/a', allowedRoots: ['/code/a'], defaultEngine: 'Claude', gitAuthorName: '', gitAuthorEmail: '', accentColor: '#007aff', sessionCount: 1, docCount: 0, lastActiveAt: 1 },
];

describe('chatFeedScrollHelpers', () => {
  it('exports exact threshold constants and 5-tier attention selector precedence', () => {
    expect([NEAR_BOTTOM_THRESHOLD_PX, SCROLL_BOTTOM_MIN_OVERFLOW_PX, SMOOTH_SCROLL_SUPPRESS_MS, ATTENTION_HIGHLIGHT_MS, JUMP_BOTTOM_SYNC_DELAY_MS]).toEqual([84, 120, 500, 1600, 280]);
    expect(ATTENTION_ANCHOR_SELECTORS).toEqual([
      '[data-pending-approval-card="true"]',
      '[data-testid="workflow-approval-card"]',
      '[data-testid="workflow-blocked-card"]',
      '[data-relay-paused-card="true"]',
      '[data-testid="new-messages-divider"]',
    ]);
    expect(ATTENTION_HIGHLIGHT_CLASSES).toContain('ring-2');
  });

  it('evaluates near-bottom, scroll-bottom button, smooth scroll suppression, and anchor proximity', () => {
    expect(isNearBottom(1000, 417, 500)).toBe(true);
    expect(isNearBottom(1000, 416, 500)).toBe(false);
    expect(shouldShowScrollBottomButton(620, 0, 500)).toBe(false);
    expect(shouldShowScrollBottomButton(621, 0, 500)).toBe(true);
    expect(shouldShowScrollBottomButton(1000, 450, 500)).toBe(false);

    expect(shouldSuppressSmoothScrollEvent(false, 1000, 1500)).toBe(true);
    expect(shouldSuppressSmoothScrollEvent(true, 1000, 1500)).toBe(false);
    expect(shouldSuppressSmoothScrollEvent(false, 1500, 1500)).toBe(false);

    expect(isAnchorNearBottom(584, 0, 500, 200)).toBe(true);
    expect(isAnchorNearBottom(1000, 400, 500, 480)).toBe(true);
    expect(isAnchorNearBottom(1000, 100, 500, 200)).toBe(false);
  });

  it('locks session divider anchor for same thread only when scrolled up or tab hidden', () => {
    const att1 = { firstUnreadMessageId: 'm5', firstUnreadMessageIndex: 5 };
    const att2 = { firstUnreadMessageId: 'm8', firstUnreadMessageIndex: 8 };
    expect(resolveSessionDividerAnchor(null, 't1', att1, true, false)).toBeNull();

    const lockedHidden = resolveSessionDividerAnchor(null, 't1', att1, true, true);
    expect(lockedHidden).toEqual({ threadId: 't1', firstUnreadIndex: 5, firstUnreadMsgId: 'm5' });
    expect(resolveSessionDividerAnchor(lockedHidden, 't1', att2, false, false)).toBe(lockedHidden);
    expect(resolveSessionDividerAnchor(lockedHidden, 't2', att2, false, false)).toEqual({
      threadId: 't2', firstUnreadIndex: 8, firstUnreadMsgId: 'm8',
    });
  });

  it('resolves cross-workspace target switches and escapes workflow step selectors', () => {
    const thread = { id: 'h1:t1', rawId: 't1', hostId: 'h1', type: 'dm', name: 'A', agentId: 'h1:a1', members: [], lead: '', workspace: '/code/a', workspaceId: 'ws_a', changes: 0, writer: null, typing: [], messages: [] } as Thread;
    expect(resolveTargetWorkspaceSwitch(thread, WORKSPACES, 'all')).toBeNull();
    expect(resolveTargetWorkspaceSwitch(thread, WORKSPACES, 'ws_a')).toBeNull();
    expect(resolveTargetWorkspaceSwitch(thread, WORKSPACES, 'ws_b')).toBe('ws_a');
    expect(resolveTargetWorkspaceSwitch(undefined, WORKSPACES, 'ws_b')).toBeNull();

    expect(buildWorkflowStepSelector('step-1', 'blocked')).toBe('[data-testid="workflow-blocked-card"]');
    expect(buildWorkflowStepSelector('step"1', 'done', (v) => v.replace(/"/g, '\\"'))).toBe('[data-workflow-deliverable-step="step\\"1"]');
  });
});
