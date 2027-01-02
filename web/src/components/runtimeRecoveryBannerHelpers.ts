import type { RuntimeRecoveryCard, ThreadRunStatus } from '@/types/musedesk';

export const SUBMIT_LOCK_TIMEOUT_MS = 6000;

export type RuntimeRecoveryBannerMode = 'none' | 'recovery' | 'awaiting_user' | 'stalled';
export type RuntimeRecoveryAction = 'continue' | 'skip' | 'stop' | 'clear_stall';
export type RecoveryPickFn = (zh: string, en: string) => string;

export function resolveRuntimeRecoveryBannerMode(params: {
  status?: ThreadRunStatus;
  hasSideEffect?: boolean;
  recoveryCard?: RuntimeRecoveryCard | null;
  hasDedicatedWorkflowCard?: boolean;
  hasDedicatedCheckpointCard?: boolean;
}): RuntimeRecoveryBannerMode {
  const {
    status,
    hasSideEffect = false,
    recoveryCard = null,
    hasDedicatedWorkflowCard = false,
    hasDedicatedCheckpointCard = false,
  } = params;

  const hasRecoverySignal = Boolean(recoveryCard) || Boolean(hasSideEffect);
  const hasDedicatedCard = Boolean(hasDedicatedWorkflowCard) || Boolean(hasDedicatedCheckpointCard);

  if (hasDedicatedCard && !hasRecoverySignal) {
    return 'none';
  }

  const effectiveStatus: ThreadRunStatus | undefined = recoveryCard?.status || status;

  if (Boolean(recoveryCard) || effectiveStatus === 'awaiting_approval') {
    return hasRecoverySignal ? 'recovery' : 'awaiting_user';
  }

  if (effectiveStatus === 'stalled') {
    return 'stalled';
  }

  return 'none';
}

export function resolveRuntimeRecoveryActions(
  mode: RuntimeRecoveryBannerMode,
  recoveryCard?: RuntimeRecoveryCard | null,
): string[] {
  if (recoveryCard?.actions?.length) {
    return recoveryCard.actions;
  }
  return mode === 'recovery' ? ['continue', 'skip', 'stop'] : ['continue', 'stop'];
}

export function resolveRuntimeRecoveryCopy(
  mode: Exclude<RuntimeRecoveryBannerMode, 'none'>,
  pick: RecoveryPickFn,
): { headingText: string; badgeText: string } {
  if (mode === 'recovery') {
    return {
      headingText: pick('节点重启前有未完成任务，需你确认是否继续', 'Interrupted task awaiting your confirmation to resume'),
      badgeText: pick('断电恢复确认', 'Recovery'),
    };
  }
  if (mode === 'awaiting_user') {
    return {
      headingText: pick('协作已暂停，等待你的确认或补充指示', 'Collaboration paused awaiting your confirmation'),
      badgeText: pick('等你拍板', 'Needs Review'),
    };
  }
  return {
    headingText: pick('协作任务已触发安全熔断并暂停', 'Autonomous run paused by safety guard'),
    badgeText: pick('已挂起', 'Stalled'),
  };
}
