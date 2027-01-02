import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { getMuseDeskPlugins } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import { ModalShell } from '@/components/ModalShell';
import { UIModeSwitcher } from '@/components/UIModeSwitcher';
import { ReadingPrefsSection } from './ReadingPrefsSection';
import type { UIMode } from '@/lib/uiMode';
import type { Host, User } from '@/types/musedesk';

export function AccountModal({
  open,
  onClose,
  user,
  hostCount,
  agentCount,
  skillCount,
  activeHost,
  hasUpgradeAvailable = false,
  uiMode = 'geek',
  onChangeUIMode,
  onOpenHost,
  onOpenSkills,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  user: User | null;
  hostCount: number;
  agentCount: number;
  skillCount: number;
  activeHost: Host | null;
  hasUpgradeAvailable?: boolean;
  uiMode?: UIMode;
  onChangeUIMode?: (mode: UIMode) => void;
  onOpenHost: () => void;
  onOpenSkills: () => void;
  onLogout: () => Promise<void>;
}) {
  const { pick } = useT();
  if (!user) return null;
  const isSimple = uiMode === 'simple';
  const initial = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();
  const billing = getMuseDeskPlugins().billing;

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-18 w-18 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-3xl font-bold text-white shadow-md">
          {initial}
        </span>
        <h2 className="mt-3 text-[21px] font-bold">{user.displayName || user.email}</h2>
        <p className="text-sm text-[var(--ink-2)]">{user.email}</p>
      </div>

      <div className="mt-5 rounded-[22px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#bf5af2] p-5 text-white shadow-[0_18px_36px_-18px_rgba(10,132,255,0.8)]">
        <div className="text-lg font-bold">{billing.planTitle(user)}</div>
        <div className="text-xs opacity-85">{billing.planSubtitle(user)}</div>
        <div className="mt-4 flex gap-6">
          <div>
            <div className="text-xl font-bold tabular-nums">{hostCount}</div>
            <div className="text-xs opacity-80">{isSimple ? pick('台电脑', 'Computers') : pick('台主机', 'Hosts')}</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{agentCount}</div>
            <div className="text-xs opacity-80">{isSimple ? pick('位成员', 'Members') : pick('个 Agent', 'Agents')}</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{skillCount}</div>
            <div className="text-xs opacity-80">{isSimple ? pick('项技能', 'Skills') : pick('个技能', 'Skills')}</div>
          </div>
        </div>
      </div>

      <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
        {onChangeUIMode && (
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{pick('界面模式', 'Interface Mode')}</div>
              <div className="text-xs text-[var(--ink-2)]">
                {pick(
                  '简洁模式聚焦日常对话与文件；极客模式开放终端、代码改动与记忆工具',
                  'Simple focuses on chat and files; Geek unlocks CLI, diffs, and memory tools',
                )}
              </div>
            </div>
            <UIModeSwitcher size="sm" compactLabels value={uiMode} onChange={onChangeUIMode} className="shrink-0" />
          </div>
        )}

        <ReadingPrefsSection />

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenHost();
          }}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {activeHost
                ? isSimple
                  ? pick('本机助手与更新', 'Local Helper & Updates')
                  : pick('主机和终端', 'Hosts & Terminals')
                : pick('接入第一台电脑', 'Connect Your First Computer')}
            </div>
            <div className="truncate text-xs text-[var(--ink-2)]">
              {activeHost
                ? `${activeHost.name} · ${activeHost.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}`
                : pick('生成配对码连接你的电脑', 'Generate a pair code to connect your computer')}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {hasUpgradeAvailable && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] dark:bg-[#60a5fa]" />
                {pick('有新版本', 'Update')}
              </span>
            )}
            <ChevronRight size={16} className="text-[var(--ink-3)]" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSkills();
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div>
            <div className="font-medium">{isSimple ? pick('专业技能库', 'Skills Library') : pick('全局技能', 'Global Skills')}</div>
            <div className="text-xs text-[var(--ink-2)]">
              {isSimple
                ? pick('管理官方精选与本机专业技能开关', 'Browse and toggle official and local skills')
                : pick('装一次，所有在线主机自动同步', 'Install once, synced automatically across online hosts')}
            </div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </button>

        <Link to="/" onClick={onClose} className="flex w-full items-center justify-between px-4 py-3 hover:bg-[var(--fill)]">
          <div>
            <div className="font-medium">{pick('官网首页', 'MuseDesk Homepage')}</div>
            <div className="text-xs text-[var(--ink-2)]">{pick('返回 MuseDesk 首页', 'Return to MuseDesk landing page')}</div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </Link>
      </div>

      <button
        type="button"
        onClick={async () => {
          onClose();
          await onLogout();
        }}
        className="mt-3 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left text-sm font-semibold text-red-500 hover:bg-red-500/10"
      >
        {pick('退出登录', 'Sign Out')}
      </button>

      <div className="mt-5">
        <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
          {pick('完成', 'Done')}
        </button>
      </div>
    </ModalShell>
  );
}
