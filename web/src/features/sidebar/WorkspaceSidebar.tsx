import { MessageSquare, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import {
  formatBadgeCount,
  type HostAttentionSummary,
  type SidebarFilterMode,
} from '@musedesk/core';
import type { Agent, ArchiveStats, Host, Thread, User, WorkspaceInfo } from '@/types/musedesk';
import type { ScopedNeedsMeStats } from '@/features/sidebar/SidebarAttentionControls';
import { SidebarBottomDock } from '@/features/sidebar/SidebarBottomDock';
import { SidebarHeaderAndHostMenu } from '@/features/sidebar/SidebarHeaderAndHostMenu';
import { SidebarGeekLists, type GeekAgentSidebarItem } from '@/features/sidebar/SidebarGeekLists';
import { SidebarSearchAndScope } from '@/features/sidebar/SidebarSearchAndScope';
import { SidebarSimpleLists, type SimpleMixedChatEntry } from '@/features/sidebar/SidebarSimpleLists';
import { useSidebarPins } from '@/features/sidebar/useSidebarPins';
import { useMobileEdgeSwipe } from '@/lib/useMobileEdgeSwipe';

export interface WorkspaceSidebarProps {
  sbOpen: boolean;
  user: User | null;
  hosts: Host[];
  activeHost: Host | null;
  activeHostId: string | null;
  activeThreadId: string | null;
  isSimple: boolean;
  uiMode: UIMode;
  simpleTab: 'chats' | 'team';
  sidebarFilter: SidebarFilterMode;
  hostMenuOpen: boolean;
  plusOpen: boolean;
  search: string;
  workspaces: WorkspaceInfo[];
  namedWorkspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  archiveStats: ArchiveStats;
  attentionSummary: HostAttentionSummary;
  otherWorkspacesAttention: { count: number; urgent: boolean };
  scopedNeedsMeStats: ScopedNeedsMeStats;
  hostBadgeLevel: 'none' | 'unread' | 'reply' | 'urgent';
  aggregateBadgeToneClass: string;
  simpleMixedChats: SimpleMixedChatEntry[];
  hostGroups: Thread[];
  filteredAgents: Agent[];
  sortedGeekGroups: Thread[];
  sortedGeekAgents: GeekAgentSidebarItem[];
  enabledSkillsCount: number;
  userInitial: string;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  lastText: (t?: Thread) => string;
  dmPreviewText: (t?: Thread) => string;
  formatShortTime: (ts: number) => string;
  onCloseSidebar: () => void;
  onToggleHostMenu: () => void;
  onCloseHostMenu: () => void;
  onTogglePlusMenu: () => void;
  onClosePlusMenu: () => void;
  onSelectHost: (hostId: string) => void;
  onSelectThread: (threadId: string) => void;
  onSelectWorkspace: (wsId: string) => void;
  onSetSearch: (q: string) => void;
  onSetSimpleTab: (tab: 'chats' | 'team') => void;
  onChangeFilter: (mode: SidebarFilterMode) => void;
  onChangeUIMode: (mode: UIMode) => void;
  onMarkThreadRead: (threadId: string) => void;
  onMarkThreadsRead: (threadIds: string[]) => number;
  onFlash: (msg: string) => void;
  onOpenWizard: () => void;
  onOpenHostDetail: () => void;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenArchiveModal: () => void;
  onOpenSkillsModal: () => void;
  onOpenMemorySync: () => void;
  onOpenSchedules: () => void;
  onOpenChannels: () => void;
  onOpenAccountModal: () => void;
  onOpenAgentProfile: (dmThreadId: string) => void;
  onOpenCommandPalette: () => void;
}

export function WorkspaceSidebar(props: WorkspaceSidebarProps) {
  const { pick } = useT();
  const {
    sbOpen,
    user,
    activeHost,
    isSimple,
    uiMode,
    simpleTab,
    search,
    attentionSummary,
    hostBadgeLevel,
    aggregateBadgeToneClass,
    enabledSkillsCount,
    userInitial,
  } = props;

  const { pinnedIds, pinnedSet, dismissedDefaultPinIds, togglePin } = useSidebarPins(props.activeHostId);
  useMobileEdgeSwipe({ sbOpen, onCloseSidebar: props.onCloseSidebar });
  const handleTogglePin = (threadId: string, currentlyPinned?: boolean) => {
    const nowPinned = togglePin(threadId, currentlyPinned);
    props.onFlash(nowPinned ? pick('已置顶到「常用」', 'Pinned to Favorites') : pick('已取消置顶', 'Unpinned'));
  };

  return (
    <aside
      data-testid="workspace-sidebar-drawer"
      className={`safe-pt safe-pb fixed inset-y-0 left-0 z-40 flex h-full min-h-0 w-[min(86vw,320px)] flex-col overflow-x-hidden border-r border-[var(--sep)] bg-[var(--sidebar)] backdrop-blur-2xl transition-transform duration-300 md:static md:z-auto md:w-[300px] md:translate-none md:transform-none ${
        sbOpen ? 'translate-x-0 shadow-2xl' : 'max-md:-translate-x-full'
      }`}
    >
      <SidebarHeaderAndHostMenu
        user={user}
        hosts={props.hosts}
        activeHost={activeHost}
        activeHostId={props.activeHostId}
        isSimple={isSimple}
        hostMenuOpen={props.hostMenuOpen}
        plusOpen={props.plusOpen}
        onToggleHostMenu={props.onToggleHostMenu}
        onCloseHostMenu={props.onCloseHostMenu}
        onTogglePlusMenu={props.onTogglePlusMenu}
        onClosePlusMenu={props.onClosePlusMenu}
        onSelectHost={props.onSelectHost}
        onOpenWizard={props.onOpenWizard}
        onOpenHostDetail={props.onOpenHostDetail}
        onOpenHireFlow={props.onOpenHireFlow}
        onOpenGroupModal={props.onOpenGroupModal}
        onOpenArchiveModal={props.onOpenArchiveModal}
        onFlash={props.onFlash}
      />

      <SidebarSearchAndScope
        user={user}
        activeHost={activeHost}
        isSimple={isSimple}
        search={search}
        workspaces={props.workspaces}
        namedWorkspaces={props.namedWorkspaces}
        selectedWorkspaceId={props.selectedWorkspaceId}
        archiveStats={props.archiveStats}
        attentionSummary={attentionSummary}
        otherWorkspacesAttention={props.otherWorkspacesAttention}
        onSetSearch={props.onSetSearch}
        onSelectWorkspace={props.onSelectWorkspace}
        onOpenArchiveModal={props.onOpenArchiveModal}
        onCloseSidebar={props.onCloseSidebar}
        onOpenCommandPalette={props.onOpenCommandPalette}
      />

      {isSimple && user && activeHost && (
        <div className="mx-4 mb-2 shrink-0">
          <div data-testid="simple-sidebar-tabs" role="tablist" className="grid grid-cols-2 rounded-xl bg-[var(--fill)] p-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={simpleTab === 'chats'}
              data-simple-tab="chats"
              onClick={() => props.onSetSimpleTab('chats')}
              className={`inline-flex h-7.5 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition ${
                simpleTab === 'chats'
                  ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                  : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <MessageSquare size={13} />
              <span>{pick('消息', 'Chats')}</span>
              {attentionSummary.aggregateBadgeCount > 0 && (
                <span
                  data-testid="simple-chats-tab-badge"
                  data-badge-level={hostBadgeLevel}
                  className={`inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${aggregateBadgeToneClass}`}
                >
                  {formatBadgeCount(attentionSummary.aggregateBadgeCount)}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={simpleTab === 'team'}
              data-simple-tab="team"
              onClick={() => props.onSetSimpleTab('team')}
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
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {!user ? (
          <div className="px-3 pt-4 text-[13px] text-[var(--ink-3)]">
            {isSimple
              ? pick('登录后即可查看消息、团队与群聊。', 'Sign in to view your chats, team, and groups.')
              : '登录后这里会显示你的主机、Agent 与群聊。'}
          </div>
        ) : !activeHost ? (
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
              onClick={props.onOpenWizard}
              className="mt-3 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              {pick('接入我的电脑', 'Connect My Computer')}
            </button>
          </div>
        ) : isSimple ? (
          <SidebarSimpleLists
            simpleTab={simpleTab}
            sidebarFilter={props.sidebarFilter}
            scopedNeedsMeStats={props.scopedNeedsMeStats}
            simpleMixedChats={props.simpleMixedChats}
            hostGroups={props.hostGroups}
            filteredAgents={props.filteredAgents}
            activeThreadId={props.activeThreadId}
            pinnedIds={pinnedIds}
            pinnedSet={pinnedSet}
            dismissedPinIds={dismissedDefaultPinIds}
            search={search}
            enabledSkillsCount={enabledSkillsCount}
            agentById={props.agentById}
            dmOf={props.dmOf}
            lastText={props.lastText}
            dmPreviewText={props.dmPreviewText}
            formatShortTime={props.formatShortTime}
            onSelectThread={props.onSelectThread}
            onTogglePin={handleTogglePin}
            onSetSimpleTab={props.onSetSimpleTab}
            onCloseSidebar={props.onCloseSidebar}
            onChangeFilter={props.onChangeFilter}
            onMarkThreadRead={props.onMarkThreadRead}
            onMarkThreadsRead={props.onMarkThreadsRead}
            onFlash={props.onFlash}
            onOpenHireFlow={props.onOpenHireFlow}
            onOpenGroupModal={props.onOpenGroupModal}
            onOpenSkillsModal={props.onOpenSkillsModal}
            onOpenAgentProfile={props.onOpenAgentProfile}
          />
        ) : (
          <SidebarGeekLists
            activeHost={activeHost}
            activeThreadId={props.activeThreadId}
            sidebarFilter={props.sidebarFilter}
            scopedNeedsMeStats={props.scopedNeedsMeStats}
            sortedGeekGroups={props.sortedGeekGroups}
            sortedGeekAgents={props.sortedGeekAgents}
            attentionByThreadId={attentionSummary.byThreadId}
            pinnedIds={pinnedIds}
            pinnedSet={pinnedSet}
            dismissedPinIds={dismissedDefaultPinIds}
            search={search}
            agentById={props.agentById}
            dmOf={props.dmOf}
            lastText={props.lastText}
            dmPreviewText={props.dmPreviewText}
            onSelectThread={props.onSelectThread}
            onTogglePin={handleTogglePin}
            onCloseSidebar={props.onCloseSidebar}
            onChangeFilter={props.onChangeFilter}
            onMarkThreadRead={props.onMarkThreadRead}
            onMarkThreadsRead={props.onMarkThreadsRead}
            onFlash={props.onFlash}
          />
        )}
      </div>

      <SidebarBottomDock
        user={user}
        activeHost={activeHost}
        uiMode={uiMode}
        isSimple={isSimple}
        enabledSkillsCount={enabledSkillsCount}
        userInitial={userInitial}
        onOpenSkills={() => user && props.onOpenSkillsModal()}
        onOpenMemorySync={props.onOpenMemorySync}
        onOpenSchedules={props.onOpenSchedules}
        onOpenChannels={props.onOpenChannels}
        onChangeUIMode={props.onChangeUIMode}
        onOpenAccount={() => user && props.onOpenAccountModal()}
      />
    </aside>
  );
}
