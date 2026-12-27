import { Check, CheckCheck, CheckCircle2 } from 'lucide-react';
import { formatBadgeCount, type SidebarFilterMode, type ThreadAttentionInfo } from '@musedesk/core';
import { useT } from '@/lib/i18n';

export interface ScopedNeedsMeStats {
  count: number;
  hasTier1: boolean;
  unreadCount: number;
  unreadThreadIds: string[];
}

export function AttentionPrefix({
  info,
  active,
}: {
  info: ThreadAttentionInfo | undefined;
  active: boolean;
}) {
  const { pick } = useT();
  if (!info || info.kind === 'none' || info.kind === 'unread') return null;
  if (info.kind === 'reply_needed') {
    return (
      <span
        data-testid="thread-attention-badge"
        data-attention-kind="reply_needed"
        className={`shrink-0 text-[11px] font-semibold ${
          active ? 'text-white/95' : 'text-[var(--accent)] dark:text-[#60a5fa]'
        }`}
      >
        [{pick('等你回复', 'Reply')}]
      </span>
    );
  }
  const label =
    info.kind === 'approval'
      ? pick('待确认', 'Approve')
      : info.kind === 'workflow_gate'
        ? pick('等你拍板', 'Sign-off')
        : pick('已暂停', 'Paused');
  const cls = active
    ? info.urgentRed
      ? 'bg-white/95 text-[#991b1b]'
      : 'bg-white/95 text-[#92400e]'
    : info.urgentRed
      ? 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]'
      : 'bg-[#fef3c7] text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]';
  return (
    <span
      data-testid="thread-attention-badge"
      data-attention-kind={info.kind}
      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] leading-tight font-semibold ${cls}`}
    >
      [{label}]
    </span>
  );
}

export function UnreadBadge({
  info,
  active,
}: {
  info: ThreadAttentionInfo | undefined;
  active: boolean;
}) {
  if (!info || info.unreadCount <= 0) return null;
  const toneClass = active
    ? info.tier === 1
      ? 'bg-white text-[#d92d20]'
      : info.tier === 2
        ? 'bg-white text-[var(--accent)] dark:text-[#0068d6]'
        : 'bg-white/25 text-white'
    : info.tier === 1
      ? 'bg-[#d92d20] text-white dark:bg-[#dc2626]'
      : info.tier === 2
        ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
        : 'bg-[#e5e7eb] text-[#374151] dark:bg-white/16 dark:text-[#e5e7eb]';
  const quickMarkSpacer = !active
    ? 'mr-7 transition-opacity md:mr-0 md:group-hover/row:opacity-0 md:group-focus-within/row:opacity-0'
    : '';
  return (
    <span
      data-testid="thread-unread-badge"
      data-attention-tier={String(info.tier)}
      className={`inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums ${toneClass} ${quickMarkSpacer}`}
    >
      {formatBadgeCount(info.unreadCount)}
    </span>
  );
}

export function QuickMarkReadButton({
  threadId,
  info,
  active,
  onMarkThreadRead,
}: {
  threadId: string;
  info: ThreadAttentionInfo | undefined;
  active: boolean;
  onMarkThreadRead: (threadId: string) => void;
}) {
  const { pick } = useT();
  if (active || !info || info.unreadCount <= 0) return null;
  return (
    <button
      type="button"
      data-testid="thread-mark-read-btn"
      data-thread-id-target={threadId}
      aria-label={pick('标为已读', 'Mark as read')}
      title={pick('标为已读', 'Mark as read')}
      onClick={(e) => {
        e.stopPropagation();
        onMarkThreadRead(threadId);
      }}
      className="absolute right-2.5 bottom-2 z-20 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition active:bg-[var(--accent)] active:text-white md:pointer-events-none md:bg-[var(--surface-solid)] md:opacity-0 md:ring-1 md:ring-[var(--sep)] md:shadow-xs md:hover:bg-[var(--accent)] md:hover:text-white md:hover:ring-transparent md:group-hover/row:pointer-events-auto md:group-hover/row:opacity-100 md:group-focus-within/row:pointer-events-auto md:group-focus-within/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:md:hover:bg-[#0068d6]"
    >
      <Check size={12} strokeWidth={2.6} aria-hidden="true" />
    </button>
  );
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
            if (cleared > 0) {
              onFlash(
                hadTier1
                  ? pick(
                      '已清除未读，待确认和拍板项已保留',
                      'Unread cleared; pending approvals and sign-offs kept',
                    )
                  : pick('已清除当前列表未读', 'Cleared unread in this list'),
              );
            }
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
