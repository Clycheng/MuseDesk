import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { HostAttentionSummary, SidebarFilterMode } from '@musedesk/core';
import type { Agent, ArchiveStats, Host, Thread, User, WorkspaceInfo } from '@/types/musedesk';
import type { ScopedNeedsMeStats } from '@/features/sidebar/SidebarAttentionControls';
import { SidebarBottomDock } from '@/features/sidebar/SidebarBottomDock';
import { SidebarDisconnectedState, SimpleSidebarModeTabs } from '@/features/sidebar/SidebarEmptyAndTabs';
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
  onOpenShortcuts?: () => void;
}

export function WorkspaceSidebar(props: WorkspaceSidebarProps) {
  const { pick } = useT();
  const {
    sbOpen, user, activeHost, isSimple, uiMode, simpleTab, search,
    attentionSummary, hostBadgeLevel, aggregateBadgeToneClass, enabledSkillsCount, userInitial,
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
        user={user} hosts={props.hosts} activeHost={activeHost} activeHostId={props.activeHostId}
        isSimple={isSimple} hostMenuOpen={props.hostMenuOpen} plusOpen={props.plusOpen}
        onToggleHostMenu={props.onToggleHostMenu} onCloseHostMenu={props.onCloseHostMenu}
        onTogglePlusMenu={props.onTogglePlusMenu} onClosePlusMenu={props.onClosePlusMenu}
        onSelectHost={props.onSelectHost} onOpenWizard={props.onOpenWizard}
        onOpenHostDetail={props.onOpenHostDetail} onOpenHireFlow={props.onOpenHireFlow}
        onOpenGroupModal={props.onOpenGroupModal} onOpenArchiveModal={props.onOpenArchiveModal}
        onFlash={props.onFlash}
      />

      <SidebarSearchAndScope
        user={user} activeHost={activeHost} isSimple={isSimple} search={search}
        workspaces={props.workspaces} namedWorkspaces={props.namedWorkspaces}
        selectedWorkspaceId={props.selectedWorkspaceId} archiveStats={props.archiveStats}
        attentionSummary={attentionSummary} otherWorkspacesAttention={props.otherWorkspacesAttention}
        onSetSearch={props.onSetSearch} onSelectWorkspace={props.onSelectWorkspace}
        onOpenArchiveModal={props.onOpenArchiveModal} onCloseSidebar={props.onCloseSidebar}
        onOpenCommandPalette={props.onOpenCommandPalette}
      />

      {isSimple && user && activeHost && (
        <SimpleSidebarModeTabs
          simpleTab={simpleTab}
          aggregateBadgeCount={attentionSummary.aggregateBadgeCount}
          hostBadgeLevel={hostBadgeLevel}
          aggregateBadgeToneClass={aggregateBadgeToneClass}
          onSetSimpleTab={props.onSetSimpleTab}
        />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {!user || !activeHost ? (
          <SidebarDisconnectedState hasUser={Boolean(user)} isSimple={isSimple} onOpenWizard={props.onOpenWizard} />
        ) : isSimple ? (
          <SidebarSimpleLists
            simpleTab={simpleTab} sidebarFilter={props.sidebarFilter} scopedNeedsMeStats={props.scopedNeedsMeStats}
            simpleMixedChats={props.simpleMixedChats} hostGroups={props.hostGroups}
            filteredAgents={props.filteredAgents} activeThreadId={props.activeThreadId}
            pinnedIds={pinnedIds} pinnedSet={pinnedSet} dismissedPinIds={dismissedDefaultPinIds}
            search={search} enabledSkillsCount={enabledSkillsCount}
            agentById={props.agentById} dmOf={props.dmOf} lastText={props.lastText}
            dmPreviewText={props.dmPreviewText} formatShortTime={props.formatShortTime}
            onSelectThread={props.onSelectThread} onTogglePin={handleTogglePin}
            onSetSimpleTab={props.onSetSimpleTab} onCloseSidebar={props.onCloseSidebar}
            onChangeFilter={props.onChangeFilter} onMarkThreadRead={props.onMarkThreadRead}
            onMarkThreadsRead={props.onMarkThreadsRead} onFlash={props.onFlash}
            onOpenHireFlow={props.onOpenHireFlow} onOpenGroupModal={props.onOpenGroupModal}
            onOpenSkillsModal={props.onOpenSkillsModal} onOpenAgentProfile={props.onOpenAgentProfile}
          />
        ) : (
          <SidebarGeekLists
            activeHost={activeHost} activeThreadId={props.activeThreadId}
            sidebarFilter={props.sidebarFilter} scopedNeedsMeStats={props.scopedNeedsMeStats}
            sortedGeekGroups={props.sortedGeekGroups} sortedGeekAgents={props.sortedGeekAgents}
            attentionByThreadId={attentionSummary.byThreadId}
            pinnedIds={pinnedIds} pinnedSet={pinnedSet} dismissedPinIds={dismissedDefaultPinIds}
            search={search} agentById={props.agentById} dmOf={props.dmOf}
            lastText={props.lastText} dmPreviewText={props.dmPreviewText}
            onSelectThread={props.onSelectThread} onTogglePin={handleTogglePin}
            onCloseSidebar={props.onCloseSidebar} onChangeFilter={props.onChangeFilter}
            onMarkThreadRead={props.onMarkThreadRead} onMarkThreadsRead={props.onMarkThreadsRead}
            onFlash={props.onFlash}
          />
        )}
      </div>

      <SidebarBottomDock
        user={user} activeHost={activeHost} uiMode={uiMode} isSimple={isSimple}
        enabledSkillsCount={enabledSkillsCount} userInitial={userInitial}
        onOpenSkills={() => user && props.onOpenSkillsModal()}
        onOpenMemorySync={props.onOpenMemorySync} onOpenSchedules={props.onOpenSchedules}
        onOpenChannels={props.onOpenChannels} onChangeUIMode={props.onChangeUIMode}
        onOpenAccount={() => user && props.onOpenAccountModal()}
        onOpenShortcuts={props.onOpenShortcuts}
      />
    </aside>
  );
}
