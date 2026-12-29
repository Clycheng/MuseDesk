import { Bell, Loader2, Pencil, Play, Trash2, Zap } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { formatScheduleCountdown, formatScheduleTime, type ScheduleItem } from './scheduleHelpers';

export interface ScheduleCardProps {
  item: ScheduleItem;
  targetLabel: string;
  isPendingRun: boolean;
  nowMs?: number;
  onRunNow: (item: ScheduleItem) => void;
  onEdit: (item: ScheduleItem) => void;
  onToggle: (item: ScheduleItem) => void;
  onDelete: (item: ScheduleItem) => void;
}

export function ScheduleCard({
  item,
  targetLabel,
  isPendingRun,
  nowMs = Date.now(),
  onRunNow,
  onEdit,
  onToggle,
  onDelete,
}: ScheduleCardProps) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const running = item.lastStatus === 'running' || isPendingRun;
  const countdown = item.enabled && item.nextRunMs > 0 ? formatScheduleCountdown(item.nextRunMs, nowMs, isZh) : '';

  return (
    <div
      data-testid={`schedule-card-${item.id}`}
      className={`rounded-2xl border p-3.5 transition ${
        item.enabled ? 'border-[var(--sep)] bg-[var(--fill-2)]/65' : 'border-transparent bg-[var(--fill-2)]/35 opacity-65'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-[var(--ink)]">{item.name}</span>
            <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent)] ring-1 ring-black/5 dark:ring-white/8">
              {item.kind === 'once' ? `${pick('单次', 'Once')} ${formatScheduleTime(item.runAtMs)}` : item.cronExpr}
            </span>
            {item.lastStatus === 'running' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-sky-600 dark:text-sky-300">
                <Loader2 size={10} className="animate-spin" />
                {pick('执行中…', 'Running…')}
              </span>
            ) : item.lastStatus === 'ok' ? (
              <span className="rounded-full bg-emerald-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                {pick(`已运行 ${item.runCount} 次`, `${item.runCount} runs`)}
              </span>
            ) : item.lastStatus === 'error' ? (
              <span className="rounded-full bg-red-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-red-600 dark:text-red-300">
                {pick('上次异常', 'Last failed')}
              </span>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--ink-2)]">
            <span>{targetLabel}</span>
            {countdown && (
              <span data-testid={`schedule-countdown-${item.id}`}>
                {pick('下次触发：', 'Next: ')}
                <b className="font-mono text-[var(--ink)]">{countdown}</b>
              </span>
            )}
            {item.lastRunMs > 0 && (
              <span>
                {pick('上次运行：', 'Last run: ')}
                {formatScheduleTime(item.lastRunMs)}
              </span>
            )}
            {item.fallbackEngine && (
              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                <Zap size={10} /> {pick('断额切引擎', 'Fallback')}
              </span>
            )}
            {item.notifyChannels && (
              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                <Bell size={10} /> {pick('推手机', 'IM Push')}
              </span>
            )}
          </div>

          <p className="mt-1.5 line-clamp-2 text-xs text-[var(--ink-2)]">{item.prompt}</p>
          {item.lastSummary && (
            <div className="mt-1.5 rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-1.5 text-[11px] text-[var(--ink-2)]">
              <span className="font-semibold text-[var(--ink)]">{pick('上次结果：', 'Last output: ')}</span>
              {item.lastSummary}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid={`schedule-run-${item.id}`}
            disabled={running}
            onClick={() => onRunNow(item)}
            title={pick('立即试跑一次', 'Run now')}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 text-[11px] font-semibold text-[var(--accent)] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isPendingRun ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
            <span className="hidden sm:inline">{isPendingRun ? pick('提交中', 'Sending') : pick('试跑', 'Run')}</span>
          </button>
          <button
            type="button"
            data-testid={`schedule-edit-${item.id}`}
            onClick={() => onEdit(item)}
            title={pick('编辑', 'Edit')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            data-testid={`schedule-toggle-${item.id}`}
            onClick={() => onToggle(item)}
            title={item.enabled ? pick('暂停', 'Pause') : pick('启用', 'Enable')}
            className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition ${
              item.enabled ? 'bg-emerald-500' : 'bg-[var(--fill-strong)]'
            }`}
          >
            <span
              className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                item.enabled ? 'translate-x-[19px]' : 'translate-x-[3px]'
              }`}
            />
          </button>
          <button
            type="button"
            data-testid={`schedule-delete-${item.id}`}
            onClick={() => onDelete(item)}
            title={pick('删除', 'Delete')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-3)] hover:bg-red-500/12 hover:text-red-500"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}
