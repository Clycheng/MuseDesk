import { CalendarClock, Cloud, Keyboard, Layers, Settings, Smartphone } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { SidebarFooterSlot } from '@/plugins/edition';
import { UIModeSwitcher } from '@/components/UIModeSwitcher';
import { isNonOwnerHost, isSharedScopeMemberHost } from '@/features/team/teamApi';
import type { Host, User } from '@/types/musedesk';

export function SidebarBottomDock({
  user,
  activeHost,
  uiMode,
  isSimple,
  enabledSkillsCount,
  userInitial,
  onOpenSkills,
  onOpenMemorySync,
  onOpenSchedules,
  onOpenChannels,
  onChangeUIMode,
  onOpenAccount,
  onOpenShortcuts,
}: {
  user: User | null;
  activeHost: Host | null;
  uiMode: UIMode;
  isSimple: boolean;
  enabledSkillsCount: number;
  userInitial: string;
  onOpenSkills: () => void;
  onOpenMemorySync: () => void;
  onOpenSchedules: () => void;
  onOpenChannels: () => void;
  onChangeUIMode: (mode: UIMode) => void;
  onOpenAccount: () => void;
  onOpenShortcuts?: () => void;
}) {
  const { t, pick } = useT();
  const isSharedMember = isSharedScopeMemberHost(activeHost);
  const isNonOwner = isNonOwnerHost(activeHost);

  return (
    <div className="shrink-0 border-t border-[var(--sep)] bg-[var(--sidebar)]">
      <SidebarFooterSlot identity={user} />

      {!isSharedMember && (
      <div className="flex items-center gap-1.5 px-3 pt-2.5">
        <button
          type="button"
          onClick={onOpenSkills}
          className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-[var(--fill-2)] px-2.5 text-[13px] font-medium whitespace-nowrap transition hover:bg-[var(--fill)]"
        >
          <Layers size={15} className="shrink-0 text-[var(--accent)]" />
          <span className="min-w-0 truncate">{isSimple ? pick('专业技能', 'Skills') : t('wb.skills')}</span>
          <span className="ml-auto shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]">
            {enabledSkillsCount}
          </span>
        </button>
        {activeHost && !isSimple && (
          <>
            {!isNonOwner && (
              <button
                type="button"
                data-testid="sidebar-memory-sync-btn"
                onClick={onOpenMemorySync}
                title={pick('跨电脑工作记忆加密同步 (E2EE)', 'Cross-Host E2EE Memory Sync')}
                aria-label={pick('跨电脑记忆同步', 'Cross-Host Memory Sync')}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 transition hover:bg-sky-500/20 dark:text-sky-400"
              >
                <Cloud size={16} />
              </button>
            )}
            <button
              type="button"
              data-testid="sidebar-schedules-btn"
              onClick={onOpenSchedules}
              title={pick('定时任务 (Cron)', 'Scheduled Tasks (Cron)')}
              aria-label={pick('定时任务', 'Scheduled Tasks')}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/12 text-indigo-600 transition hover:bg-indigo-500/20 dark:text-indigo-400"
            >
              <CalendarClock size={16} />
            </button>
            {!isNonOwner && (
              <button
                type="button"
                data-testid="sidebar-channels-btn"
                onClick={onOpenChannels}
                title={pick('微信 ClawBot & 飞书长连接通道', 'WeChat ClawBot & Feishu Channels')}
                aria-label={pick('微信与飞书通道', 'Mobile IM Channels')}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 transition hover:bg-emerald-500/20 dark:text-emerald-400"
              >
                <Smartphone size={16} />
              </button>
            )}
          </>
        )}
      </div>
      )}

      <div className="px-3 pt-2">
        <UIModeSwitcher fullWidth value={uiMode} onChange={onChangeUIMode} />
      </div>

      <div className="flex items-center gap-1.5 px-3 pt-1.5 pb-2.5">
        <button
          type="button"
          onClick={onOpenAccount}
          aria-label="账号与设置"
          className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 text-left transition hover:bg-[var(--fill-2)]"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-xs font-semibold text-white">
            {userInitial}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]">
            {user?.displayName || user?.email || pick('账号与设置', 'Account & Settings')}
          </span>
          <Settings size={14} className="shrink-0 text-[var(--ink-3)]" />
        </button>
        {onOpenShortcuts && (
          <button
            type="button"
            data-testid="sidebar-shortcuts-btn"
            onClick={onOpenShortcuts}
            title={pick('查看快捷键', 'View keyboard shortcuts')}
            aria-label={pick('查看快捷键', 'View keyboard shortcuts')}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--ink-3)] transition hover:bg-[var(--fill-2)] hover:text-[var(--ink)]"
          >
            <Keyboard size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
