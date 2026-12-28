import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, PauseCircle } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { RuntimeRecoveryCard, ThreadRunStatus } from '@/types/musedesk';

const SUBMIT_LOCK_TIMEOUT_MS = 6000;

export type RuntimeRecoveryBannerMode = 'none' | 'recovery' | 'awaiting_user' | 'stalled';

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
  const [submittingAction, setSubmittingAction] = useState<'continue' | 'skip' | 'stop' | 'clear_stall' | null>(null);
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

  const actions = recoveryCard?.actions?.length
    ? recoveryCard.actions
    : mode === 'recovery'
      ? ['continue', 'skip', 'stop']
      : ['continue', 'stop'];

  const triggerAction = (action: 'continue' | 'skip' | 'stop' | 'clear_stall') => {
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

  const headingText =
    mode === 'recovery'
      ? pick('节点重启前有未完成任务，需你确认是否继续', 'Interrupted task awaiting your confirmation to resume')
      : mode === 'awaiting_user'
        ? pick('协作已暂停，等待你的确认或补充指示', 'Collaboration paused awaiting your confirmation')
        : pick('协作任务已触发安全熔断并暂停', 'Autonomous run paused by safety guard');

  const badgeText =
    mode === 'recovery'
      ? pick('断电恢复确认', 'Recovery')
      : mode === 'awaiting_user'
        ? pick('等你拍板', 'Needs Review')
        : pick('已挂起', 'Stalled');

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

      <div className="flex flex-col-reverse gap-2 sm:flex-row-reverse sm:flex-wrap sm:items-center sm:justify-start">
        {mode !== 'stalled' ? (
          <>
            {actions.includes('continue') && (
              <button
                type="button"
                data-testid="runtime-recovery-continue-btn"
                disabled={disabled}
                onClick={() => triggerAction('continue')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto dark:bg-[#0068d6]"
              >
                {submittingAction === 'continue' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                <span>{pick('确认继续执行', 'Continue')}</span>
              </button>
            )}
            {actions.includes('skip') && (
              <button
                type="button"
                data-testid="runtime-recovery-skip-btn"
                disabled={disabled}
                onClick={() => triggerAction('skip')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto"
              >
                {submittingAction === 'skip' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                <span>{pick('跳过当前步', 'Skip Step')}</span>
              </button>
            )}
            {actions.includes('stop') && (
              <button
                type="button"
                data-testid="runtime-recovery-stop-btn"
                disabled={disabled}
                onClick={() => triggerAction('stop')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto"
              >
                {submittingAction === 'stop' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                <span>{pick('到此停止', 'Stop')}</span>
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              data-testid="runtime-stall-clear-btn"
              disabled={disabled}
              onClick={() => triggerAction('clear_stall')}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto dark:bg-[#0068d6]"
            >
              {submittingAction === 'clear_stall' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              <span>{pick('解除挂起并继续', 'Clear Stall & Resume')}</span>
            </button>
            <button
              type="button"
              data-testid="runtime-stall-stop-btn"
              disabled={disabled}
              onClick={() => triggerAction('stop')}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto"
            >
              {submittingAction === 'stop' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              <span>{pick('到此停止', 'Stop')}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
