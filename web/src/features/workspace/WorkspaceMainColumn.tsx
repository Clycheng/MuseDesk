import { useEffect, useRef } from 'react';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { NodeUpgradeBanner } from '@/components/NodeUpgradeBanner';
import { OnboardingGuide } from '@/components/OnboardingGuide';
import { WorkflowEmptyWelcome } from '@/components/WorkflowCards';
import { WorkflowPipelineBar } from '@/components/WorkflowPipelineBar';
import { EmptyDmWelcomeView, OfflineHostState, OnlineEmptyHostState } from '@/features/chat/ChatEmptyStates';
import { ChatHeaderBar } from '@/features/chat/ChatHeaderBar';
import { ChatMessageFeed } from '@/features/chat/ChatMessageFeed';
import { isEmptyDmConversation, isHiddenCompletedApproval } from '@/features/chat/chatHelpers';
import { ChatComposer } from '@/features/composer/ChatComposer';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { ChatFeedScrollAndJumpState } from './useChatFeedScrollAndJump';
import type { WorkspaceAttentionState } from './useWorkspaceAttentionEffects';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';

const START_CMD = '~/.musedesk/bin/musedesk-node start';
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
    user, agents, threads, skills, flashText, wsStatus, probingEngines, creatingGroup,
    createGroupError, workspaces, archiveStats, archiveSessions, attachmentCache, localImageCache,
    attachmentTextCache, attachmentLoading, queuedMessages, notifyLevel,
    syncServer, selectThread, flash, sendMessage, removeQueuedMessage, clearThreadQueue,
    steerThreadNow, createAgent, switchAgentEngine, setAgentPermission, createGroup,
    clearCreateGroupError, setWorkflowGateMode, sendRelayCheckpointAction, interruptThread,
    requestDiff, refreshQuotas, requestAttachmentPreview, listLocalDir, openLocalImage,
    openLocalFile, downloadLocalFile, openInlineFilePreview, fetchThreadMemory,
    updateWorkspaceConfig, createWorkspace, copyWorkspaceStyle, triggerContextHandoff,
    triggerNodeUpgrade, dismissNodeUpgrade, clearNodeUpgradeState, startGenesis,
    confirmGenesis, cancelGenesis, setGenesisMinimized, setNotifyLevel, markAllThreadsRead,
  } = useWorkspaceStore();

  const { activeHost, activeThread, activeDmAgent } = nav;
  const isNonOwner = isNonOwnerHost(activeHost);

  return (
    <main className="relative z-10 flex min-h-0 min-w-0 flex-col">
      <ChatHeaderBar
        user={user}
        activeHost={activeHost}
        activeThread={activeThread}
        agents={agents}
        threads={threads}
        workspaces={workspaces}
        topbarWorkspace={nav.topbarWorkspace}
        activeMemory={nav.activeMemory}
        activeHandoffLoading={Boolean(nav.activeHandoffLoading)}
        activeGenesis={nav.activeGenesis}
        showGenesisFloatingPill={nav.showGenesisFloatingPill}
        flashText={flashText}
        wsStatus={wsStatus}
        probingEngines={probingEngines}
        uiMode={nav.uiMode}
        isSimple={nav.isSimple}
        notifyLevel={notifyLevel}
        attentionSummary={attention.attentionSummary}
        hostBadgeLevel={attention.hostBadgeLevel}
        aggregateBadgeToneClass={attention.aggregateBadgeToneClass}
        visibleDocsCount={nav.visibleDocsCount}
        showGitDiffEntry={nav.showGitDiffEntry}
        memPct={nav.memPct}
        memBadgeClass={nav.memBadgeClass}
        mobileMoreOpen={nav.mobileMoreOpen}
        setMobileMoreOpen={nav.setMobileMoreOpen}
        agentById={nav.agentById}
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
          host={activeHost}
          uiMode={nav.uiMode}
          target={nav.activeUpgradeTarget}
          upgradeState={nav.activeUpgradeState}
          dismissed={nav.activeUpgradeDismissed}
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

      {/* Feed / Onboarding / Empty Host / Chat Thread */}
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
          {!user ? null : !activeHost ? (
            <OnboardingGuide
              user={user}
              uiMode={nav.uiMode}
              onHostDetected={async () => {
                await syncServer();
                flash('主机配对成功，已自动进入工作台');
              }}
            />
          ) : !activeThread ? (
            activeHost.status !== 'online' ? (
              <OfflineHostState
                activeHost={activeHost}
                isSimple={nav.isSimple}
                startCmd={START_CMD}
                copiedStart={nav.copiedStart}
                onCopyStart={() => {
                  navigator.clipboard?.writeText(START_CMD).catch(() => {});
                  scheduleCopiedStartReset(copiedStartTimerRef, nav.setCopiedStart);
                }}
                onRecheck={() => {
                  void syncServer();
                  flash(nav.isSimple ? pick('正在重新检测连接状态…', 'Checking connection status…') : '正在检测主机状态…');
                }}
                onSwitchToGeek={() => onChangeUIMode('geek')}
                onOpenHostModal={() => nav.setHostModal(true)}
              />
            ) : (
              <OnlineEmptyHostState
                activeHost={activeHost}
                hostAgents={nav.hostAgents}
                totalHostGroups={nav.hostThreads.filter((th) => th.type === 'group').length}
                creatingGroup={creatingGroup}
                createGroupError={createGroupError}
                onCreateGroup={createGroup}
                onClearCreateGroupError={clearCreateGroupError}
                skills={skills}
                wsStatus={wsStatus}
                probingEngines={probingEngines}
                uiMode={nav.uiMode}
                isSimple={nav.isSimple}
                activeWorkspace={nav.activeWorkspace}
                activeGenesis={nav.activeGenesis}
                archiveStats={archiveStats}
                canOnlineUpgrade={Boolean(nav.activeUpgradeTarget && wsStatus === 'connected')}
                onSwitchToGeek={() => onChangeUIMode('geek')}
                onOpenManualCreate={() => nav.setAgentModal(true)}
                onOpenEngines={() => nav.setEnginesModal(true)}
                onOpenWizard={() => nav.setWizardModal(true)}
                onOpenSkills={() => nav.setSkillsModal(true)}
                onOpenArchive={() => nav.setArchiveModal(true)}
                onOpenDocs={() => nav.setDocsOpen(true)}
                onTriggerNodeUpgrade={() => triggerNodeUpgrade(activeHost.id)}
                onCreateCurated={(n, r, e, wsPath, profile, greeting) => createAgent(n, r, e, wsPath, profile, greeting)}
                onStartGenesis={(payload) => startGenesis(activeHost.id, payload)}
                onConfirmGenesis={(payload) => confirmGenesis(activeHost.id, payload)}
                onCancelGenesis={(gid) => cancelGenesis(activeHost.id, gid)}
                onMinimizeGenesis={() => setGenesisMinimized(activeHost.id, true)}
                onResumeGenesisView={() => setGenesisMinimized(activeHost.id, false)}
              />
            )
          ) : isEmptyDmConversation(activeThread) && activeDmAgent ? (
            <EmptyDmWelcomeView
              activeHost={activeHost}
              activeThread={activeThread}
              activeDmAgent={activeDmAgent}
              skills={skills}
              uiMode={nav.uiMode}
              canDirectSendExample={nav.canDirectSendExample}
              exampleDisabledReason={nav.exampleDisabledReason}
              onOpenMemory={() => { fetchThreadMemory(activeThread.id); nav.setShowMemory(true); }}
              onRunPrompt={chat.handleExamplePrompt}
              onEditProfile={() => nav.openSettingsDrawer(true)}
              onShareProfile={() => nav.setShareTargetAgent(activeDmAgent)}
            />
          ) : activeThread.type === 'group' && activeThread.workflow && activeThread.messages.length === 0 ? (
            <WorkflowEmptyWelcome
              threadName={activeThread.name}
              workflow={activeThread.workflow}
              agents={agents}
              isSimple={nav.isSimple}
              onSendPrompt={(promptText) => sendMessage(promptText)}
              onFillPrompt={(promptText) => {
                chat.setInput(promptText);
                requestAnimationFrame(() => chat.textareaRef.current?.focus());
              }}
            />
          ) : (
            <ChatMessageFeed
              activeHost={activeHost}
              activeThread={activeThread}
              agents={agents}
              hostAgents={nav.hostAgents}
              threads={threads}
              uiMode={nav.uiMode}
              isSimple={nav.isSimple}
              sessionDividerAnchor={scroll.sessionDividerAnchor}
              highlightedStepId={nav.highlightedStepId}
              expandedApprovals={nav.expandedApprovals}
              setExpandedApprovals={nav.setExpandedApprovals}
              attachmentCache={attachmentCache} localImageCache={localImageCache}
              attachmentTextCache={attachmentTextCache}
              attachmentLoading={attachmentLoading}
              agentById={nav.agentById}
              isHiddenCompletedApproval={isHiddenCompletedApproval}
              onRequestAttachmentPreview={requestAttachmentPreview}
              onOpenLightbox={nav.openLightbox}
              onOpenInlineFilePreview={openInlineFilePreview}
              onOpenLocalImage={(p, list) => openLocalImage(p, list)}
              onOpenLocalFile={(p) => openLocalFile(p)}
              onDownloadLocalFile={(p, name) => downloadLocalFile(p, name)}
              onOpenMemory={() => { fetchThreadMemory(activeThread.id); nav.setShowMemory(true); }}
              onPinConstraint={chat.handlePinConstraint}
              onJumpThread={(tid) => { nav.setTalentStudioOpen(false); selectThread(tid); }}
              onJumpToAttentionThread={(tid) => scroll.jumpToAttentionTarget({ threadId: tid })}
              onSwitchToGeek={() => onChangeUIMode('geek')}
              onAnswerPermission={chat.handleAnswerPermission}
              onWorkflowAction={chat.handleWorkflowAction}
              onSetWorkflowPromptMode={(mode) => {
                if (!mode) {
                  nav.setWorkflowPromptMode((prev) => { const next = { ...prev }; delete next[activeThread.id]; return next; });
                  return;
                }
                nav.setWorkflowPromptMode((prev) => ({ ...prev, [activeThread.id]: mode }));
                requestAnimationFrame(() => chat.textareaRef.current?.focus());
              }}
              onRelayCheckpointAction={(action) => sendRelayCheckpointAction(activeThread.id, action)}
            />
          )}
        </div>
      </div>

      {/* Docked Non-Occluding Composer */}
      {activeHost && activeThread && (
        <ChatComposer
          activeHost={activeHost}
          activeThread={activeThread}
          isSimple={nav.isSimple}
          keyboardOpen={keyboardOpen}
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
          agentById={nav.agentById}
          onAddFiles={chat.addFiles}
          onSend={chat.handleSend}
          onInterrupt={() => interruptThread(activeThread.id)}
          onSteerNow={() => steerThreadNow(activeThread.id)}
          onClearQueue={() => clearThreadQueue(activeThread.id)}
          onRemoveQueued={(msgId) => removeQueuedMessage(activeThread.id, msgId)}
          onClearWorkflowPromptMode={() => {
            nav.setWorkflowPromptMode((prev) => { const next = { ...prev }; delete next[activeThread.id]; return next; });
          }}
          onSetAgentPermission={setAgentPermission}
          onSwitchAgentEngine={switchAgentEngine}
          onOpenEnginesModal={() => nav.setEnginesModal(true)}
          onOpenLightbox={nav.openLightbox}
        />
      )}
    </main>
  );
}
