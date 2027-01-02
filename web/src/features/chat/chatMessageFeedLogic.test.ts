import { describe, expect, it } from 'vitest';
import {
  buildChatFeedPlan, buildDeliverableIndex, isDeliverableAwaitingApproval,
  isFoldableWorkflowMessage, matchesSessionDivider,
} from '@/features/chat/chatMessageFeedLogic';
import type { ChatMessage, MessageWorkflowMeta, WorkflowState } from '@/types/musedesk';

const makeWorkflow = (status: WorkflowState['status'] = 'waiting_approval'): WorkflowState => ({
  templateId: 'tpl', status, gateMode: 'checkpoint', currentStepIndex: 0, activeRound: 1, maxBounces: 2, updatedAt: 1,
  steps: [{
    stepId: 's1', title: 'Draft', agentId: 'a1', status: 'done', isReviewStep: false, bounceCount: 0,
    deliverables: [
      { id: 'd1', stepId: 's1', stepIndex: 0, agentId: 'a1', agentName: 'PM', title: 'v1', summary: 'old', content: 'c1', round: 1, ts: 1 },
      { id: 'd2', stepId: 's1', stepIndex: 0, agentId: 'a1', agentName: 'PM', title: 'v2', summary: 'new', content: 'c2', round: 1, ts: 2 },
    ],
  }],
});

const wfMeta = (kind: MessageWorkflowMeta['kind'], deliverableId?: string): MessageWorkflowMeta => ({
  runRound: 1, stepId: 's1', stepIndex: 0, stepTitle: 'Draft', kind, ...(deliverableId ? { deliverableId } : {}),
});

const msg = (id: string, from: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, from, text: id, ts: 1, ...extra,
});

describe('chatMessageFeedLogic', () => {
  it('indexes deliverables, detects foldable messages, matches divider, and checks approval target', () => {
    const wf = makeWorkflow('waiting_approval');
    const idx = buildDeliverableIndex(wf);
    expect(idx.size).toBe(2);
    expect(isDeliverableAwaitingApproval(wf, idx.get('d1')!)).toBe(false);
    expect(isDeliverableAwaitingApproval(wf, idx.get('d2')!)).toBe(true);
    expect(isDeliverableAwaitingApproval(makeWorkflow('running'), idx.get('d2')!)).toBe(false);

    expect(isFoldableWorkflowMessage(msg('m1', 'a1', { workflowMeta: wfMeta('process') }))).toBe(true);
    expect(isFoldableWorkflowMessage(msg('m2', 'a1', { workflowMeta: wfMeta('review_reject') }))).toBe(true);
    expect(isFoldableWorkflowMessage(msg('m3', 'a1', { workflowMeta: wfMeta('deliverable', 'd1') }))).toBe(false);
    expect(matchesSessionDivider({ threadId: 't1', firstUnreadMsgId: 'm2' }, 't1', 'm2')).toBe(true);
    expect(matchesSessionDivider({ threadId: 't1', firstUnreadMsgId: 'm2' }, 't2', 'm2')).toBe(false);
  });

  it('folds consecutive workflow process messages in simple mode and preserves unread divider anchor', () => {
    const wf = makeWorkflow('waiting_approval');
    const messages: ChatMessage[] = [
      msg('p1', 'a1', { workflowMeta: wfMeta('process') }),
      msg('p2', 'a1', { workflowMeta: wfMeta('review_reject') }),
      msg('deliv', 'a1', { workflowMeta: wfMeta('deliverable', 'd2') }),
    ];

    const simple = buildChatFeedPlan(messages, {
      threadId: 't1', workflow: wf, isSimple: true,
      sessionDividerAnchor: { threadId: 't1', firstUnreadMsgId: 'p2' },
      isHiddenCompletedApproval: () => false,
    });
    expect(simple.items.map((i) => i.kind)).toEqual(['divider', 'workflow_fold', 'deliverable']);
    expect(simple.renderedDeliverableIds.has('d2')).toBe(true);
    expect(simple.renderedApproval).toBe(true);

    const geek = buildChatFeedPlan(messages, {
      threadId: 't1', workflow: wf, isSimple: false,
      sessionDividerAnchor: { threadId: 't1', firstUnreadMsgId: 'p2' },
      isHiddenCompletedApproval: () => false,
    });
    expect(geek.items.map((i) => i.kind)).toEqual(['agent', 'divider', 'agent', 'deliverable']);
  });

  it('filters hidden approvals and computes agent cont flag with relayMeta interruption', () => {
    const messages: ChatMessage[] = [
      msg('sys', 'system'),
      msg('hidden', 'a1'),
      msg('u1', 'user'),
      msg('a1_1', 'a1'),
      msg('a1_2', 'a1'),
      msg('relay', 'a1', {
        relayMeta: { fromAgentId: 'a0', fromAgentName: 'Lead', fromThreadId: 't0', mode: 'handoff', hopCount: 1, correlationId: 'c1' },
      }),
      msg('a1_3', 'a1'),
    ];
    const plan = buildChatFeedPlan(messages, {
      threadId: 't1', isSimple: false, sessionDividerAnchor: null,
      isHiddenCompletedApproval: (m) => m.id === 'hidden',
    });
    expect(plan.visibleCount).toBe(6);
    expect(plan.items.map((i) => i.kind)).toEqual(['system', 'user', 'agent', 'agent', 'relay', 'agent']);
    const agents = plan.items.filter((i) => i.kind === 'agent');
    expect(agents.map((a) => ({ id: a.message.id, origIdx: a.origIdx, cont: a.cont }))).toEqual([
      { id: 'a1_1', origIdx: 3, cont: false },
      { id: 'a1_2', origIdx: 4, cont: true },
      { id: 'a1_3', origIdx: 6, cont: false },
    ]);
  });
});
