import { afterEach, describe, expect, it } from 'vitest';
import {
  clearPendingFeedReveal,
  dispatchFeedRevealMessage,
  getPendingFeedRevealForThread,
  INITIAL_VISIBLE_MESSAGES,
  LOAD_MORE_STEP,
  resolveTopLoadAction,
  shouldTriggerTopAutoLoad,
  sliceVisibleMessagesWindow,
} from '@/features/chat/chatFeedWindowLogic';
import { buildChatFeedPlan } from '@/features/chat/chatMessageFeedLogic';
import type { ChatMessage } from '@/types/musedesk';

function makeMessages(count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `m_${idx}`,
    dbId: idx + 1,
    from: idx % 2 === 0 ? 'user' : 'h1:a1',
    text: `message ${idx}`,
    ts: 1000 + idx,
  }));
}

describe('chatFeedWindowLogic (pure Node)', () => {
  afterEach(() => {
    clearPendingFeedReveal();
  });
  it('mounts only the latest 10 visible messages on initial thread open while preserving true origIdx', () => {
    const msgs = makeMessages(50);
    const sliced = sliceVisibleMessagesWindow(msgs, INITIAL_VISIBLE_MESSAGES, {
      threadId: 'h1:g1',
      isHiddenCompletedApproval: () => false,
    });
    expect(sliced.entries).toHaveLength(10);
    expect(sliced.totalVisibleCount).toBe(50);
    expect(sliced.hiddenMemoryCount).toBe(40);
    expect(sliced.entries[0].origIdx).toBe(40);
    expect(sliced.entries[9].origIdx).toBe(49);

    const plan = buildChatFeedPlan(msgs, {
      threadId: 'h1:g1',
      isSimple: false,
      sessionDividerAnchor: null,
      isHiddenCompletedApproval: () => false,
      windowSize: INITIAL_VISIBLE_MESSAGES,
    });
    expect(plan.visibleCount).toBe(10);
    expect(plan.hiddenMemoryCount).toBe(40);
    const agentItems = plan.items.filter((i) => i.kind === 'agent');
    expect(agentItems[0]?.origIdx).toBe(41);
    expect(agentItems[agentItems.length - 1]?.origIdx).toBe(49);
  });

  it('preserves exact origIdx even when hidden completed approvals sit earlier in messages', () => {
    const msgs: ChatMessage[] = [
      ...makeMessages(12),
      { id: 'ap_hidden', from: 'h1:a1', text: 'hidden', approval: { reqId: 'r1', cmd: 'ls', done: true } },
      { id: 'ap_live', from: 'h1:a1', text: 'approve me', approval: { reqId: 'r2', cmd: 'rm', done: false } },
    ];
    const sliced = sliceVisibleMessagesWindow(msgs, INITIAL_VISIBLE_MESSAGES, {
      threadId: 'h1:g1',
      isHiddenCompletedApproval: (m) => m.id === 'ap_hidden',
    });
    expect(sliced.entries).toHaveLength(10);
    expect(sliced.entries[sliced.entries.length - 1]).toMatchObject({
      origIdx: 13,
      m: { id: 'ap_live' },
    });
  });

  it('auto-expands the visible window when sessionDividerAnchor or highlightedStepId sits before the 10-message tail', () => {
    const msgs = makeMessages(25);
    msgs[5] = {
      ...msgs[5],
      workflowMeta: { kind: 'deliverable', stepId: 'step_early', deliverableId: 'd1', runRound: 1, stepIndex: 0, stepTitle: 'S1' },
    };

    const byUnread = sliceVisibleMessagesWindow(msgs, INITIAL_VISIBLE_MESSAGES, {
      threadId: 'h1:g1',
      sessionDividerAnchor: { threadId: 'h1:g1', firstUnreadMsgId: 'm_10' },
      isHiddenCompletedApproval: () => false,
    });
    expect(byUnread.hiddenMemoryCount).toBe(10);
    expect(byUnread.entries).toHaveLength(15);

    const byStep = sliceVisibleMessagesWindow(msgs, INITIAL_VISIBLE_MESSAGES, {
      threadId: 'h1:g1',
      highlightedStepId: 'step_early',
      isHiddenCompletedApproval: () => false,
    });
    expect(byStep.hiddenMemoryCount).toBe(5);
    expect(byStep.entries).toHaveLength(20);
  });

  it('prioritizes expanding memory by 10 before fetching server pages, and guards against initial-mount top misfire', () => {
    expect(LOAD_MORE_STEP).toBe(10);
    expect(resolveTopLoadAction({ hiddenMemoryCount: 15, hasMoreBefore: true, loadingOlder: false })).toBe('expand_memory');
    expect(resolveTopLoadAction({ hiddenMemoryCount: 0, hasMoreBefore: true, loadingOlder: false })).toBe('fetch_server');
    expect(resolveTopLoadAction({ hiddenMemoryCount: 0, hasMoreBefore: true, loadingOlder: true })).toBe('idle');
    expect(resolveTopLoadAction({ hiddenMemoryCount: 0, hasMoreBefore: false, loadingOlder: false })).toBe('idle');

    // Disarmed on initial thread switch -> never fires at scrollTop === 0
    expect(
      shouldTriggerTopAutoLoad({ armed: false, scrollTop: 0, scrollHeight: 1600, clientHeight: 600, prevScrollTop: null }),
    ).toBe(false);
    // Non-scrollable short thread -> never fires
    expect(
      shouldTriggerTopAutoLoad({ armed: true, scrollTop: 0, scrollHeight: 580, clientHeight: 600, prevScrollTop: 10 }),
    ).toBe(false);
    // Scrolling downward near top -> never fires
    expect(
      shouldTriggerTopAutoLoad({ armed: true, scrollTop: 80, scrollHeight: 1600, clientHeight: 600, prevScrollTop: 40 }),
    ).toBe(false);
    // Armed and scrolling upward within threshold -> fires
    expect(
      shouldTriggerTopAutoLoad({ armed: true, scrollTop: 90, scrollHeight: 1600, clientHeight: 600, prevScrollTop: 220 }),
    ).toBe(true);
  });

  it('expands window via forceIncludeMessageId and forceIncludeDbId for search jump targets (P1-1)', () => {
    const msgs = makeMessages(50);
    const byMsgId = buildChatFeedPlan(msgs, {
      threadId: 'h1:g1',
      isSimple: false,
      sessionDividerAnchor: null,
      isHiddenCompletedApproval: () => false,
      windowSize: INITIAL_VISIBLE_MESSAGES,
      forceIncludeMessageId: 'm_12',
    });
    expect(byMsgId.hiddenMemoryCount).toBe(12);
    expect(byMsgId.visibleCount).toBe(38);

    const byDbId = buildChatFeedPlan(msgs, {
      threadId: 'h1:g1',
      isSimple: false,
      sessionDividerAnchor: null,
      isHiddenCompletedApproval: () => false,
      windowSize: INITIAL_VISIBLE_MESSAGES,
      forceIncludeDbId: 8, // m_7 has dbId 8
    });
    expect(byDbId.hiddenMemoryCount).toBe(7);
    expect(byDbId.visibleCount).toBe(43);

    dispatchFeedRevealMessage({ threadId: 'h1:g1', messageId: 'm_7', dbId: 8 });
    expect(getPendingFeedRevealForThread('h1:g1')).toEqual({ threadId: 'h1:g1', messageId: 'm_7', dbId: 8 });
    expect(getPendingFeedRevealForThread('h1:other')).toBeNull();
  });
});
