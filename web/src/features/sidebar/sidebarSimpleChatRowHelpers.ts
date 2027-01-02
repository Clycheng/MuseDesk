import type { ThreadAttentionInfo } from '@musedesk/core';
import { resolveDmPreviewText, resolveGroupLastText } from '@/features/sidebar/sidebarPreview';
import type { Agent, Thread } from '@/types/musedesk';

export type SimpleChatRowPickFn = (zh: string, en: string) => string;

export function resolveSimpleGroupPreview(
  g: Thread,
  lastText: (t?: Thread) => string,
  agentById: (id: string) => Agent | undefined,
  pick: SimpleChatRowPickFn,
): string {
  if (g.workflow) {
    const wf = g.workflow;
    const stepIdx = wf.currentStepIndex;
    const curStep = wf.steps[stepIdx];
    const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
    if (wf.status === 'waiting_approval') return pick(`第 ${stepIdx + 1} 步已完成`, `Step ${stepIdx + 1} done`);
    if (wf.status === 'blocked') return pick('质检超限，需要拍板', 'Review limit reached');
    if (wf.status === 'running') {
      return pick(
        `第 ${stepIdx + 1}/${wf.steps.length} 步 · ${ownerName}处理中`,
        `Step ${stepIdx + 1}/${wf.steps.length} · ${ownerName} working`,
      );
    }
    return (
      resolveGroupLastText(g, lastText, agentById, pick, true) ||
      pick(`自动化项目群 · ${wf.steps.length} 步流程`, `Automated Group · ${wf.steps.length} steps`)
    );
  }
  if (g.typing.length > 0) {
    return pick(
      `${agentById(g.typing[0])?.name || '成员'} 正在输入…`,
      `${agentById(g.typing[0])?.name || 'Member'} is typing…`,
    );
  }
  return resolveGroupLastText(g, lastText, agentById, pick, true);
}

export function resolveSimpleGroupPreviewClass(active: boolean, workflowStatus?: string): string {
  if (active) return 'text-white/85';
  if (workflowStatus === 'waiting_approval') return 'font-medium text-amber-700 dark:text-amber-300';
  if (workflowStatus === 'blocked') return 'font-medium text-red-700 dark:text-red-300';
  if (workflowStatus === 'running') return 'font-medium text-[var(--accent)] dark:text-[#60a5fa]';
  return 'text-[var(--ink-2)]';
}

export function resolveSimpleDmSubtitle(
  agent: Agent,
  dm: Thread,
  info: ThreadAttentionInfo | undefined,
  dmPreviewText: (t?: Thread) => string,
  pick: SimpleChatRowPickFn,
): { kind: 'working' | 'text'; text: string } {
  const previewLine = resolveDmPreviewText(dm, dmPreviewText, pick);
  const subLine = previewLine || agent.profile?.summary || agent.role;
  if (info?.tier === 1) return { kind: 'text', text: subLine };
  if (agent.status === 'working' && dm.typing.length > 0) {
    return { kind: 'working', text: pick('正在处理…', 'Working…') };
  }
  return { kind: 'text', text: subLine };
}
