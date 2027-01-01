import { useEffect, useRef, useState } from 'react';
import { PauseCircle } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { RelayCheckpoint } from '@/types/musedesk';
import { GroupRelayCheckpointActions } from './GroupRelayCheckpointActions';
import {
  deriveRelayCheckpointView,
  type RelayCheckpointAction,
  SUBMIT_LOCK_TIMEOUT_MS,
} from './groupRelayCheckpointHelpers';

export { formatRelayPausedPillText, shouldHideTrailingRelayPausePill } from './groupRelayCheckpointHelpers';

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
  const [submittingAction, setSubmittingAction] = useState<RelayCheckpointAction | null>(null);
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

  const { bonus, executed, pendingNames, formattedNames, summaryItems } = deriveRelayCheckpointView(checkpoint, isZh);

  const triggerAction = (action: RelayCheckpointAction) => {
    if (submittingAction || hostOffline) return;
    setSubmittingAction(action);
    clearLockTimer();
    lockTimerRef.current = window.setTimeout(() => {
      lockTimerRef.current = null;
      setSubmittingAction(null);
    }, SUBMIT_LOCK_TIMEOUT_MS);
    const ok = action === 'execution' ? onSwitchToExecution?.() : onAction(action);
    if (ok === false) {
      clearLockTimer();
      setSubmittingAction(null);
    }
  };

  return (
    <div
      data-testid="group-relay-checkpoint-card"
      data-relay-paused-card="true"
      className="w-full max-w-[min(640px,96%)] space-y-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <PauseCircle size={15} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <div className="min-w-0 text-sm font-semibold leading-snug text-[var(--ink)] break-words">
            {pick(`群聊已完成 ${executed} 轮协作，已暂停等你确认`, `Paused after ${executed} group turns for your review`)}
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
          {pick('阶段检查点', 'Checkpoint')}
        </span>
      </div>

      <div data-testid="relay-checkpoint-next" className="text-xs leading-relaxed text-[var(--ink-2)] break-words">
        {pendingNames.length > 0 ? (
          <>
            <span>{pick('下一棒待发言：', 'Next in queue: ')}</span>
            <span className="font-medium text-[var(--ink)]">{formattedNames}</span>
          </>
        ) : (
          <span>{pick('还有待续接力任务，确认方向后即可继续', 'Queued handoffs are ready to resume once you confirm')}</span>
        )}
      </div>

      {summaryItems.length > 0 && (
        <div data-testid="relay-checkpoint-summary" className="space-y-1.5 rounded-xl bg-[var(--fill-2)] px-3 py-2.5">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick('本轮进展小结', 'Progress so far')}</div>
          {summaryItems.map((item, idx) => (
            <div key={`${item.agentId || idx}_${idx}`} data-testid="relay-checkpoint-summary-item" className="flex items-start gap-1.5 text-xs leading-relaxed text-[var(--ink-2)]">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink-3)]" aria-hidden="true" />
              <p className="min-w-0 flex-1 line-clamp-2 break-words">
                <span className="font-semibold text-[var(--ink)]">{item.agentName}{isZh ? '：' : ': '}</span>
                {item.excerpt}
              </p>
            </div>
          ))}
        </div>
      )}

      <GroupRelayCheckpointActions
        hostOffline={hostOffline}
        bonus={bonus}
        submittingAction={submittingAction}
        showSwitchToExecution={Boolean(onSwitchToExecution)}
        pick={pick}
        onTriggerAction={triggerAction}
      />
    </div>
  );
}
