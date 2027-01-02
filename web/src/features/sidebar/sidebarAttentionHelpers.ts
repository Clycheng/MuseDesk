import type { ThreadAttentionInfo } from '@musedesk/core';

export type AttentionPickFn = (zh: string, en: string) => string;

export interface AttentionBadgeMeta {
  kind: ThreadAttentionInfo['kind'];
  label: string;
  variant: 'reply' | 'pill';
  className: string;
}

export function resolveAttentionBadgeMeta(
  info: ThreadAttentionInfo | undefined,
  active: boolean,
  pick: AttentionPickFn,
): AttentionBadgeMeta | null {
  if (!info || info.kind === 'none' || info.kind === 'unread') return null;
  if (info.kind === 'reply_needed') {
    return {
      kind: 'reply_needed',
      label: pick('等你回复', 'Reply'),
      variant: 'reply',
      className: active ? 'text-white/95' : 'text-[var(--accent)] dark:text-[#60a5fa]',
    };
  }
  const label =
    info.kind === 'approval'
      ? pick('待确认', 'Approve')
      : info.kind === 'workflow_gate'
        ? pick('等你拍板', 'Sign-off')
        : pick('已暂停', 'Paused');
  const className = active
    ? info.urgentRed
      ? 'bg-white/95 text-[#991b1b]'
      : 'bg-white/95 text-[#92400e]'
    : info.urgentRed
      ? 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]'
      : 'bg-[#fef3c7] text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]';
  return { kind: info.kind, label, variant: 'pill', className };
}

export function resolveUnreadBadgeToneClass(tier: ThreadAttentionInfo['tier'], active: boolean): string {
  if (active) {
    if (tier === 1) return 'bg-white text-[#d92d20]';
    if (tier === 2) return 'bg-white text-[var(--accent)] dark:text-[#0068d6]';
    return 'bg-white/25 text-white';
  }
  if (tier === 1) return 'bg-[#d92d20] text-white dark:bg-[#dc2626]';
  if (tier === 2) return 'bg-[var(--accent)] text-white dark:bg-[#0068d6]';
  return 'bg-[#e5e7eb] text-[#374151] dark:bg-white/16 dark:text-[#e5e7eb]';
}

export function resolveScopedMarkReadFlash(hadTier1: boolean, pick: AttentionPickFn): string {
  return hadTier1
    ? pick('已清除未读，待确认和拍板项已保留', 'Unread cleared; pending approvals and sign-offs kept')
    : pick('已清除当前列表未读', 'Cleared unread in this list');
}
