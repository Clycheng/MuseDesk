import { isEmptyDmConversation } from '@/features/chat/chatHelpers';
import { WorkspaceSidebar } from '@/features/sidebar/WorkspaceSidebar';
import { WorkspaceMainColumn } from '@/features/workspace/WorkspaceMainColumn';
import { WorkspaceModalsHost } from '@/features/workspace/WorkspaceModalsHost';
import { useChatFeedScrollAndJump } from '@/features/workspace/useChatFeedScrollAndJump';
import { useWorkspaceAttentionEffects } from '@/features/workspace/useWorkspaceAttentionEffects';
import { useWorkspaceChatActions } from '@/features/workspace/useWorkspaceChatActions';
import { useWorkspaceModalsAndNav } from '@/features/workspace/useWorkspaceModalsAndNav';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { useMobileViewport } from '@/lib/useMobileViewport';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

export { isEmptyDmConversation };

export function WorkspacePage() {
  const { pick, locale } = useT();
  const { keyboardOpen } = useMobileViewport();
  const {
    user, hosts, activeHostId, agents, threads, activeThreadId, workspaces,
    selectedWorkspaceId, archiveStats, readState, notifyLevel, pendingJump,
    selectHost, selectThread, selectWorkspace, flash, sendMessage, answerPermission,
    sendWorkflowAction, listArchive, closeLocalImage, closeLocalFile, clearLocalImageCache,
    markThreadRead, markThreadsRead, setViewerReadingState, clearPendingJump,
  } = useWorkspaceStore();

  const nav = useWorkspaceModalsAndNav();

  const attention = useWorkspaceAttentionEffects({
    user,
    activeHost: nav.activeHost,
    activeThread: nav.activeThread,
    hostThreads: nav.hostThreads,
    hostGroups: nav.hostGroups,
    filteredAgents: nav.filteredAgents,
    threads,
    workspaces,
    selectedWorkspaceId,
    readState,
    notifyLevel,
    isSimple: nav.isSimple,
    sidebarFilter: nav.sidebarFilter,
    locale,
    pick,
    agentById: nav.agentById,
  });

  const scroll = useChatFeedScrollAndJump({
    activeThread: nav.activeThread,
    activeThreadId,
    activeThreadAttention: attention.activeThreadAttention,
    attentionSummaryRef: attention.attentionSummaryRef,
    threads,
    workspaces,
    selectedWorkspaceId,
    isSimple: nav.isSimple,
    simpleTab: nav.simpleTab,
    pendingJump,
    selectWorkspace,
    selectThread,
    markThreadRead,
    setViewerReadingState,
    clearPendingJump,
    setSimpleTab: nav.setSimpleTab,
    setTalentStudioOpen: nav.setTalentStudioOpen,
    setSbOpen: nav.setSbOpen,
    setHighlightedStepId: nav.setHighlightedStepId,
  });

  const chat = useWorkspaceChatActions({
    activeHost: nav.activeHost,
    activeThread: nav.activeThread,
    activeThreadId,
    activeDmAgent: nav.activeDmAgent,
    activeDmOnline: nav.activeDmOnline,
    canDirectSendExample: nav.canDirectSendExample,
    topbarWorkspace: nav.topbarWorkspace,
    agents,
    isSimple: nav.isSimple,
    pick,
    flash,
    sendMessage,
    answerPermission,
    sendWorkflowAction,
    listArchive,
    closeLocalFile,
    closeLocalImage,
    clearLocalImageCache,
    setMediaOpen: nav.setMediaOpen,
    workflowPromptMode: nav.workflowPromptMode,
    setWorkflowPromptMode: nav.setWorkflowPromptMode,
    feedRef: scroll.feedRef,
    autoFollowRef: scroll.autoFollowRef,
    setSessionDividerAnchor: scroll.setSessionDividerAnchor,
    setShowScrollBottom: scroll.setShowScrollBottom,
    scrollToBottom: scroll.scrollToBottom,
  });

  const onChangeUIMode = (nextMode: UIMode) => {
    nav.handleChangeUIMode(nextMode, () => chat.setCiteOpen(false));
  };

  return (
    <div
      className="relative grid h-[var(--app-vh,100dvh)] grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden bg-[var(--bg)] text-[var(--ink)] md:grid-cols-[300px_minmax(0,1fr)]"
      onClick={() => {
        nav.setPlusOpen(false);
        nav.setHostMenuOpen(false);
        nav.setMobileMoreOpen(false);
        chat.setMentionOpen(false);
        chat.setCiteOpen(false);
      }}
    >
      {/* Ambient Light */}
      <div
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(38% 34% at 18% 12%, rgba(0,113,227,0.12), transparent 70%), radial-gradient(34% 30% at 86% 88%, rgba(175,82,222,0.10), transparent 70%)',
        }}
        aria-hidden="true"
      />

      {/* Mobile Scrim */}
      {nav.sbOpen && (
        <div
          onClick={() => nav.setSbOpen(false)}
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-xs md:hidden"
        />
      )}

      {/* Sidebar */}
      <WorkspaceSidebar
        sbOpen={nav.sbOpen}
        user={user}
        hosts={hosts}
        activeHost={nav.activeHost}
        activeHostId={activeHostId}
        activeThreadId={activeThreadId}
        isSimple={nav.isSimple}
        uiMode={nav.uiMode}
        simpleTab={nav.simpleTab}
        sidebarFilter={nav.sidebarFilter}
        hostMenuOpen={nav.hostMenuOpen}
        plusOpen={nav.plusOpen}
        search={nav.search}
        workspaces={workspaces}
        namedWorkspaces={nav.namedWorkspaces}
        selectedWorkspaceId={selectedWorkspaceId}
        archiveStats={archiveStats}
        attentionSummary={attention.attentionSummary}
        otherWorkspacesAttention={attention.otherWorkspacesAttention}
        scopedNeedsMeStats={attention.scopedNeedsMeStats}
        hostBadgeLevel={attention.hostBadgeLevel}
        aggregateBadgeToneClass={attention.aggregateBadgeToneClass}
        simpleMixedChats={attention.simpleMixedChats}
        hostGroups={nav.hostGroups}
        filteredAgents={nav.filteredAgents}
        sortedGeekGroups={attention.sortedGeekGroups}
        sortedGeekAgents={attention.sortedGeekAgents}
        enabledSkillsCount={nav.enabledSkillsCount}
        userInitial={nav.userInitial}
        agentById={nav.agentById}
        dmOf={nav.dmOf}
        lastText={attention.lastText}
        dmPreviewText={attention.dmPreviewText}
        formatShortTime={attention.formatShortTimeLabel}
        onCloseSidebar={() => nav.setSbOpen(false)}
        onToggleHostMenu={() => { nav.setHostMenuOpen((v) => !v); nav.setPlusOpen(false); }}
        onCloseHostMenu={() => nav.setHostMenuOpen(false)}
        onTogglePlusMenu={() => { nav.setPlusOpen((v) => !v); nav.setHostMenuOpen(false); }}
        onClosePlusMenu={() => nav.setPlusOpen(false)}
        onSelectHost={selectHost}
        onSelectThread={(tid) => { nav.setTalentStudioOpen(false); selectThread(tid); }}
        onSelectWorkspace={selectWorkspace}
        onSetSearch={nav.setSearch}
        onSetSimpleTab={nav.setSimpleTab}
        onChangeFilter={nav.setSidebarFilter}
        onChangeUIMode={onChangeUIMode}
        onMarkThreadRead={markThreadRead}
        onMarkThreadsRead={markThreadsRead}
        onFlash={flash}
        onOpenWizard={() => nav.setWizardModal(true)}
        onOpenHostDetail={() => nav.setHostModal(true)}
        onOpenHireFlow={nav.openHireFlow}
        onOpenGroupModal={() => nav.setGroupModal(true)}
        onOpenArchiveModal={() => nav.setArchiveModal(true)}
        onOpenSkillsModal={() => nav.setSkillsModal(true)}
        onOpenMemorySync={() => nav.setMemorySyncOpen(true)}
        onOpenSchedules={() => nav.setSchedulesOpen(true)}
        onOpenChannels={() => nav.setChannelsOpen(true)}
        onOpenAccountModal={() => nav.setAccountModal(true)}
        onOpenAgentProfile={(dmThreadId) => {
          nav.setTalentStudioOpen(false);
          selectThread(dmThreadId);
          nav.setSbOpen(false);
          nav.openSettingsDrawer(false);
        }}
        onOpenCommandPalette={() => nav.setCmdPaletteOpen(true)}
        onOpenShortcuts={() => nav.setShortcutsModal(true)}
      />

      <WorkspaceMainColumn
        nav={nav}
        attention={attention}
        scroll={scroll}
        chat={chat}
        keyboardOpen={keyboardOpen}
        onChangeUIMode={onChangeUIMode}
      />

      <WorkspaceModalsHost
        nav={nav}
        attention={attention}
        chat={chat}
        onChangeUIMode={onChangeUIMode}
      />
    </div>
  );
}
