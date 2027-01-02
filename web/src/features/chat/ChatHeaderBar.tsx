import { Menu } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useRegisterMobileSidebarOpener } from '@/lib/useMobileEdgeSwipe';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import { formatBadgeCount, type AttentionKind, type NotifyLevel, type ThreadAttentionInfo } from '@musedesk/core';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { ChatHeaderActions } from '@/features/chat/ChatHeaderActions';
import { ChatHeaderIdentity } from '@/features/chat/ChatHeaderIdentity';
import { ChatHeaderStatusSlot } from '@/features/chat/ChatHeaderStatusSlot';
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
    workspaceId: string; name?: string; allowedRoots: string[]; defaultEngine: string;
    gitAuthorName: string; gitAuthorEmail: string; accentColor: string;
  }) => void;
  onCreateWorkspace: (payload: CreateWorkspaceInput) => void | Promise<CreateWorkspaceResult>;
  onCopyWorkspaceStyle: (payload: { sourceWorkspaceId: string; targetWorkspaceId: string; targetThreadId?: string }) => void;
  onOpenMemory: () => void;
  onQuickHandoff: () => void;
  onOpenFiles: () => void;
  onOpenDocs: () => void;
  onOpenDiff: () => void;
  onOpenHostMaintenance?: () => void;
  searchOpen?: boolean;
  onToggleSearch?: () => void;
  starredOpen?: boolean;
  starredCount?: number;
  onToggleStarred?: () => void;
  notesOpen?: boolean;
  hasNote?: boolean;
  onToggleNotes?: () => void;
}

export function ChatHeaderBar(props: ChatHeaderBarProps) {
  const { pick } = useT();
  useRegisterMobileSidebarOpener(props.onOpenSidebar);

  return (
    <>
      <header className="safe-pt relative z-30 flex min-h-16 shrink-0 items-center gap-2 border-b border-[var(--sep)] bg-[var(--surface)] px-3 backdrop-blur-2xl sm:gap-3 sm:px-5">
        <div className="flex min-w-[116px] flex-1 items-center gap-2.5">
          <button
            type="button"
            data-testid="mobile-sidebar-menu-btn"
            onClick={props.onOpenSidebar}
            className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] md:hidden"
            aria-label={pick('打开列表', 'Open sidebar')}
          >
            <Menu size={16} />
            {props.user && props.activeHost && props.attentionSummary.aggregateBadgeCount > 0 && (
              <span
                data-testid="mobile-sidebar-badge"
                data-badge-level={props.hostBadgeLevel}
                className={`absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-bold tabular-nums ring-2 ring-[var(--surface-solid)] ${props.aggregateBadgeToneClass}`}
              >
                {formatBadgeCount(props.attentionSummary.aggregateBadgeCount)}
              </span>
            )}
          </button>

          <ChatHeaderIdentity
            user={props.user} activeHost={props.activeHost} activeThread={props.activeThread}
            isSimple={props.isSimple} agentById={props.agentById} onOpenSettingsDrawer={props.onOpenSettingsDrawer}
          />
        </div>

        <ChatHeaderStatusSlot
          authenticated={Boolean(props.user)} activeHost={props.activeHost} agents={props.agents}
          threads={props.threads} flashText={props.flashText} wsStatus={props.wsStatus}
          probingEngines={props.probingEngines} isSimple={props.isSimple}
          tier1Total={props.attentionSummary.tier1Total} tier1Items={props.attentionSummary.tier1Items}
          onJumpToAttention={props.onJumpToAttention} onOpenWizard={props.onOpenWizard}
          onOpenHostDetail={props.onOpenHostDetail} onOpenEngines={props.onOpenEngines}
          onRefreshQuota={props.onRefreshQuota} onSelectThread={props.onSelectThread}
          onFlashOfflineSimple={props.onFlashOfflineSimple} onSwitchToGeek={() => props.onChangeUIMode('geek')}
        />

        <ChatHeaderActions
          user={props.user} activeHost={props.activeHost} activeThread={props.activeThread}
          agents={props.agents} threads={props.threads} wsStatus={props.wsStatus}
          workspaces={props.workspaces} topbarWorkspace={props.topbarWorkspace}
          activeMemory={props.activeMemory} activeHandoffLoading={props.activeHandoffLoading}
          activeGenesis={props.activeGenesis} showGenesisFloatingPill={props.showGenesisFloatingPill}
          uiMode={props.uiMode} isSimple={props.isSimple} notifyLevel={props.notifyLevel}
          attentionSummary={props.attentionSummary} visibleDocsCount={props.visibleDocsCount}
          showGitDiffEntry={props.showGitDiffEntry} memPct={props.memPct} memBadgeClass={props.memBadgeClass}
          mobileMoreOpen={props.mobileMoreOpen} setMobileMoreOpen={props.setMobileMoreOpen}
          onOpenSettingsOrHost={props.onOpenSettingsOrHost} onChangeUIMode={props.onChangeUIMode}
          onChangeNotifyLevel={props.onChangeNotifyLevel} onMarkAllRead={props.onMarkAllRead}
          onOpenGenesis={props.onOpenGenesis} onUpdateWorkspace={props.onUpdateWorkspace}
          onCreateWorkspace={props.onCreateWorkspace} onCopyWorkspaceStyle={props.onCopyWorkspaceStyle}
          onOpenMemory={props.onOpenMemory} onQuickHandoff={props.onQuickHandoff}
          onOpenFiles={props.onOpenFiles} onOpenDocs={props.onOpenDocs}
          onOpenDiff={props.onOpenDiff} onOpenHostMaintenance={props.onOpenHostMaintenance}
          searchOpen={props.searchOpen} onToggleSearch={props.onToggleSearch}
          starredOpen={props.starredOpen} starredCount={props.starredCount} onToggleStarred={props.onToggleStarred}
          notesOpen={props.notesOpen} hasNote={props.hasNote} onToggleNotes={props.onToggleNotes}
        />
      </header>
      {props.user && props.activeHost && (
        <MobileAttentionBar
          tier1Total={props.attentionSummary.tier1Total} tier1Items={props.attentionSummary.tier1Items}
          activeThreadId={props.activeThread?.id ?? null} onJumpToAttention={props.onJumpToAttention}
        />
      )}
    </>
  );
}
