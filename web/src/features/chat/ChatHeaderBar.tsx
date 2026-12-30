import { ChevronRight, Menu, ShieldCheck } from 'lucide-react';
import { getEngineDisplayName, getHostEngineList, isEngineReady } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { useRegisterMobileSidebarOpener } from '@/lib/useMobileEdgeSwipe';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import { formatBadgeCount, type AttentionKind, type NotifyLevel, type ThreadAttentionInfo } from '@musedesk/core';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, GroupAvatar, HostIcon } from '@/components/Avatar';
import { DynamicIsland } from '@/components/DynamicIsland';
import { SimpleStatusPill } from '@/components/SimpleStatusPill';
import { ThreadRunStatusBadge } from '@/components/ThreadRunStatusBadge';
import { ChatHeaderActions } from '@/features/chat/ChatHeaderActions';
import { MobileAttentionBar } from '@/features/chat/MobileAttentionBar';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { Agent, Host, Thread, ThreadMemoryState, User, WorkspaceInfo } from '@/types/musedesk';

export interface ChatHeaderBarProps {
  user: User | null;
  activeHost: Host | null;
  activeThread: Thread | null;
  agents: Agent[];
  threads: Thread[];
  workspaces: WorkspaceInfo[];
  topbarWorkspace: WorkspaceInfo | null;
  activeMemory: ThreadMemoryState | undefined;
  activeHandoffLoading: boolean;
  activeGenesis: GenesisSessionView | undefined;
  showGenesisFloatingPill: boolean;
  flashText: string | null;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  uiMode: UIMode;
  isSimple: boolean;
  notifyLevel: NotifyLevel;
  attentionSummary: {
    aggregateBadgeCount: number;
    tier1Total: number;
    tier1Items: ThreadAttentionInfo[];
    unreadTotal: number;
    replyNeededCount: number;
  };
  hostBadgeLevel: string;
  aggregateBadgeToneClass: string;
  visibleDocsCount: number;
  showGitDiffEntry: boolean;
  memPct: number;
  memBadgeClass: string;
  mobileMoreOpen: boolean;
  setMobileMoreOpen: (fn: boolean | ((v: boolean) => boolean)) => void;
  agentById: (id?: string) => Agent | undefined;
  onOpenSidebar: () => void;
  onOpenSettingsDrawer: () => void;
  onOpenSettingsOrHost: () => void;
  onJumpToAttention: (target: { threadId: string; kind?: AttentionKind }) => void;
  onOpenWizard: () => void;
  onOpenHostDetail: () => void;
  onOpenEngines: () => void;
  onRefreshQuota: () => void;
  onSelectThread: (tid: string) => void;
  onFlashOfflineSimple: () => void;
  onChangeUIMode: (mode: UIMode) => void;
  onChangeNotifyLevel: (level: NotifyLevel) => void;
  onMarkAllRead: () => void;
  onOpenGenesis: () => void;
  onUpdateWorkspace: (payload: {
    workspaceId: string;
    name?: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
  }) => void;
  onCreateWorkspace: (payload: CreateWorkspaceInput) => void | Promise<CreateWorkspaceResult>;
  onCopyWorkspaceStyle: (payload: {
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    targetThreadId?: string;
  }) => void;
  onOpenMemory: () => void;
  onQuickHandoff: () => void;
  onOpenFiles: () => void;
  onOpenDocs: () => void;
  onOpenDiff: () => void;
  onOpenHostMaintenance?: () => void;
}

export function ChatHeaderBar({
  user,
  activeHost,
  activeThread,
  agents,
  threads,
  workspaces,
  topbarWorkspace,
  activeMemory,
  activeHandoffLoading,
  activeGenesis,
  showGenesisFloatingPill,
  flashText,
  wsStatus,
  probingEngines,
  uiMode,
  isSimple,
  notifyLevel,
  attentionSummary,
  hostBadgeLevel,
  aggregateBadgeToneClass,
  visibleDocsCount,
  showGitDiffEntry,
  memPct,
  memBadgeClass,
  mobileMoreOpen,
  setMobileMoreOpen,
  agentById,
  onOpenSidebar,
  onOpenSettingsDrawer,
  onOpenSettingsOrHost,
  onJumpToAttention,
  onOpenWizard,
  onOpenHostDetail,
  onOpenEngines,
  onRefreshQuota,
  onSelectThread,
  onFlashOfflineSimple,
  onChangeUIMode,
  onChangeNotifyLevel,
  onMarkAllRead,
  onOpenGenesis,
  onUpdateWorkspace,
  onCreateWorkspace,
  onCopyWorkspaceStyle,
  onOpenMemory,
  onQuickHandoff,
  onOpenFiles,
  onOpenDocs,
  onOpenDiff,
  onOpenHostMaintenance,
}: ChatHeaderBarProps) {
  const { pick } = useT();
  useRegisterMobileSidebarOpener(onOpenSidebar);

  return (
    <>
    <header className="safe-pt relative z-30 flex min-h-16 shrink-0 items-center gap-2 border-b border-[var(--sep)] bg-[var(--surface)] px-3 backdrop-blur-2xl sm:gap-3 sm:px-5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <button
          type="button"
          data-testid="mobile-sidebar-menu-btn"
          onClick={onOpenSidebar}
          className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] md:hidden"
          aria-label={pick('打开列表', 'Open sidebar')}
        >
          <Menu size={16} />
          {user && activeHost && attentionSummary.aggregateBadgeCount > 0 && (
            <span
              data-testid="mobile-sidebar-badge"
              data-badge-level={hostBadgeLevel}
              className={`absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-bold tabular-nums ring-2 ring-[var(--surface-solid)] ${aggregateBadgeToneClass}`}
            >
              {formatBadgeCount(attentionSummary.aggregateBadgeCount)}
            </span>
          )}
        </button>

        {!user || !activeHost ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <img src="/logo.svg" alt="" width={34} height={34} className="shrink-0 rounded-[10px] shadow-xs" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">{user ? '开始使用 MuseDesk' : 'MuseDesk'}</div>
              <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                {user ? '3 步接入你的第一台电脑' : '远程 AI 协同工作台'}
              </div>
            </div>
          </div>
        ) : !activeThread ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="shrink-0">
              <HostIcon kind={activeHost.kind} size={34} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">{activeHost.name}</div>
              <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                {isSimple
                  ? activeHost.status === 'online'
                    ? pick('在线 · 工作台已就绪', 'Online · Workbench ready')
                    : pick('电脑离线', 'Computer offline')
                  : `${activeHost.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')} · ${pick(
                      `已识别 ${getHostEngineList(activeHost).filter((e) => isEngineReady(activeHost, e.engine)).length} 个就绪引擎`,
                      `${getHostEngineList(activeHost).filter((e) => isEngineReady(activeHost, e.engine)).length} engines ready`,
                    )}`}
              </div>
            </div>
          </div>
        ) : activeThread.type === 'group' ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="shrink-0">
              <GroupAvatar
                threadId={activeThread.rawId || activeThread.id}
                members={activeThread.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                fallbackName={activeThread.name}
                size={34}
              />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[15px] font-semibold">{activeThread.name}</span>
                <ThreadRunStatusBadge status={activeThread.runStatus} />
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
        ) : (
          (() => {
            const a = agentById(activeThread.agentId);
            const summary = a?.profile?.summary?.trim();
            const desktopSub = summary || (a ? (isSimple ? a.role : `${a.role} · ${getEngineDisplayName(activeHost, a.engine)}`) : '');
            const mobileSub = summary || a?.role || '';
            return (
              <button
                type="button"
                onClick={onOpenSettingsDrawer}
                title={summary || (a ? `${a.name} · ${a.role}` : '')}
                className="group -ml-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition hover:bg-[var(--fill-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <span className="shrink-0">
                  <AgentAvatar name={a?.name || 'A'} grad={a?.grad || 0} size={34} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[14.5px] font-semibold sm:text-[15px]">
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
                        <span className="sm:hidden">{isSimple ? pick('总管', 'Mgr') : 'Admin'}</span>
                        <span className="hidden sm:inline">
                          {isSimple ? pick('平台总管', 'Manager') : pick('平台秘书 · Admin', 'Secretary · Admin')}
                        </span>
                      </span>
                    )}
                    {a?.role && (
                      <span className="hidden shrink-0 rounded-full bg-[var(--fill-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] sm:inline-flex">
                        {a.role}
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
          })()
        )}
      </div>

      {isSimple ? (
        <SimpleStatusPill
          authenticated={Boolean(user)}
          host={activeHost}
          agents={agents}
          threads={threads}
          flashText={flashText}
          wsStatus={wsStatus}
          tier1Items={attentionSummary.tier1Items}
          onJumpToAttention={onJumpToAttention}
          onOpenWizard={onOpenWizard}
          onSelectThread={onSelectThread}
          onOfflineClick={onFlashOfflineSimple}
          onSwitchToGeek={() => onChangeUIMode('geek')}
        />
      ) : (
        <div className="flex shrink-0 items-center gap-1.5">
          {user && activeHost && attentionSummary.tier1Total > 0 && (() => {
            const top = attentionSummary.tier1Items[0];
            const isRed = Boolean(top?.urgentRed);
            return (
              <button
                type="button"
                data-testid="geek-attention-pill"
                data-attention-kind={top?.kind}
                onClick={() => top && onJumpToAttention(top)}
                title={pick(`${attentionSummary.tier1Total} 项待处理`, `${attentionSummary.tier1Total} needs you`)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap transition hover:brightness-95 sm:px-2.5 ${
                  isRed
                    ? 'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/35 dark:bg-[#3a1618] dark:text-[#fca5a5]'
                    : 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full motion-safe:animate-pulse ${
                    isRed ? 'bg-[#d92d20] dark:bg-[#fca5a5]' : 'bg-amber-600 dark:bg-[#fcd34d]'
                  }`}
                />
                <span className="tabular-nums sm:hidden">{attentionSummary.tier1Total}</span>
                <span className="hidden sm:inline">
                  {pick(`${attentionSummary.tier1Total} 项待处理`, `${attentionSummary.tier1Total} needs you`)}
                </span>
              </button>
            );
          })()}
          <DynamicIsland
            authenticated={Boolean(user)}
            host={activeHost}
            agents={agents}
            flashText={flashText}
            wsStatus={wsStatus}
            probingEngines={probingEngines}
            onOpenWizard={onOpenWizard}
            onOpenHostDetail={onOpenHostDetail}
            onOpenEngines={onOpenEngines}
            onRefreshQuota={onRefreshQuota}
          />
        </div>
      )}

      <ChatHeaderActions
        user={user}
        activeHost={activeHost}
        activeThread={activeThread}
        agents={agents}
        threads={threads}
        wsStatus={wsStatus}
        workspaces={workspaces}
        topbarWorkspace={topbarWorkspace}
        activeMemory={activeMemory}
        activeHandoffLoading={activeHandoffLoading}
        activeGenesis={activeGenesis}
        showGenesisFloatingPill={showGenesisFloatingPill}
        uiMode={uiMode}
        isSimple={isSimple}
        notifyLevel={notifyLevel}
        attentionSummary={attentionSummary}
        visibleDocsCount={visibleDocsCount}
        showGitDiffEntry={showGitDiffEntry}
        memPct={memPct}
        memBadgeClass={memBadgeClass}
        mobileMoreOpen={mobileMoreOpen}
        setMobileMoreOpen={setMobileMoreOpen}
        onOpenSettingsOrHost={onOpenSettingsOrHost}
        onChangeUIMode={onChangeUIMode}
        onChangeNotifyLevel={onChangeNotifyLevel}
        onMarkAllRead={onMarkAllRead}
        onOpenGenesis={onOpenGenesis}
        onUpdateWorkspace={onUpdateWorkspace}
        onCreateWorkspace={onCreateWorkspace}
        onCopyWorkspaceStyle={onCopyWorkspaceStyle}
        onOpenMemory={onOpenMemory}
        onQuickHandoff={onQuickHandoff}
        onOpenFiles={onOpenFiles}
        onOpenDocs={onOpenDocs}
        onOpenDiff={onOpenDiff}
        onOpenHostMaintenance={onOpenHostMaintenance}
      />
    </header>
    {user && activeHost && (
      <MobileAttentionBar
        tier1Total={attentionSummary.tier1Total}
        tier1Items={attentionSummary.tier1Items}
        activeThreadId={activeThread?.id ?? null}
        onJumpToAttention={onJumpToAttention}
      />
    )}
    </>
  );
}
