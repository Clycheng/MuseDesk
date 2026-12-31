import { MessageSquare, Users } from 'lucide-react';
import { formatBadgeCount } from '@musedesk/core';
import { useT } from '@/lib/i18n';

export interface SimpleSidebarModeTabsProps {
  simpleTab: 'chats' | 'team';
  aggregateBadgeCount: number;
  hostBadgeLevel: 'none' | 'unread' | 'reply' | 'urgent';
  aggregateBadgeToneClass: string;
  onSetSimpleTab: (tab: 'chats' | 'team') => void;
}

export function SimpleSidebarModeTabs({
  simpleTab,
  aggregateBadgeCount,
  hostBadgeLevel,
  aggregateBadgeToneClass,
  onSetSimpleTab,
}: SimpleSidebarModeTabsProps) {
  const { pick } = useT();

  return (
    <div className="mx-4 mb-2 shrink-0">
      <div data-testid="simple-sidebar-tabs" role="tablist" className="grid grid-cols-2 rounded-xl bg-[var(--fill)] p-0.5">
        <button
          type="button"
          role="tab"
          aria-selected={simpleTab === 'chats'}
          data-simple-tab="chats"
          onClick={() => onSetSimpleTab('chats')}
          className={`inline-flex h-7.5 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition ${
            simpleTab === 'chats'
              ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
              : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          <MessageSquare size={13} />
          <span>{pick('消息', 'Chats')}</span>
          {aggregateBadgeCount > 0 && (
            <span
              data-testid="simple-chats-tab-badge"
              data-badge-level={hostBadgeLevel}
              className={`inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${aggregateBadgeToneClass}`}
            >
              {formatBadgeCount(aggregateBadgeCount)}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={simpleTab === 'team'}
          data-simple-tab="team"
          onClick={() => onSetSimpleTab('team')}
          className={`inline-flex h-7.5 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition ${
            simpleTab === 'team'
              ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
              : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          <Users size={13} />
          <span>{pick('团队', 'Team')}</span>
        </button>
      </div>
    </div>
  );
}

export interface SidebarDisconnectedStateProps {
  hasUser: boolean;
  isSimple: boolean;
  onOpenWizard: () => void;
}

export function SidebarDisconnectedState({ hasUser, isSimple, onOpenWizard }: SidebarDisconnectedStateProps) {
  const { pick } = useT();

  if (!hasUser) {
    return (
      <div className="px-3 pt-4 text-[13px] text-[var(--ink-3)]">
        {isSimple
          ? pick('登录后即可查看消息、团队与群聊。', 'Sign in to view your chats, team, and groups.')
          : '登录后这里会显示你的主机、Agent 与群聊。'}
      </div>
    );
  }

  return (
    <div className="mx-2 mt-3 rounded-2xl bg-[var(--fill-2)] p-4">
      <div className="text-sm font-semibold">
        {isSimple ? pick('还没有接入电脑', 'No computer connected') : '还没有接入主机'}
      </div>
      <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
        {isSimple
          ? pick('连上电脑后，这里会显示你的消息与团队。', 'Connect your computer to see your chats and team here.')
          : '按照右侧 3 步引导在电脑终端运行一行命令，连上后这里就会显示你的群聊与 Agent。'}
      </p>
      <button
        type="button"
        onClick={onOpenWizard}
        className="mt-3 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white"
      >
        {pick('接入我的电脑', 'Connect My Computer')}
      </button>
    </div>
  );
}
