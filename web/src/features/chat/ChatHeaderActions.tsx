import { Link } from 'react-router-dom';
import { BookOpen, FileDiff, FolderOpen } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { NotifyLevel } from '@musedesk/core';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { ContextHealthPill } from '@/components/ContextHealthPill';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { LowDiskAlertPill } from '@/components/LowDiskAlertPill';
import { NotificationBell } from '@/components/NotificationBell';
import { WorkspaceIsolationBar } from '@/components/WorkspaceIsolationBar';
import { ChatHeaderOverflowMenu } from '@/features/chat/ChatHeaderOverflowMenu';
import { TeamCenterTrigger } from '@/features/team/TeamCenterTrigger';
import { isIsolatedTenantHost, isNonOwnerHost, isSharedScopeMemberHost } from '@/features/team/teamApi';
import { getCustomApiEngines } from '@/lib/constants';
import { WorkspaceToolsMenu } from '@/features/workspace/WorkspaceToolsMenu';
import type { WsConnectionStatus } from '@/lib/ws';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { Agent, Host, Thread, ThreadMemoryState, User, WorkspaceInfo } from '@/types/musedesk';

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
  attentionSummary: {
    tier1Total: number;
    unreadTotal: number;
    replyNeededCount: number;
  };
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

export function ChatHeaderActions(props: ChatHeaderActionsProps) {
  const { t, pick } = useT();
  const {
    user,
    activeHost,
    activeThread,
    workspaces,
    topbarWorkspace,
    activeMemory,
    activeHandoffLoading,
    activeGenesis,
    showGenesisFloatingPill,
    uiMode,
    isSimple,
    notifyLevel,
    attentionSummary,
    visibleDocsCount,
    showGitDiffEntry,
    memPct,
    memBadgeClass,
    mobileMoreOpen,
    setMobileMoreOpen,
  } = props;
  const isSharedMember = isSharedScopeMemberHost(activeHost);
  const isNonOwner = isNonOwnerHost(activeHost);
  const isIsolatedTenant = isIsolatedTenantHost(activeHost);
  const workspaceEngines = activeHost
    ? isIsolatedTenant
      ? getCustomApiEngines(activeHost).map((ce) => ({ id: ce.engine, label: ce.displayName || ce.engine }))
      : Object.entries(activeHost.engines).map(([id, e]) => ({ id, label: e.displayName || id }))
    : [];

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {user && activeHost && (
        <NotificationBell
          notifyLevel={notifyLevel}
          onChangeLevel={props.onChangeNotifyLevel}
          unreadTotal={attentionSummary.unreadTotal}
          tier1Total={attentionSummary.tier1Total}
          replyNeededCount={attentionSummary.replyNeededCount}
          onMarkAllRead={props.onMarkAllRead}
        />
      )}
      {user && activeHost && !isNonOwner && (
        <LowDiskAlertPill
          host={activeHost}
          wsStatus={props.wsStatus}
          onOpenHostMaintenance={props.onOpenHostMaintenance}
        />
      )}
      {showGenesisFloatingPill && activeGenesis && activeHost && (
        <GenesisFloatingPill session={activeGenesis} placement="header" onOpen={props.onOpenGenesis} />
      )}

      <div className={activeHost ? 'hidden shrink-0 lg:block' : 'shrink-0'}>
        <LanguageSwitcher iconOnly />
      </div>

      {(!user || !activeHost) && (
        <Link
          to="/demo"
          className="inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap hover:bg-[var(--fill-strong)]"
        >
          {pick('体验演示', 'Live Demo')}
        </Link>
      )}

      {activeHost && !isSharedMember && (
        <WorkspaceIsolationBar
          activeWorkspace={topbarWorkspace}
          workspaces={workspaces}
          engines={workspaceEngines}
          isIsolatedTenant={isIsolatedTenant}
          onUpdateWorkspace={props.onUpdateWorkspace}
          onCreateWorkspace={props.onCreateWorkspace}
          onCopyWorkspaceStyle={props.onCopyWorkspaceStyle}
        />
      )}

      {activeHost && !isNonOwner && (
        <TeamCenterTrigger
          host={activeHost}
          activeThread={activeThread}
          wsStatus={props.wsStatus}
          topbarWorkspace={topbarWorkspace}
          workspaces={workspaces}
          agents={props.agents}
          threads={props.threads}
        />
      )}

      {activeHost && !isSharedMember && (
        <WorkspaceToolsMenu
          host={activeHost}
          activeThread={activeThread}
          wsStatus={props.wsStatus}
          topbarWorkspace={topbarWorkspace}
          workspaces={workspaces}
          agents={props.agents}
          threads={props.threads}
        />
      )}

      {!isSimple && activeHost && !isSharedMember && activeThread && (
        <div className="hidden shrink-0 sm:block">
          <ContextHealthPill
            health={activeMemory?.health}
            onClick={props.onOpenMemory}
            onQuickHandoff={props.onQuickHandoff}
            handoffLoading={activeHandoffLoading}
          />
        </div>
      )}

      {activeHost && !isSharedMember && (
        <button
          type="button"
          data-testid="topbar-workspace-files-btn"
          onClick={props.onOpenFiles}
          title={pick(
            '工作区文件：浏览、上传并引用电脑上的文件（云端不落盘）',
            'Workspace Files: browse, upload, and cite local files (zero cloud storage)',
          )}
          aria-label={pick('工作区文件', 'Workspace Files')}
          className="hidden h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-0 text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex xl:w-auto xl:px-2.5"
        >
          <FolderOpen size={14} className="shrink-0 text-sky-500" />
          <span className="hidden xl:inline">{pick('文件', 'Files')}</span>
        </button>
      )}

      {activeHost && (
        <button
          type="button"
          onClick={props.onOpenDocs}
          title={t('wb.docs')}
          aria-label={t('wb.docs')}
          className={`hidden h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex ${
            visibleDocsCount > 0 ? 'px-2 xl:px-2.5' : 'w-8 px-0 xl:w-auto xl:px-2.5'
          }`}
        >
          <BookOpen size={14} className="shrink-0 text-[var(--accent)]" />
          <span className="hidden xl:inline">{t('wb.docs')}</span>
          {visibleDocsCount > 0 && (
            <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] px-1 text-[10.5px] font-semibold text-[var(--accent)]">
              {visibleDocsCount}
            </span>
          )}
        </button>
      )}

      {showGitDiffEntry && !isNonOwner && activeThread && (
        <button
          type="button"
          data-testid="topbar-diff-btn"
          onClick={props.onOpenDiff}
          title={pick('查看代码改动', 'View code changes')}
          aria-label={pick('改动', 'Changes')}
          className={`hidden h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex ${
            activeThread.changes > 0 ? 'px-2 xl:px-2.5' : 'w-8 px-0 xl:w-auto xl:px-2.5'
          }`}
        >
          <FileDiff size={14} className="shrink-0 text-[#34c759]" />
          <span className="hidden xl:inline">{pick('改动', 'Diff')}</span>
          {activeThread.changes > 0 && (
            <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold text-white">
              {activeThread.changes}
            </span>
          )}
        </button>
      )}

      {activeHost && (
        <ChatHeaderOverflowMenu
          activeThread={activeThread}
          isSimple={isSimple}
          isSharedMember={isSharedMember}
          isNonOwner={isNonOwner}
          uiMode={uiMode}
          visibleDocsCount={visibleDocsCount}
          showGitDiffEntry={showGitDiffEntry}
          activeMemory={activeMemory}
          memPct={memPct}
          memBadgeClass={memBadgeClass}
          mobileMoreOpen={mobileMoreOpen}
          setMobileMoreOpen={setMobileMoreOpen}
          onOpenSettingsOrHost={props.onOpenSettingsOrHost}
          onOpenFiles={props.onOpenFiles}
          onOpenDocs={props.onOpenDocs}
          onOpenMemory={props.onOpenMemory}
          onOpenDiff={props.onOpenDiff}
          onChangeUIMode={props.onChangeUIMode}
        />
      )}
    </div>
  );
}
