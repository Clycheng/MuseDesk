import type { WorkflowGateMode, WorkflowStepStatus } from '@/types/musedesk';

export type WorkflowHandoffConnector =
  | { kind: 'active_rail'; track: string; stroke: string; state: WorkflowStepStatus }
  | { kind: 'done_arrow' }
  | { kind: 'idle_arrow' };

export function isWorkflowStepClickable(status: WorkflowStepStatus): boolean {
  return status === 'done' || status === 'waiting_approval' || status === 'blocked';
}

export function isWorkflowStepFocused(status: WorkflowStepStatus): boolean {
  return status === 'running' || status === 'waiting_approval' || status === 'blocked';
}

export function getWorkflowStepClasses(
  status: WorkflowStepStatus,
  isDense: boolean,
): { densityCls: string; pillCls: string } {
  const isFocused = isWorkflowStepFocused(status);
  const densityCls =
    isDense && !isFocused
      ? 'max-w-[164px] px-2 text-[11px]'
      : 'max-w-[216px] sm:max-w-[230px] px-2.5 text-[11.5px]';

  let pillCls = 'bg-[var(--fill-2)] text-[var(--ink-2)] border border-transparent';
  if (status === 'running') {
    pillCls = 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/25 dark:text-[#60a5fa]';
  } else if (status === 'waiting_approval') {
    pillCls = 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]';
  } else if (status === 'blocked') {
    pillCls = 'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/35 dark:bg-[#3a1618] dark:text-[#fca5a5]';
  } else if (status === 'done') {
    pillCls =
      'bg-emerald-500/12 text-emerald-800 hover:bg-emerald-500/20 dark:bg-emerald-500/18 dark:text-emerald-300 dark:hover:bg-emerald-500/25';
  }
  return { densityCls, pillCls };
}

export function formatWorkflowStepTitle(
  idx: number,
  title: string,
  ownerName: string,
  ownerRole?: string,
): string {
  return `${idx + 1}. ${title} · ${ownerName}${ownerRole ? ` (${ownerRole})` : ''}`;
}

export function resolveWorkflowHandoffConnector(
  currentStatus: WorkflowStepStatus,
  nextStatus: WorkflowStepStatus,
): WorkflowHandoffConnector {
  const active =
    currentStatus === 'done' &&
    (nextStatus === 'running' || nextStatus === 'waiting_approval' || nextStatus === 'blocked');
  if (active) {
    const track =
      nextStatus === 'blocked'
        ? 'from-emerald-500/45 via-red-500/70 to-red-500'
        : nextStatus === 'waiting_approval'
          ? 'from-emerald-500/45 via-amber-500/70 to-amber-500'
          : 'from-emerald-500/45 via-[var(--accent)]/75 to-[var(--accent)]';
    const stroke =
      nextStatus === 'blocked' ? '#ef4444' : nextStatus === 'waiting_approval' ? '#f59e0b' : '#0a84ff';
    return { kind: 'active_rail', track, stroke, state: nextStatus };
  }
  if (currentStatus === 'done' && nextStatus === 'done') {
    return { kind: 'done_arrow' };
  }
  return { kind: 'idle_arrow' };
}

export function getNextWorkflowGateMode(current: WorkflowGateMode): WorkflowGateMode {
  return current === 'checkpoint' ? 'auto' : 'checkpoint';
}
