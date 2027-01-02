import { ChevronRight, Clock, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getEngineDisplayName, getHostEngineList, isEngineReady } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, GroupAvatar, HostIcon } from '@/components/Avatar';
import { ThreadRunStatusBadge } from '@/components/ThreadRunStatusBadge';
import { formatAutopilotHeaderBadge } from '@/features/group/drawers/groupAutopilotHelpers';
import type { Agent, Host, Thread, User } from '@/types/musedesk';

export interface ChatHeaderIdentityProps {
  user: User | null;
  activeHost: Host | null;
  activeThread: Thread | null;
  isSimple: boolean;
  agentById: (id?: string) => Agent | undefined;
  onOpenSettingsDrawer: () => void;
}

export function ChatHeaderIdentity({
  user,
  activeHost,
  activeThread,
  isSimple,
  agentById,
  onOpenSettingsDrawer,
}: ChatHeaderIdentityProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isFreeGroupAutopilot = activeThread?.type === 'group' && !activeThread.workflow && Boolean(activeThread.autopilot?.enabled);
  const apCooldownUntilMs = isFreeGroupAutopilot ? (activeThread.autopilot?.cooldownUntilMs ?? 0) : 0;

  useEffect(() => {
    if (apCooldownUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const cur = Date.now();
      setNowMs(cur);
      if (cur >= apCooldownUntilMs) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [apCooldownUntilMs]);

  if (!user || !activeHost) {
    return (
      <div className="flex min-w-[88px] flex-1 items-center gap-2.5">
        <img src="/logo.svg" alt="" width={34} height={34} className="shrink-0 rounded-[10px] shadow-xs" />
        <div className="min-w-0 flex-1">
          <div className="min-w-[48px] truncate text-[15px] font-semibold">{user ? '开始使用 MuseDesk' : 'MuseDesk'}</div>
          <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
            {user ? '3 步接入你的第一台电脑' : '远程 AI 协同工作台'}
          </div>
        </div>
      </div>
    );
  }

  if (!activeThread) {
    const readyCount = getHostEngineList(activeHost).filter((e) => isEngineReady(activeHost, e.engine)).length;
    return (
      <div className="flex min-w-[88px] flex-1 items-center gap-2.5">
        <span className="shrink-0">
          <HostIcon kind={activeHost.kind} size={34} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="min-w-[48px] truncate text-[15px] font-semibold">{activeHost.name}</div>
          <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
            {isSimple
              ? activeHost.status === 'online'
                ? pick('在线 · 工作台已就绪', 'Online · Workbench ready')
                : pick('电脑离线', 'Computer offline')
              : `${activeHost.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')} · ${pick(
                  `已识别 ${readyCount} 个就绪引擎`,
                  `${readyCount} engines ready`,
                )}`}
          </div>
        </div>
      </div>
    );
  }

  if (activeThread.type === 'group') {
    const members = activeThread.members.map((id) => agentById(id)).filter((m): m is Agent => Boolean(m));
    const apBadge = isFreeGroupAutopilot ? formatAutopilotHeaderBadge(activeThread.autopilot, nowMs, isZh) : null;
    return (
      <div className="flex min-w-[88px] flex-1 items-center gap-2.5">
        <span className="shrink-0">
          <GroupAvatar
            threadId={activeThread.rawId || activeThread.id}
            members={members}
            fallbackName={activeThread.name}
            size={34}
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-[48px] truncate text-[15px] font-semibold">{activeThread.name}</span>
            <ThreadRunStatusBadge status={activeThread.runStatus} />
            {apBadge && (
              <button
                type="button" data-testid="header-autopilot-badge" data-autopilot-kind={apBadge.kind}
                onClick={onOpenSettingsDrawer} title={apBadge.fullLabel}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] leading-tight font-semibold tabular-nums transition sm:px-2 sm:text-[11px] ${apBadge.kind === 'cooldown' ? 'bg-amber-500/15 text-amber-700 ring-1 ring-amber-500/25 hover:bg-amber-500/25 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25 hover:bg-emerald-500/25 dark:bg-emerald-500/20 dark:text-emerald-300'}`}
              >
                {apBadge.kind === 'cooldown' ? <Clock size={11} className="shrink-0" aria-hidden="true" /> : <Sparkles size={11} className="shrink-0" aria-hidden="true" />}
                <span className="sm:hidden">{apBadge.shortLabel}</span>
                <span className="hidden sm:inline">{apBadge.fullLabel}</span>
              </button>
            )}
          </div>
          <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
            {isSimple
              ? pick(`${activeThread.members.length} 位成员`, `${activeThread.members.length} members`)
              : pick(`${activeThread.members.length} 位成员 · 共用工作目录`, `${activeThread.members.length} members · Shared workspace`)}
            {!activeThread.workflow && activeThread.runMode === 'execution' && (
              <span> · {pick('持续执行', 'Continuous Execution')}</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  const a = agentById(activeThread.agentId);
  const summary = a?.profile?.summary?.trim();
  const desktopSub = summary || (a ? (isSimple ? a.role : `${a.role} · ${getEngineDisplayName(activeHost, a.engine)}`) : '');
  const mobileSub = summary || a?.role || '';

  return (
    <button
      type="button"
      onClick={onOpenSettingsDrawer}
      title={summary || (a ? `${a.name} · ${a.role}` : '')}
      className="group -ml-1.5 flex min-w-[88px] flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition hover:bg-[var(--fill-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <span className="shrink-0">
        <AgentAvatar name={a?.name || 'A'} grad={a?.grad || 0} size={34} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-[48px] truncate text-[14.5px] font-semibold sm:text-[15px]">
            {a?.name || (isSimple ? pick('成员', 'Member') : 'Agent')}
          </span>
          {isSimple && a && <AIBadge />}
          <ThreadRunStatusBadge status={activeThread.runStatus} />
          {a?.isPlatformAdmin && (
            <span
              data-testid="header-platform-admin-badge"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eef2ff] px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-[#3730a3] ring-1 ring-indigo-500/20 sm:px-2 sm:text-[11px] dark:bg-indigo-500/20 dark:text-[#c7d2fe] dark:ring-indigo-400/25"
            >
              <ShieldCheck size={11} className="hidden shrink-0 sm:inline-block" aria-hidden="true" />
              <span className="sm:hidden">{pick('总管', isSimple ? 'Mgr' : 'Admin')}</span>
              <span className="hidden sm:inline">
                {pick('平台总管', isSimple ? 'Manager' : 'Platform Admin')}
              </span>
            </span>
          )}
          <ChevronRight
            size={13}
            className="hidden shrink-0 text-[var(--ink-3)] transition group-hover:translate-x-0.5 group-hover:text-[var(--ink-2)] sm:inline-flex"
          />
        </div>
        {mobileSub && <div className="block truncate text-[11.5px] text-[var(--ink-2)] sm:hidden">{mobileSub}</div>}
        {desktopSub && <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">{desktopSub}</div>}
      </div>
    </button>
  );
}
