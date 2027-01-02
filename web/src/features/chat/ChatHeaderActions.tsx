import { Link } from 'react-router-dom';
import type { NotifyLevel } from '@musedesk/core';
import { ContextHealthPill } from '@/components/ContextHealthPill';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { LowDiskAlertPill } from '@/components/LowDiskAlertPill';
import { NotificationBell } from '@/components/NotificationBell';
import { WorkspaceIsolationBar } from '@/components/WorkspaceIsolationBar';
import { ChatHeaderOverflowMenu } from '@/features/chat/ChatHeaderOverflowMenu';
import { WorkspaceToolsMenu } from '@/features/workspace/WorkspaceToolsMenu';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, ThreadMemoryState, User, WorkspaceInfo } from '@/types/musedesk';
import { resolveChatHeaderVisibility, resolveWorkspaceEngineOptions } from './chatHeaderActionsModel';
import { ChatHeaderQuickButtons } from './ChatHeaderQuickButtons';

export interface ChatHeaderActionsProps {
  user: User | null;
  activeHost: Host | null;
  activeThread: Thread | null;
  agents: Agent[];
  threads: Thread[];
  wsStatus?: WsConnectionStatus;
  workspaces: WorkspaceInfo[];
  topbarWorkspace: WorkspaceInfo | null;
  activeMemory: ThreadMemoryState | undefined;
  activeHandoffLoading: boolean;
  activeGenesis: GenesisSessionView | undefined;
  showGenesisFloatingPill: boolean;
  uiMode: UIMode;
  isSimple: boolean;
  notifyLevel: NotifyLevel;
  attentionSummary: { tier1Total: number; unreadTotal: number; replyNeededCount: number };
  visibleDocsCount: number;
  showGitDiffEntry: boolean;
  memPct: number;
  memBadgeClass: string;
  mobileMoreOpen: boolean;
  setMobileMoreOpen: (fn: boolean | ((v: boolean) => boolean)) => void;
  onOpenSettingsOrHost: () => void;
  onChangeUIMode: (mode: UIMode) => void;
  onChangeNotifyLevel: (level: NotifyLevel) => void;
  onMarkAllRead: () => void;
  onOpenGenesis: () => void;
  onUpdateWorkspace: (payload: {
    workspaceId: string; name?: string; allowedRoots: string[]; defaultEngine: string;
    gitAuthorName: string; gitAuthorEmail: string; accentColor: string;
  }) => void;
  onCreateWorkspace: (payload: CreateWorkspaceInput) => void | Promise<CreateWorkspaceResult>;
  onCopyWorkspaceStyle: (payload: {
    sourceWorkspaceId: string; targetWorkspaceId: string; targetThreadId?: string;
  }) => void;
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

export function ChatHeaderActions(props: ChatHeaderActionsProps) {
  const { pick } = useT();
  const {
    user, activeHost, activeThread, workspaces, topbarWorkspace, activeMemory,
    activeHandoffLoading, activeGenesis, showGenesisFloatingPill, uiMode, isSimple,
    notifyLevel, attentionSummary, visibleDocsCount, showGitDiffEntry,
    memPct, memBadgeClass, mobileMoreOpen, setMobileMoreOpen,
  } = props;
  const vis = resolveChatHeaderVisibility({
    user, activeHost, activeThread, activeGenesis, showGenesisFloatingPill, isSimple, showGitDiffEntry,
  });
  const workspaceEngines = resolveWorkspaceEngineOptions(activeHost);

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {vis.showNotificationBell && (
        <NotificationBell
          notifyLevel={notifyLevel} onChangeLevel={props.onChangeNotifyLevel}
          unreadTotal={attentionSummary.unreadTotal} tier1Total={attentionSummary.tier1Total}
          replyNeededCount={attentionSummary.replyNeededCount} onMarkAllRead={props.onMarkAllRead}
        />
      )}
      {vis.showLowDiskAlert && activeHost && (
        <LowDiskAlertPill host={activeHost} wsStatus={props.wsStatus} onOpenHostMaintenance={props.onOpenHostMaintenance} />
      )}
      {vis.showGenesisPill && activeGenesis && (
        <GenesisFloatingPill session={activeGenesis} placement="header" onOpen={props.onOpenGenesis} />
      )}

      {vis.showLanguageSwitcher && (
        <div className={vis.languageWrapperClass}>
          <LanguageSwitcher iconOnly />
        </div>
      )}

      {vis.showDemoLink && (
        <Link
          to="/demo"
          className="inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap hover:bg-[var(--fill-strong)]"
        >
          {pick('体验演示', 'Live Demo')}
        </Link>
      )}

      {vis.showWorkspaceIsolationBar && (
        <WorkspaceIsolationBar
          activeWorkspace={topbarWorkspace} workspaces={workspaces} engines={workspaceEngines}
          isIsolatedTenant={vis.isIsolatedTenant} onUpdateWorkspace={props.onUpdateWorkspace}
          onCreateWorkspace={props.onCreateWorkspace} onCopyWorkspaceStyle={props.onCopyWorkspaceStyle}
        />
      )}

      {vis.showWorkspaceTools && activeHost && (
        <WorkspaceToolsMenu
          host={activeHost} activeThread={activeThread} wsStatus={props.wsStatus}
          topbarWorkspace={topbarWorkspace} workspaces={workspaces} agents={props.agents} threads={props.threads}
        />
      )}

      {vis.showContextHealth && (
        <div className="hidden shrink-0 sm:block">
          <ContextHealthPill
            health={activeMemory?.health} onClick={props.onOpenMemory}
            onQuickHandoff={props.onQuickHandoff} handoffLoading={activeHandoffLoading}
          />
        </div>
      )}

      <ChatHeaderQuickButtons
        showSearchButton={Boolean(activeThread)} searchOpen={props.searchOpen} onToggleSearch={props.onToggleSearch}
        starredOpen={props.starredOpen} starredCount={props.starredCount} onToggleStarred={props.onToggleStarred}
        notesOpen={props.notesOpen} hasNote={props.hasNote} onToggleNotes={props.onToggleNotes}
        showFilesButton={vis.showFilesButton} showDocsButton={vis.showDocsButton}
        showDiffButton={vis.showDiffButton} visibleDocsCount={visibleDocsCount}
        diffChangesCount={activeThread?.changes ?? 0}
        onOpenFiles={props.onOpenFiles} onOpenDocs={props.onOpenDocs} onOpenDiff={props.onOpenDiff}
      />

      {vis.showOverflowMenu && (
        <ChatHeaderOverflowMenu
          activeThread={activeThread} agents={props.agents} isSimple={isSimple} isSharedMember={vis.isSharedMember}
          isNonOwner={vis.isNonOwner} uiMode={uiMode} visibleDocsCount={visibleDocsCount}
          showGitDiffEntry={showGitDiffEntry} activeMemory={activeMemory} memPct={memPct}
          memBadgeClass={memBadgeClass} mobileMoreOpen={mobileMoreOpen} setMobileMoreOpen={setMobileMoreOpen}
          onOpenSettingsOrHost={props.onOpenSettingsOrHost} onOpenFiles={props.onOpenFiles}
          onOpenDocs={props.onOpenDocs} onOpenMemory={props.onOpenMemory}
          onOpenDiff={props.onOpenDiff} onChangeUIMode={props.onChangeUIMode}
        />
      )}
    </div>
  );
}
