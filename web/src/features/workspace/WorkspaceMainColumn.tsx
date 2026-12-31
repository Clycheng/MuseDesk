import { useEffect, useRef } from 'react';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { NodeUpgradeBanner } from '@/components/NodeUpgradeBanner';
import { WorkflowPipelineBar } from '@/components/WorkflowPipelineBar';
import { ChatHeaderBar } from '@/features/chat/ChatHeaderBar';
import { ChatComposer } from '@/features/composer/ChatComposer';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { ChatFeedScrollAndJumpState } from './useChatFeedScrollAndJump';
import type { WorkspaceAttentionState } from './useWorkspaceAttentionEffects';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';
import { START_CMD, WorkspaceMainFeedStage } from './WorkspaceMainFeedStage';

const COPIED_START_RESET_MS = 1800;

export type CopiedStartTimerRef = { current: ReturnType<typeof setTimeout> | null };

export function clearCopiedStartTimer(timerRef: CopiedStartTimerRef) {
  if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
}

export function scheduleCopiedStartReset(timerRef: CopiedStartTimerRef, setCopiedStart: (value: boolean) => void, delayMs = COPIED_START_RESET_MS) {
  clearCopiedStartTimer(timerRef);
  setCopiedStart(true);
  timerRef.current = setTimeout(() => { timerRef.current = null; setCopiedStart(false); }, delayMs);
}

export interface WorkspaceMainColumnProps {
  nav: WorkspaceModalsAndNavState;
  attention: WorkspaceAttentionState;
  scroll: ChatFeedScrollAndJumpState;
  chat: WorkspaceChatActionsState;
  keyboardOpen: boolean;
  onChangeUIMode: (nextMode: UIMode) => void;
}

export function WorkspaceMainColumn({ nav, attention, scroll, chat, keyboardOpen, onChangeUIMode }: WorkspaceMainColumnProps) {
  const { pick } = useT();
  const copiedStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearCopiedStartTimer(copiedStartTimerRef), []);
  const {
    user, agents, threads, flashText, wsStatus, probingEngines, workspaces, archiveSessions,
    queuedMessages, notifyLevel, selectThread, flash, removeQueuedMessage, clearThreadQueue,
    steerThreadNow, switchAgentEngine, setAgentPermission, setWorkflowGateMode, interruptThread,
    requestDiff, refreshQuotas, listLocalDir, fetchThreadMemory, updateWorkspaceConfig,
    createWorkspace, copyWorkspaceStyle, triggerContextHandoff, triggerNodeUpgrade,
    dismissNodeUpgrade, clearNodeUpgradeState, setGenesisMinimized, setNotifyLevel, markAllThreadsRead,
  } = useWorkspaceStore();

  const { activeHost, activeThread } = nav;
  const isNonOwner = isNonOwnerHost(activeHost);

  return (
    <main className="relative z-10 flex min-h-0 min-w-0 flex-col">
      <ChatHeaderBar
        user={user} activeHost={activeHost} activeThread={activeThread} agents={agents} threads={threads}
        workspaces={workspaces} topbarWorkspace={nav.topbarWorkspace} activeMemory={nav.activeMemory}
        activeHandoffLoading={Boolean(nav.activeHandoffLoading)} activeGenesis={nav.activeGenesis}
        showGenesisFloatingPill={nav.showGenesisFloatingPill} flashText={flashText} wsStatus={wsStatus}
        probingEngines={probingEngines} uiMode={nav.uiMode} isSimple={nav.isSimple} notifyLevel={notifyLevel}
        attentionSummary={attention.attentionSummary} hostBadgeLevel={attention.hostBadgeLevel}
        aggregateBadgeToneClass={attention.aggregateBadgeToneClass} visibleDocsCount={nav.visibleDocsCount}
        showGitDiffEntry={nav.showGitDiffEntry} memPct={nav.memPct} memBadgeClass={nav.memBadgeClass}
        mobileMoreOpen={nav.mobileMoreOpen} setMobileMoreOpen={nav.setMobileMoreOpen} agentById={nav.agentById}
        onOpenSidebar={() => nav.setSbOpen(true)}
        onOpenSettingsDrawer={() => nav.openSettingsDrawer(false)}
        onOpenSettingsOrHost={() => {
          if (activeThread) nav.openSettingsDrawer(false);
          else if (activeHost && !isNonOwner) nav.openHostDetail('default');
        }}
        onJumpToAttention={scroll.jumpToAttentionTarget}
        onOpenWizard={() => nav.setWizardModal(true)}
        onOpenHostDetail={() => { if (!isNonOwner) nav.openHostDetail('default'); }}
        onOpenHostMaintenance={() => { if (!isNonOwner) nav.openHostDetail('maintenance'); }}
        onOpenEngines={() => { if (!isNonOwner) nav.setEnginesModal(true); }}
        onRefreshQuota={refreshQuotas}
        onSelectThread={(tid) => { nav.setTalentStudioOpen(false); selectThread(tid); }}
        onFlashOfflineSimple={() =>
          flash(pick('当前电脑离线，请检查电脑上的 MuseDesk 连接状态。', 'Computer is offline. Check the MuseDesk connection on your computer.'))
        }
        onChangeUIMode={onChangeUIMode}
        onChangeNotifyLevel={setNotifyLevel}
        onMarkAllRead={markAllThreadsRead}
        onOpenGenesis={() => {
          if (activeHost) setGenesisMinimized(activeHost.id, false);
          nav.setTalentStudioOpen(true);
        }}
        onUpdateWorkspace={updateWorkspaceConfig}
        onCreateWorkspace={createWorkspace}
        onCopyWorkspaceStyle={copyWorkspaceStyle}
        onOpenMemory={() => { if (activeThread) fetchThreadMemory(activeThread.id); nav.setShowMemory(true); }}
        onQuickHandoff={() => { if (activeThread) triggerContextHandoff(activeThread.id); }}
        onOpenFiles={() => { nav.setMediaOpen(true); listLocalDir('', activeThread?.workspace || ''); }}
        onOpenDocs={() => nav.setDocsOpen(true)}
        onOpenDiff={() => { if (activeThread) { requestDiff(activeThread.id); nav.setDiffOpen(true); } }}
      />

      {user && activeHost && !isNonOwner && (
        <NodeUpgradeBanner
          host={activeHost} uiMode={nav.uiMode} target={nav.activeUpgradeTarget}
          upgradeState={nav.activeUpgradeState} dismissed={nav.activeUpgradeDismissed}
          onTriggerUpgrade={() => triggerNodeUpgrade(activeHost.id)}
          onDismiss={() => {
            if (nav.activeUpgradeTarget) dismissNodeUpgrade(activeHost.id, nav.activeUpgradeTarget.targetVersion);
          }}
          onOpenManualUpdate={() => nav.setWizardModal(true)}
          onClearState={() => clearNodeUpgradeState(activeHost.id)}
        />
      )}

      {nav.showGenesisFloatingPill && nav.activeGenesis && activeHost && (
        <GenesisFloatingPill
          session={nav.activeGenesis}
          placement="mobile-bar"
          onOpen={() => {
            setGenesisMinimized(activeHost.id, false);
            nav.setTalentStudioOpen(true);
          }}
        />
      )}

      {activeThread?.type === 'group' && activeThread.workflow && (
        <WorkflowPipelineBar
          workflow={activeThread.workflow}
          agents={agents}
          onJumpToStep={scroll.handleJumpToWorkflowStep}
          onToggleGateMode={(nextMode) => setWorkflowGateMode(activeThread.id, nextMode)}
        />
      )}

      <div
        ref={scroll.feedRef}
        onScroll={scroll.handleFeedScroll}
        onWheel={() => { scroll.smoothScrollSuppressUntilRef.current = 0; }}
        onTouchStart={() => { scroll.smoothScrollSuppressUntilRef.current = 0; }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-6 pb-5 sm:px-6"
      >
        <div
          ref={scroll.feedInnerRef}
          className={`mx-auto flex w-full flex-col gap-3.5 ${nav.isEmbeddedTalentStudio ? 'max-w-[840px]' : 'max-w-[780px]'}`}
        >
          <WorkspaceMainFeedStage
            nav={nav} scroll={scroll} chat={chat} onChangeUIMode={onChangeUIMode}
            onCopyStart={() => {
              navigator.clipboard?.writeText(START_CMD).catch(() => {});
              scheduleCopiedStartReset(copiedStartTimerRef, nav.setCopiedStart);
            }}
          />
        </div>
      </div>

      {activeHost && activeThread && (
        <ChatComposer
          activeHost={activeHost} activeThread={activeThread} isSimple={nav.isSimple} keyboardOpen={keyboardOpen}
          input={chat.input} setInput={chat.setInput} dragActive={chat.dragActive} setDragActive={chat.setDragActive}
          showScrollBottom={scroll.showScrollBottom} activeThreadUnreadCount={attention.activeThreadUnreadCount} scrollToBottom={scroll.scrollToBottom}
          textareaRef={chat.textareaRef} fileInputRef={chat.fileInputRef}
          composerEngineMenuRef={nav.composerEngineMenuRef} composerEngineMenuOpen={nav.composerEngineMenuOpen} setComposerEngineMenuOpen={nav.setComposerEngineMenuOpen}
          mentionOpen={chat.mentionOpen} setMentionOpen={chat.setMentionOpen} mentionQuery={chat.mentionQuery} setMentionQuery={chat.setMentionQuery}
          mentionIndex={chat.mentionIndex} setMentionIndex={chat.setMentionIndex} mentionCandidates={chat.mentionCandidates} insertMention={chat.insertMention}
          citeOpen={chat.citeOpen} setCiteOpen={chat.setCiteOpen} citeQuery={chat.citeQuery} setCiteQuery={chat.setCiteQuery}
          archiveSessions={archiveSessions} citedSessions={chat.citedSessions} setCitedSessions={chat.setCitedSessions}
          pendingAttachments={chat.pendingAttachments} setPendingAttachments={chat.setPendingAttachments}
          referencedFiles={chat.referencedFiles} setReferencedFiles={chat.setReferencedFiles}
          queuedItems={queuedMessages[activeThread.id] || []}
          workflowPromptMode={nav.workflowPromptMode[activeThread.id]}
          agentById={nav.agentById} onAddFiles={chat.addFiles} onSend={chat.handleSend}
          onInterrupt={() => interruptThread(activeThread.id)} onSteerNow={() => steerThreadNow(activeThread.id)}
          onClearQueue={() => clearThreadQueue(activeThread.id)} onRemoveQueued={(msgId) => removeQueuedMessage(activeThread.id, msgId)}
          onClearWorkflowPromptMode={() => {
            nav.setWorkflowPromptMode((prev) => { const next = { ...prev }; delete next[activeThread.id]; return next; });
          }}
          onSetAgentPermission={setAgentPermission} onSwitchAgentEngine={switchAgentEngine}
          onOpenEnginesModal={() => nav.setEnginesModal(true)} onOpenLightbox={nav.openLightbox}
        />
      )}
    </main>
  );
}
