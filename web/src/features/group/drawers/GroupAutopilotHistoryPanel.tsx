import { History } from 'lucide-react';
import {
  formatAutopilotWaveOutcome,
  formatAutopilotWaveTime,
  MAX_AUTOPILOT_RECENT_WAVES,
} from '@/features/group/drawers/groupAutopilotHistoryHelpers';
import { useT } from '@/lib/i18n';
import type { ThreadAutopilotWaveRecord } from '@/types/musedesk';

export interface GroupAutopilotHistoryPanelProps {
  recentWaves?: ThreadAutopilotWaveRecord[];
}

const TONE_CLS = {
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  red: 'bg-red-500/12 text-red-600 dark:text-red-300',
} as const;

export function GroupAutopilotHistoryPanel({ recentWaves }: GroupAutopilotHistoryPanelProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const items = (recentWaves ?? []).slice(0, MAX_AUTOPILOT_RECENT_WAVES);

  return (
    <div data-testid="group-autopilot-history-panel" className="space-y-2 border-t border-[var(--border)] pt-2.5">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
          <History size={12} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span>{pick('近期演进历史', 'Recent Wave History')}</span>
        </div>
        {items.length > 0 && (
          <span className="font-mono text-[10.5px] text-[var(--ink-3)]">
            {pick(`近 ${items.length} 波`, `Last ${items.length}`)}
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <div data-testid="group-autopilot-history-empty" className="text-[11px] text-[var(--ink-3)]">
          {pick('暂无演进历史，完成首波后将自动记录。', 'No wave runs yet. History is recorded after the first wave.')}
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.map((rec, idx) => {
            const badge = formatAutopilotWaveOutcome(rec.outcome, isZh);
            const ts = formatAutopilotWaveTime(rec.finishedAtMs);
            return (
              <div
                key={`${rec.waveIndex}-${rec.finishedAtMs}-${idx}`}
                data-testid={`group-autopilot-history-item-${rec.waveIndex}-${idx}`}
                className="space-y-0.5 rounded-xl bg-[var(--surface-solid)] px-2.5 py-1.5 ring-1 ring-black/5 dark:ring-white/8"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[var(--ink)]">#{rec.waveIndex}</span>
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${TONE_CLS[badge.tone]}`}>
                      {badge.label}
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--ink-2)]">
                      {pick(`${rec.turns} 轮 · ${rec.signalCount} 信号`, `${rec.turns}t · ${rec.signalCount} sig`)}
                    </span>
                  </div>
                  {ts && <span className="font-mono text-[10px] text-[var(--ink-3)]">{ts}</span>}
                </div>
                {rec.reason && (
                  <div title={rec.reason} className="truncate text-[10.5px] text-[var(--ink-2)]">
                    {rec.reason}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
