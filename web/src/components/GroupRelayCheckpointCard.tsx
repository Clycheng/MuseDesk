import { useEffect, useRef, useState } from 'react';
import { Loader2, PauseCircle } from 'lucide-react';
import { isRelayPausedMessage } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import type { ChatMessage, RelayCheckpoint } from '@/types/musedesk';

const SUBMIT_LOCK_TIMEOUT_MS = 6000;

/**
 * Hides the trailing legacy relay_limit_reached system pill when the structured
 * GroupRelayCheckpointCard is actively displayed for the current paused wave.
 */
export function shouldHideTrailingRelayPausePill(
  msg: ChatMessage,
  isLastRelayPause: boolean,
  checkpoint?: RelayCheckpoint | null,
): boolean {
  return Boolean(checkpoint?.status === 'paused' && isLastRelayPause && isRelayPausedMessage(msg));
}

/**
 * Normalizes legacy or historical relay_limit_reached system notice text across locales
 * so English mode never leaks Chinese backend notice strings.
 */
export function formatRelayPausedPillText(rawText: string, locale: string): string {
  const isZh = locale === 'zh-CN';
  const trimmed = String(rawText || '').trim();
  if (!isZh) {
    return 'Group auto-relay paused at the checkpoint limit.';
  }
  if (!trimmed) {
    return '群聊协作已达本段上限并暂停，等待确认';
  }
  return '群聊协作已达本段上限并暂停，等待确认';
}

export function GroupRelayCheckpointCard({
  threadId,
  checkpoint,
  hostOffline = false,
  onAction,
  onSwitchToExecution,
}: {
  threadId: string;
  checkpoint: RelayCheckpoint;
  hostOffline?: boolean;
  onAction: (action: 'continue' | 'stop') => boolean | void;
  onSwitchToExecution?: () => boolean | void;
}) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [submittingAction, setSubmittingAction] = useState<'continue' | 'stop' | 'execution' | null>(null);
  const lockTimerRef = useRef<number | null>(null);

  const clearLockTimer = () => {
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearLockTimer();
    setSubmittingAction(null);
  }, [threadId, checkpoint.pausedAt, checkpoint.executedTurns]);

  useEffect(() => () => clearLockTimer(), []);

  const bonus = checkpoint.nextContinueBonus > 0 ? checkpoint.nextContinueBonus : 10;
  const executed = Math.max(0, checkpoint.executedTurns || 0);
  const pendingNames = Array.isArray(checkpoint.pendingAgentNames)
    ? checkpoint.pendingAgentNames.map((n) => String(n || '').trim()).filter(Boolean)
    : [];
  const summaryItems = Array.isArray(checkpoint.summaryItems) ? checkpoint.summaryItems.slice(0, 5) : [];

  const visibleNames = pendingNames.slice(0, 4);
  const extraCount = pendingNames.length > 4 ? pendingNames.length - 4 : 0;
  const formattedNames = isZh
    ? visibleNames.join('、') + (extraCount > 0 ? ` 等 ${pendingNames.length} 位` : '')
    : visibleNames.join(', ') + (extraCount > 0 ? ` +${extraCount} more` : '');

  const triggerAction = (action: 'continue' | 'stop' | 'execution') => {
    if (submittingAction || hostOffline) return;
    setSubmittingAction(action);
    clearLockTimer();
    lockTimerRef.current = window.setTimeout(() => {
      lockTimerRef.current = null;
      setSubmittingAction(null);
    }, SUBMIT_LOCK_TIMEOUT_MS);
    if (action === 'execution') {
      const ok = onSwitchToExecution?.();
      if (ok === false) {
        clearLockTimer();
        setSubmittingAction(null);
      }
      return;
    }
    const ok = onAction(action);
    if (ok === false) {
      clearLockTimer();
      setSubmittingAction(null);
    }
  };

  const disabled = Boolean(submittingAction) || hostOffline;

  return (
    <div
      data-testid="group-relay-checkpoint-card"
      data-relay-paused-card="true"
      className="w-full max-w-[min(640px,96%)] space-y-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <PauseCircle
            size={15}
            className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300"
            aria-hidden="true"
          />
          <div className="min-w-0 text-sm font-semibold leading-snug text-[var(--ink)] break-words">
            {pick(
              `群聊已完成 ${executed} 轮协作，已暂停等你确认`,
              `Paused after ${executed} group turns for your review`,
            )}
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
          {pick('阶段检查点', 'Checkpoint')}
        </span>
      </div>

      <div
        data-testid="relay-checkpoint-next"
        className="text-xs leading-relaxed text-[var(--ink-2)] break-words"
      >
        {pendingNames.length > 0 ? (
          <>
            <span>{pick('下一棒待发言：', 'Next in queue: ')}</span>
            <span className="font-medium text-[var(--ink)]">{formattedNames}</span>
          </>
        ) : (
          <span>
            {pick(
              '还有待续接力任务，确认方向后即可继续',
              'Queued handoffs are ready to resume once you confirm',
            )}
          </span>
        )}
      </div>

      {summaryItems.length > 0 && (
        <div
          data-testid="relay-checkpoint-summary"
          className="space-y-1.5 rounded-xl bg-[var(--fill-2)] px-3 py-2.5"
        >
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">
            {pick('本轮进展小结', 'Progress so far')}
          </div>
          {summaryItems.map((item, idx) => (
            <div
              key={`${item.agentId || idx}_${idx}`}
              data-testid="relay-checkpoint-summary-item"
              className="flex items-start gap-1.5 text-xs leading-relaxed text-[var(--ink-2)]"
            >
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink-3)]"
                aria-hidden="true"
              />
              <p className="min-w-0 flex-1 line-clamp-2 break-words">
                <span className="font-semibold text-[var(--ink)]">
                  {item.agentName}
                  {isZh ? '：' : ': '}
                </span>
                {item.excerpt}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p
          className={`min-w-0 text-xs leading-relaxed ${
            hostOffline ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--ink-2)]'
          }`}
        >
          {hostOffline
            ? pick('当前主机离线，恢复连接后可继续或结束。', 'Host is offline. Reconnect to continue or stop.')
            : pick(
                '方向没偏可继续推进；如需纠偏，也可以直接发消息补充要求。',
                'Continue if the direction looks right, or send a message directly to steer the group.',
              )}
        </p>
        <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            data-testid="relay-checkpoint-stop-btn"
            data-submitting={submittingAction === 'stop' ? 'true' : undefined}
            aria-busy={submittingAction === 'stop' || undefined}
            disabled={disabled}
            onClick={() => triggerAction('stop')}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px] sm:w-auto"
          >
            {submittingAction === 'stop' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            <span>
              {submittingAction === 'stop' ? pick('结束中…', 'Stopping…') : pick('到此结束', 'Stop here')}
            </span>
          </button>
          {onSwitchToExecution && (
            <button
              type="button"
              data-testid="relay-checkpoint-execution-btn"
              data-submitting={submittingAction === 'execution' ? 'true' : undefined}
              aria-busy={submittingAction === 'execution' || undefined}
              disabled={disabled}
              onClick={() => triggerAction('execution')}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px] sm:w-auto"
            >
              {submittingAction === 'execution' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
              <span>{pick('持续执行（不按轮暂停）', 'Run Continuously (No Limit)')}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="relay-checkpoint-continue-btn"
            data-submitting={submittingAction === 'continue' ? 'true' : undefined}
            aria-busy={submittingAction === 'continue' || undefined}
            disabled={disabled}
            onClick={() => triggerAction('continue')}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#0068d6] sm:min-h-[38px] sm:w-auto"
          >
            {submittingAction === 'continue' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            <span>
              {submittingAction === 'continue'
                ? pick('继续中…', 'Resuming…')
                : pick(`继续 ${bonus} 轮`, `Continue ${bonus} turns`)}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
