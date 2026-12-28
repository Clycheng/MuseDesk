import { useT } from '@/lib/i18n';
import type { ThreadRunStatus } from '@/types/musedesk';

export interface ThreadRunStatusBadgeMeta {
  status: Exclude<ThreadRunStatus, 'idle'>;
  labelZh: string;
  labelEn: string;
  dotClass?: string;
  pillClass: string;
}

const STATUS_META_MAP: Record<Exclude<ThreadRunStatus, 'idle'>, ThreadRunStatusBadgeMeta> = {
  running: {
    status: 'running',
    labelZh: '运行中',
    labelEn: 'Running',
    dotClass: 'bg-sky-500 motion-safe:animate-pulse dark:bg-sky-400',
    pillClass: 'bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/20 dark:bg-sky-500/20 dark:text-sky-300',
  },
  awaiting_approval: {
    status: 'awaiting_approval',
    labelZh: '等你拍板',
    labelEn: 'Needs Review',
    pillClass: 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/25 dark:bg-[#2e2412] dark:text-[#fcd34d]',
  },
  stalled: {
    status: 'stalled',
    labelZh: '已卡住',
    labelEn: 'Stalled',
    pillClass: 'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/25 dark:bg-[#3a1618] dark:text-[#fca5a5]',
  },
  user_stopped: {
    status: 'user_stopped',
    labelZh: '已手停',
    labelEn: 'Stopped',
    pillClass: 'bg-[var(--fill)] text-[var(--ink-2)] ring-1 ring-[var(--sep)]',
  },
  completed: {
    status: 'completed',
    labelZh: '已交付',
    labelEn: 'Delivered',
    pillClass: 'bg-emerald-500/12 text-emerald-800 ring-1 ring-emerald-500/20 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
};

export function resolveThreadRunStatusMeta(status?: ThreadRunStatus): ThreadRunStatusBadgeMeta | null {
  if (!status || status === 'idle') return null;
  return STATUS_META_MAP[status] ?? null;
}

export function ThreadRunStatusBadge({ status }: { status?: ThreadRunStatus }) {
  const { pick } = useT();
  const meta = resolveThreadRunStatusMeta(status);
  if (!meta) return null;

  return (
    <span
      data-testid="header-run-status-badge"
      data-run-status={meta.status}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] leading-tight font-semibold ${meta.pillClass}`}
    >
      {meta.dotClass && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`} aria-hidden="true" />}
      <span>{pick(meta.labelZh, meta.labelEn)}</span>
    </span>
  );
}
