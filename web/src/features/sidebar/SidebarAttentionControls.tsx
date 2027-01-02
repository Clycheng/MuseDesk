import { CheckCheck, CheckCircle2 } from 'lucide-react';
import { formatBadgeCount, type SidebarFilterMode } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import { resolveScopedMarkReadFlash } from './sidebarAttentionHelpers';

export { AttentionPrefix, QuickMarkReadButton, UnreadBadge } from './SidebarAttentionBadges';

export interface ScopedNeedsMeStats {
  count: number;
  hasTier1: boolean;
  unreadCount: number;
  unreadThreadIds: string[];
}

export function SidebarAttentionFilter({
  sidebarFilter,
  scopedNeedsMeStats,
  onChangeFilter,
  onMarkThreadsRead,
  onFlash,
}: {
  sidebarFilter: SidebarFilterMode;
  scopedNeedsMeStats: ScopedNeedsMeStats;
  onChangeFilter: (mode: SidebarFilterMode) => void;
  onMarkThreadsRead: (threadIds: string[]) => number;
  onFlash: (msg: string) => void;
}) {
  const { pick } = useT();
  return (
    <div data-testid="sidebar-attention-filter" className="mx-2 mb-1.5 flex items-center gap-1.5 pt-0.5">
      <button
        type="button"
        data-testid="sidebar-filter-all"
        aria-pressed={sidebarFilter === 'all'}
        onClick={() => onChangeFilter('all')}
        className={`inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-xs transition ${
          sidebarFilter === 'all'
            ? 'bg-[var(--fill-strong)] font-semibold text-[var(--ink)]'
            : 'font-medium text-[var(--ink-2)] hover:bg-[var(--fill-2)]'
        }`}
      >
        {pick('全部', 'All')}
      </button>
      <button
        type="button"
        data-testid="sidebar-filter-needs-me"
        aria-pressed={sidebarFilter === 'needs_me'}
        onClick={() => onChangeFilter('needs_me')}
        className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs transition ${
          sidebarFilter === 'needs_me'
            ? 'bg-[var(--fill-strong)] font-semibold text-[var(--ink)]'
            : 'font-medium text-[var(--ink-2)] hover:bg-[var(--fill-2)]'
        }`}
      >
        <span>{pick('待我处理', 'Needs me')}</span>
        {scopedNeedsMeStats.count > 0 && (
          <span
            className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white tabular-nums ${
              scopedNeedsMeStats.hasTier1
                ? 'bg-[#d92d20] dark:bg-[#dc2626]'
                : 'bg-[var(--accent)] dark:bg-[#0068d6]'
            }`}
          >
            {formatBadgeCount(scopedNeedsMeStats.count)}
          </span>
        )}
      </button>
      {scopedNeedsMeStats.unreadCount > 0 && (
        <button
          type="button"
          data-testid="sidebar-mark-scoped-read"
          title={pick(
            '清除当前列表未读，保留待确认和拍板项',
            'Clear unread in this list; keeps approvals and sign-offs',
          )}
          onClick={() => {
            const hadTier1 = scopedNeedsMeStats.hasTier1;
            const cleared = onMarkThreadsRead(scopedNeedsMeStats.unreadThreadIds);
            if (cleared > 0) onFlash(resolveScopedMarkReadFlash(hadTier1, pick));
          }}
          className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <CheckCheck size={12} className="shrink-0" aria-hidden="true" />
          <span>{pick('一键已读', 'Mark read')}</span>
        </button>
      )}
    </div>
  );
}

export function SidebarNeedsMeEmpty({
  unreadCount,
  onResetAll,
}: {
  unreadCount: number;
  onResetAll: () => void;
}) {
  const { pick } = useT();
  return (
    <div data-testid="sidebar-needs-me-empty" className="flex flex-col items-center px-4 py-8 text-center">
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#30d158]/15 text-[#15803d] dark:text-[#4ade80]">
        <CheckCircle2 size={18} />
      </span>
      <p className="mt-2.5 text-xs font-medium text-[var(--ink-2)]">
        {pick('当前没有待你处理的消息', "You're all caught up")}
      </p>
      {unreadCount > 0 && (
        <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-3)]">
          {pick(
            `另有 ${unreadCount} 条普通新消息，可在「全部」查看或一键已读`,
            `${unreadCount} routine updates waiting in All, or mark them read`,
          )}
        </p>
      )}
      <button
        type="button"
        data-testid="sidebar-filter-reset-all"
        onClick={onResetAll}
        className="mt-2.5 inline-flex h-7.5 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
      >
        {pick('查看全部会话', 'View all chats')}
      </button>
    </div>
  );
}
