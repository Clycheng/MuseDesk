import { sliceVisibleMessagesWindow } from '@/features/chat/chatFeedWindowLogic';
import type { ChatMessage, WorkflowState } from '@/types/musedesk';

export interface DeliverableEntry {
  deliverable: WorkflowState['steps'][number]['deliverables'][number];
  step: WorkflowState['steps'][number];
  stepIndex: number;
}

export type SessionDividerAnchor = { threadId: string; firstUnreadMsgId: string } | null;

export type ChatFeedItem =
  | { kind: 'divider'; key: string }
  | { kind: 'workflow_fold'; key: string; messages: ChatMessage[] }
  | { kind: 'deliverable'; key: string; message: ChatMessage; entry: DeliverableEntry; isAwaitingApproval: boolean }
  | { kind: 'system' | 'relay' | 'user'; key: string; message: ChatMessage }
  | { kind: 'agent'; key: string; message: ChatMessage; origIdx: number; cont: boolean };

export interface ChatFeedPlan {
  visibleCount: number; hiddenMemoryCount: number; items: ChatFeedItem[]; renderedDeliverableIds: Set<string>; renderedApproval: boolean;
}

export interface ChatFeedPlanOptions {
  threadId: string; workflow?: WorkflowState; isSimple: boolean;
  sessionDividerAnchor: SessionDividerAnchor; isHiddenCompletedApproval: (m: ChatMessage) => boolean;
  windowSize?: number; highlightedStepId?: string | null;
  forceIncludeMessageId?: string | null; forceIncludeDbId?: number | null;
}

export function buildDeliverableIndex(workflow?: WorkflowState): Map<string, DeliverableEntry> {
  const index = new Map<string, DeliverableEntry>();
  workflow?.steps.forEach((step, stepIndex) => {
    step.deliverables.forEach((deliverable) => index.set(deliverable.id, { deliverable, step, stepIndex }));
  });
  return index;
}

export function isFoldableWorkflowMessage(msg: ChatMessage): boolean {
  return msg.workflowMeta?.kind === 'process' || msg.workflowMeta?.kind === 'review_reject';
}

export function matchesSessionDivider(anchor: SessionDividerAnchor, threadId: string, msgId: string): boolean {
  return Boolean(anchor && anchor.threadId === threadId && anchor.firstUnreadMsgId === msgId);
}

export function isDeliverableAwaitingApproval(workflow: WorkflowState | undefined, entry: DeliverableEntry): boolean {
  return Boolean(
    workflow?.status === 'waiting_approval' &&
      workflow.currentStepIndex === entry.stepIndex &&
      entry.step.deliverables[entry.step.deliverables.length - 1]?.id === entry.deliverable.id,
  );
}

export function buildChatFeedPlan(messages: ChatMessage[], options: ChatFeedPlanOptions): ChatFeedPlan {
  const {
    threadId, workflow, isSimple, sessionDividerAnchor, isHiddenCompletedApproval,
    windowSize, highlightedStepId, forceIncludeMessageId, forceIncludeDbId,
  } = options;
  const sliced =
    typeof windowSize === 'number'
      ? sliceVisibleMessagesWindow(messages, windowSize, {
          threadId,
          sessionDividerAnchor,
          highlightedStepId,
          forceIncludeMessageId,
          forceIncludeDbId,
          isHiddenCompletedApproval,
        })
      : {
          entries: messages.map((m, origIdx) => ({ m, origIdx })).filter(({ m }) => !isHiddenCompletedApproval(m)),
          totalVisibleCount: messages.filter((m) => !isHiddenCompletedApproval(m)).length,
          hiddenMemoryCount: 0,
        };
  const visible = sliced.entries;
  const deliverableById = buildDeliverableIndex(workflow);
  const renderedDeliverableIds = new Set<string>();
  const items: ChatFeedItem[] = [];
  let renderedApproval = false;
  let vIdx = 0;

  while (vIdx < visible.length) {
    const { m, origIdx } = visible[vIdx];
    if (workflow && isSimple && m.workflowMeta && isFoldableWorkflowMessage(m)) {
      const batch: ChatMessage[] = [];
      while (vIdx < visible.length && isFoldableWorkflowMessage(visible[vIdx].m)) batch.push(visible[vIdx++].m);
      if (batch.some((bm) => matchesSessionDivider(sessionDividerAnchor, threadId, bm.id))) {
        items.push({ kind: 'divider', key: `new_div_${batch[0].id}` });
      }
      items.push({ kind: 'workflow_fold', key: `wfold_${batch[0].id}`, messages: batch });
      continue;
    }
    if (matchesSessionDivider(sessionDividerAnchor, threadId, m.id)) items.push({ kind: 'divider', key: `new_div_${m.id}` });
    const delivId = m.workflowMeta?.kind === 'deliverable' ? m.workflowMeta.deliverableId : undefined;
    const entry = workflow && delivId ? deliverableById.get(delivId) : undefined;
    if (entry) {
      renderedDeliverableIds.add(entry.deliverable.id);
      const isAwaitingApproval = isDeliverableAwaitingApproval(workflow, entry);
      if (isAwaitingApproval) renderedApproval = true;
      items.push({ kind: 'deliverable', key: `wdeliv_${m.id}`, message: m, entry, isAwaitingApproval });
      vIdx++;
      continue;
    }
    const curIdx = vIdx++;
    if (m.from === 'system') items.push({ kind: 'system', key: m.id, message: m });
    else if (m.relayMeta) items.push({ kind: 'relay', key: m.id, message: m });
    else if (m.from === 'user') items.push({ kind: 'user', key: m.id, message: m });
    else {
      const prev = curIdx > 0 ? visible[curIdx - 1].m : undefined;
      items.push({ kind: 'agent', key: m.id, message: m, origIdx, cont: Boolean(prev && prev.from === m.from && !prev.relayMeta) });
    }
  }
  return {
    visibleCount: visible.length,
    hiddenMemoryCount: sliced.hiddenMemoryCount,
    items,
    renderedDeliverableIds,
    renderedApproval,
  };
}
