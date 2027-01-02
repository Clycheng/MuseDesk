import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, PauseCircle } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { RuntimeRecoveryCard, ThreadRunStatus } from '@/types/musedesk';
import { RuntimeRecoveryActions } from './RuntimeRecoveryActions';
import {
  resolveRuntimeRecoveryActions,
  resolveRuntimeRecoveryBannerMode,
  resolveRuntimeRecoveryCopy,
  type RuntimeRecoveryAction,
  SUBMIT_LOCK_TIMEOUT_MS,
} from './runtimeRecoveryBannerHelpers';

export {
  resolveRuntimeRecoveryBannerMode,
  type RuntimeRecoveryBannerMode,
} from './runtimeRecoveryBannerHelpers';

export function RuntimeRecoveryBanner({
  threadId,
  status,
  pausedReason,
  hasSideEffect,
  recoveryCard,
  hasDedicatedWorkflowCard = false,
  hasDedicatedCheckpointCard = false,
  hostOffline = false,
  onResume,
  onClearStall,
}: {
  threadId: string;
  status?: ThreadRunStatus;
  pausedReason?: string;
  hasSideEffect?: boolean;
  recoveryCard?: RuntimeRecoveryCard | null;
  hasDedicatedWorkflowCard?: boolean;
  hasDedicatedCheckpointCard?: boolean;
  hostOffline?: boolean;
  onResume: (action: 'continue' | 'skip' | 'stop') => boolean | void;
  onClearStall: () => boolean | void;
}) {
  const { pick } = useT();
  const [submittingAction, setSubmittingAction] = useState<RuntimeRecoveryAction | null>(null);
  const lockTimerRef = useRef<number | null>(null);

  const mode = resolveRuntimeRecoveryBannerMode({
    status,
    hasSideEffect,
    recoveryCard,
    hasDedicatedWorkflowCard,
    hasDedicatedCheckpointCard,
  });

  const reason = (recoveryCard?.pausedReason || pausedReason || '').trim();
  const sideEffect = Boolean(recoveryCard?.hasSideEffect ?? hasSideEffect);
  const effectiveStatus = recoveryCard?.status || status || '';

  const clearLockTimer = () => {
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearLockTimer();
    setSubmittingAction(null);
  }, [threadId, effectiveStatus, reason]);

  useEffect(() => () => clearLockTimer(), []);

  if (mode === 'none') {
    return null;
  }

  const actions = resolveRuntimeRecoveryActions(mode, recoveryCard);
  const { headingText, badgeText } = resolveRuntimeRecoveryCopy(mode, pick);

  const triggerAction = (action: RuntimeRecoveryAction) => {
    if (submittingAction || hostOffline) return;
    setSubmittingAction(action);
    clearLockTimer();
    lockTimerRef.current = window.setTimeout(() => {
      lockTimerRef.current = null;
      setSubmittingAction(null);
    }, SUBMIT_LOCK_TIMEOUT_MS);

    const res = action === 'clear_stall' ? onClearStall() : onResume(action);
    if (res === false) {
      clearLockTimer();
      setSubmittingAction(null);
    }
  };

  const disabled = Boolean(submittingAction) || hostOffline;

  return (
    <div
      data-testid="runtime-recovery-banner"
      data-banner-mode={mode}
      className="w-full max-w-[min(640px,96%)] space-y-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          {sideEffect ? (
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          ) : (
            <PauseCircle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          )}
          <div className="min-w-0 text-sm font-semibold leading-snug text-[var(--ink)] break-words">{headingText}</div>
        </div>
        <span className="shrink-0 rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
          {badgeText}
        </span>
      </div>

      {reason && <p className="text-xs leading-relaxed text-[var(--ink-2)] break-words">{reason}</p>}

      {sideEffect && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          {pick(
            '检测到中断前可能已发生文件写入或外部命令调用，系统不会盲目自动重跑，请确认状态后再选择继续、跳过或停止。',
            'Potential file writes or external side effects were detected before interruption. Verify workspace state before continuing, skipping, or stopping.',
          )}
        </p>
      )}

      <RuntimeRecoveryActions
        mode={mode}
        actions={actions}
        disabled={disabled}
        submittingAction={submittingAction}
        pick={pick}
        onTriggerAction={triggerAction}
      />
    </div>
  );
}
