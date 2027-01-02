import { Sparkles } from 'lucide-react';
import type { AutopilotSummaryNotice } from '@/features/group/drawers/groupAutopilotHelpers';
import { useT } from '@/lib/i18n';

export interface AutopilotSummaryCardProps {
  summary: AutopilotSummaryNotice;
}

function formatNextWaveLabel(nextWaveText: string, isZh: boolean): string {
  if (isZh) return `下一波次：${nextWaveText}`;
  const zhNum = nextWaveText.match(/^第\s*(\d+)\s*波$/);
  return zhNum ? `Next: Wave #${zhNum[1]}` : `Next: ${nextWaveText}`;
}

export function AutopilotSummaryCard({ summary }: AutopilotSummaryCardProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';

  return (
    <div
      data-testid="autopilot-summary-card"
      className="mx-auto flex w-full max-w-[min(560px,94%)] items-start gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.08] px-3.5 py-2.5 text-left text-xs leading-relaxed text-emerald-950 dark:border-emerald-400/25 dark:bg-emerald-500/12 dark:text-emerald-100"
    >
      <Sparkles size={15} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-emerald-900 dark:text-emerald-200">
            {pick('每日波次总结', 'Daily Wave Summary')}
          </span>
          {summary.dayKey && (
            <span
              data-testid="autopilot-summary-date"
              className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-100"
            >
              {summary.dayKey}
            </span>
          )}
        </div>

        {(summary.wavesText || summary.nextWaveText) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {summary.wavesText && (
              <span
                data-testid="autopilot-summary-waves"
                className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-100"
              >
                {pick(`已完成波次：${summary.wavesText}`, `Completed: ${summary.wavesText} waves`)}
              </span>
            )}
            {summary.nextWaveText && (
              <span
                data-testid="autopilot-summary-next-wave"
                className="rounded-full bg-[var(--surface-solid)]/80 px-2 py-0.5 font-medium text-emerald-900 dark:bg-white/10 dark:text-emerald-100"
              >
                {formatNextWaveLabel(summary.nextWaveText, isZh)}
              </span>
            )}
          </div>
        )}

        <p data-testid="autopilot-summary-reason" className="break-words text-emerald-950/90 dark:text-emerald-100/90">
          {summary.reason}
        </p>
      </div>
    </div>
  );
}
