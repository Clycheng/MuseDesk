import { AlertTriangle, PauseCircle } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { RuntimeRecoveryCard } from '@/types/musedesk';

export function RuntimeRecoveryBanner({
  status,
  pausedReason,
  hasSideEffect,
  recoveryCard,
  hostOffline = false,
  onResume,
  onClearStall,
}: {
  status?: string;
  pausedReason?: string;
  hasSideEffect?: boolean;
  recoveryCard?: RuntimeRecoveryCard | null;
  hostOffline?: boolean;
  onResume: (action: 'continue' | 'skip' | 'stop') => void;
  onClearStall: () => void;
}) {
  const { pick } = useT();
  const effectiveStatus = recoveryCard?.status || status || '';
  const isWaitingApproval = Boolean(recoveryCard) || effectiveStatus === 'waiting_approval';
  const isStalled = !isWaitingApproval && effectiveStatus === 'stalled';

  if (!isWaitingApproval && !isStalled) {
    return null;
  }

  const reason = (recoveryCard?.pausedReason || pausedReason || '').trim();
  const sideEffect = Boolean(recoveryCard?.hasSideEffect ?? hasSideEffect);
  const actions = recoveryCard?.actions?.length ? recoveryCard.actions : ['continue', 'skip', 'stop'];

  return (
    <div
      data-testid="runtime-recovery-banner"
      className="w-full max-w-[min(640px,96%)] space-y-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          {sideEffect ? (
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          ) : (
            <PauseCircle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          )}
          <div className="min-w-0 text-sm font-semibold leading-snug text-[var(--ink)] break-words">
            {isWaitingApproval
              ? pick('节点重启前有未完成任务，需你确认是否继续', 'Interrupted task awaiting your confirmation to resume')
              : pick('协作任务已触发安全熔断并暂停', 'Autonomous run paused by safety guard')}
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
          {isWaitingApproval ? pick('断电恢复确认', 'Recovery') : pick('已挂起', 'Stalled')}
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

      <div className="flex flex-wrap items-center justify-end gap-2">
        {isWaitingApproval ? (
          <>
            {actions.includes('stop') && (
              <button
                type="button"
                data-testid="runtime-recovery-stop-btn"
                disabled={hostOffline}
                onClick={() => onResume('stop')}
                className="inline-flex min-h-[36px] items-center justify-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {pick('到此停止', 'Stop')}
              </button>
            )}
            {actions.includes('skip') && (
              <button
                type="button"
                data-testid="runtime-recovery-skip-btn"
                disabled={hostOffline}
                onClick={() => onResume('skip')}
                className="inline-flex min-h-[36px] items-center justify-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {pick('跳过当前步', 'Skip Step')}
              </button>
            )}
            {actions.includes('continue') && (
              <button
                type="button"
                data-testid="runtime-recovery-continue-btn"
                disabled={hostOffline}
                onClick={() => onResume('continue')}
                className="inline-flex min-h-[36px] items-center justify-center rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#0068d6]"
              >
                {pick('确认继续执行', 'Continue')}
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              data-testid="runtime-stall-stop-btn"
              disabled={hostOffline}
              onClick={() => onResume('stop')}
              className="inline-flex min-h-[36px] items-center justify-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {pick('到此停止', 'Stop')}
            </button>
            <button
              type="button"
              data-testid="runtime-stall-clear-btn"
              disabled={hostOffline}
              onClick={onClearStall}
              className="inline-flex min-h-[36px] items-center justify-center rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#0068d6]"
            >
              {pick('解除挂起并继续', 'Clear Stall & Resume')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
