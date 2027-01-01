import { Loader2 } from 'lucide-react';
import type { RelayCheckpointAction } from './groupRelayCheckpointHelpers';

export interface GroupRelayCheckpointActionsProps {
  hostOffline: boolean;
  bonus: number;
  submittingAction: RelayCheckpointAction | null;
  showSwitchToExecution: boolean;
  pick: (zh: string, en: string) => string;
  onTriggerAction: (action: RelayCheckpointAction) => void;
}

export function GroupRelayCheckpointActions({
  hostOffline,
  bonus,
  submittingAction,
  showSwitchToExecution,
  pick,
  onTriggerAction,
}: GroupRelayCheckpointActionsProps) {
  const disabled = Boolean(submittingAction) || hostOffline;

  return (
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
          onClick={() => onTriggerAction('stop')}
          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px] sm:w-auto"
        >
          {submittingAction === 'stop' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
          <span>{submittingAction === 'stop' ? pick('结束中…', 'Stopping…') : pick('到此结束', 'Stop here')}</span>
        </button>
        {showSwitchToExecution && (
          <button
            type="button"
            data-testid="relay-checkpoint-execution-btn"
            data-submitting={submittingAction === 'execution' ? 'true' : undefined}
            aria-busy={submittingAction === 'execution' || undefined}
            disabled={disabled}
            onClick={() => onTriggerAction('execution')}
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
          onClick={() => onTriggerAction('continue')}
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
  );
}
