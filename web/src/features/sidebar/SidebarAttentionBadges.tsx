import { Check } from 'lucide-react';
import { formatBadgeCount, type ThreadAttentionInfo } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import { resolveAttentionBadgeMeta, resolveUnreadBadgeToneClass } from './sidebarAttentionHelpers';

export function AttentionPrefix({
  info,
  active,
}: {
  info: ThreadAttentionInfo | undefined;
  active: boolean;
}) {
  const { pick } = useT();
  const meta = resolveAttentionBadgeMeta(info, active, pick);
  if (!meta) return null;
  if (meta.variant === 'reply') {
    return (
      <span
        data-testid="thread-attention-badge"
        data-attention-kind="reply_needed"
        className={`shrink-0 text-[11px] font-semibold ${meta.className}`}
      >
        [{meta.label}]
      </span>
    );
  }
  return (
    <span
      data-testid="thread-attention-badge"
      data-attention-kind={meta.kind}
      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] leading-tight font-semibold ${meta.className}`}
    >
      [{meta.label}]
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
  const toneClass = resolveUnreadBadgeToneClass(info.tier, active);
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
