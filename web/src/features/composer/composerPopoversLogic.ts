import type { Agent, ArchivedSession, WorkflowState } from '@/types/musedesk';

export function clampMentionIndex(
  index: number,
  candidateCount: number,
  showMentionAll: boolean,
): { mentionOffset: number; totalMentionCount: number; clampedIndex: number } {
  const mentionOffset = showMentionAll ? 1 : 0;
  const totalMentionCount = mentionOffset + Math.max(0, candidateCount);
  const clampedIndex = totalMentionCount > 0 ? Math.max(0, Math.min(index, totalMentionCount - 1)) : 0;
  return { mentionOffset, totalMentionCount, clampedIndex };
}

export function toggleCitedSession(
  prev: readonly ArchivedSession[],
  session: ArchivedSession,
  maxCount = 3,
): ArchivedSession[] {
  const exists = prev.some((x) => x.id === session.id);
  return exists ? prev.filter((x) => x.id !== session.id) : [...prev, session].slice(0, maxCount);
}

export function formatArchiveEngineLabel(sourceEngine: string): string {
  if (sourceEngine === 'claude') return 'Claude';
  if (sourceEngine === 'codex') return 'Codex';
  return 'Antigravity';
}

export function resolveWorkflowPromptBannerText(
  workflow: WorkflowState,
  mode: 'revise' | 'supplement',
  agentById: (id?: string) => Agent | undefined,
  pick: (zh: string, en: string) => string,
): string {
  const curIdx = workflow.currentStepIndex;
  const curStep = workflow.steps[curIdx];
  if (mode === 'revise') {
    const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
    return pick(
      `正在给 ${ownerName} 提修改意见，发送后重做「${curStep?.title || ''}」`,
      `Sending revision notes to ${ownerName} to redo "${curStep?.title || ''}"`,
    );
  }
  const targetIdx =
    curStep?.rejectTargetStepIndex !== undefined ? curStep.rejectTargetStepIndex : Math.max(0, curIdx - 1);
  const targetStep = workflow.steps[targetIdx];
  const reworkName = targetStep ? agentById(targetStep.agentId)?.name || pick('成员', 'Member') : '';
  return pick(
    `发送补充要求后，将由 ${reworkName} 重新修改（打回次数清零）`,
    `Your instructions will be sent to ${reworkName} to revise (review counter resets)`,
  );
}
