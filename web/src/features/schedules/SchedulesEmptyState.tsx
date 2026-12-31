import { Clock } from 'lucide-react';
import { SCHEDULE_TEMPLATES } from '@/features/schedules/scheduleHelpers';
import type { ScheduleTemplate } from '@/features/schedules/schedulesModalHelpers';

export interface SchedulesEmptyStateProps {
  currentWsName: string;
  disabled: boolean;
  onSelectTemplate: (tpl: ScheduleTemplate) => void;
  pick: (zh: string, en: string) => string;
}

export function SchedulesEmptyState({
  currentWsName,
  disabled,
  onSelectTemplate,
  pick,
}: SchedulesEmptyStateProps) {
  return (
    <div className="space-y-4 py-6 text-center">
      <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-3xl bg-indigo-500/12 text-indigo-500">
        <Clock size={26} />
      </div>
      <div>
        <div className="text-sm font-bold">
          {pick(`「${currentWsName}」还没有定时任务`, `No scheduled tasks in ${currentWsName}`)}
        </div>
        <p className="mx-auto mt-1 max-w-[420px] text-xs leading-relaxed text-[var(--ink-2)]">
          {pick(
            '让当前空间的 AI 团队按时巡检、汇总日报或自动复盘，结果可直推微信与飞书。',
            'Schedule recurring checks or reports for this workspace and push results to WeChat or Feishu.',
          )}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
        {SCHEDULE_TEMPLATES.map((tpl) => (
          <button
            key={tpl.enName}
            type="button"
            disabled={disabled}
            onClick={() => onSelectTemplate(tpl)}
            className="group rounded-2xl bg-[var(--fill-2)] p-3.5 ring-1 ring-black/5 transition hover:bg-[var(--fill)] hover:ring-[var(--accent)]/40 disabled:opacity-40 dark:ring-white/8"
          >
            <div className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--accent)]">
              {pick(tpl.zhName, tpl.enName)}
            </div>
            <div className="mt-1 font-mono text-[11px] text-[var(--accent)]">{tpl.cronExpr}</div>
            <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--ink-2)]">
              {pick(tpl.zhPrompt, tpl.enPrompt)}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}
