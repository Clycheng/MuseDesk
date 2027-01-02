import { OnboardingGuide } from '@/components/OnboardingGuide';
import { WorkflowEmptyWelcome } from '@/components/WorkflowCards';
import { EmptyDmWelcomeView, OfflineHostState, OnlineEmptyHostState } from '@/features/chat/ChatEmptyStates';
import { ChatMessageFeed } from '@/features/chat/ChatMessageFeed';
import { isEmptyDmConversation, isHiddenCompletedApproval } from '@/features/chat/chatHelpers';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread } from '@/types/musedesk';
import type { ChatFeedScrollAndJumpState } from './useChatFeedScrollAndJump';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';

export const START_CMD = '~/.musedesk/bin/musedesk-node start';

export type WorkspaceFeedViewKind =
  | 'anonymous' | 'onboarding' | 'offline-host' | 'online-empty-host'
  | 'empty-dm' | 'empty-workflow-group' | 'message-feed';

export function resolveWorkspaceFeedView(input: {
  user: unknown;
  activeHost: Host | null;
  activeThread: Thread | null;
  activeDmAgent?: Agent;
}): WorkspaceFeedViewKind {
  if (!input.user) return 'anonymous';
  if (!input.activeHost) return 'onboarding';
  if (!input.activeThread) return input.activeHost.status !== 'online' ? 'offline-host' : 'online-empty-host';
  if (isEmptyDmConversation(input.activeThread) && input.activeDmAgent) return 'empty-dm';
  if (input.activeThread.type === 'group' && input.activeThread.workflow && input.activeThread.messages.length === 0) {
    return 'empty-workflow-group';
  }
  return 'message-feed';
}

export interface WorkspaceMainFeedStageProps {
  nav: WorkspaceModalsAndNavState;
  scroll: ChatFeedScrollAndJumpState;
  chat: WorkspaceChatActionsState;
  onChangeUIMode: (nextMode: UIMode) => void;
  onCopyStart: () => void;
  highlightedMessageId?: string | null;
}

export function WorkspaceMainFeedStage({ nav, scroll, chat, onChangeUIMode, onCopyStart, highlightedMessageId }: WorkspaceMainFeedStageProps) {
  const { pick } = useT();
  const {
    user, agents, threads, skills, wsStatus, probingEngines, creatingGroup, createGroupError,
    archiveStats, attachmentCache, localImageCache, attachmentTextCache, attachmentLoading,
    syncServer, selectThread, flash, sendMessage, createAgent, createGroup, clearCreateGroupError,
    sendRelayCheckpointAction, requestAttachmentPreview, openLocalImage, openLocalFile,
    downloadLocalFile, openInlineFilePreview, fetchThreadMemory, triggerNodeUpgrade,
    startGenesis, confirmGenesis, cancelGenesis, setGenesisMinimized,
  } = useWorkspaceStore();

  const { activeHost, activeThread, activeDmAgent } = nav;
  const view = resolveWorkspaceFeedView({ user, activeHost, activeThread, activeDmAgent });

  if (view === 'anonymous') return null;

  if (view === 'onboarding' && user) {
    return (
      <OnboardingGuide
        user={user} uiMode={nav.uiMode}
        onHostDetected={async () => { await syncServer(); flash('主机配对成功，已自动进入工作台'); }}
      />
    );
  }

  if (view === 'offline-host' && activeHost) {
    return (
      <OfflineHostState
        activeHost={activeHost} isSimple={nav.isSimple} startCmd={START_CMD} copiedStart={nav.copiedStart}
        onCopyStart={onCopyStart}
        onRecheck={() => {
          void syncServer();
          flash(nav.isSimple ? pick('正在重新检测连接状态…', 'Checking connection status…') : '正在检测主机状态…');
        }}
        onSwitchToGeek={() => onChangeUIMode('geek')} onOpenHostModal={() => nav.setHostModal(true)}
      />
    );
  }

  if (view === 'online-empty-host' && activeHost) {
    return (
      <OnlineEmptyHostState
        activeHost={activeHost} hostAgents={nav.hostAgents}
        totalHostGroups={nav.hostThreads.filter((th) => th.type === 'group').length}
        creatingGroup={creatingGroup} createGroupError={createGroupError}
        onCreateGroup={createGroup} onClearCreateGroupError={clearCreateGroupError}
        skills={skills} wsStatus={wsStatus} probingEngines={probingEngines}
        uiMode={nav.uiMode} isSimple={nav.isSimple} activeWorkspace={nav.activeWorkspace}
        activeGenesis={nav.activeGenesis} archiveStats={archiveStats}
        canOnlineUpgrade={Boolean(nav.activeUpgradeTarget && wsStatus === 'connected')}
        onSwitchToGeek={() => onChangeUIMode('geek')} onOpenManualCreate={() => nav.setAgentModal(true)}
        onOpenEngines={() => nav.setEnginesModal(true)} onOpenWizard={() => nav.setWizardModal(true)}
        onOpenSkills={() => nav.setSkillsModal(true)} onOpenArchive={() => nav.setArchiveModal(true)}
        onOpenDocs={() => nav.setDocsOpen(true)} onTriggerNodeUpgrade={() => triggerNodeUpgrade(activeHost.id)}
        onCreateCurated={(n, r, e, wsPath, profile, greeting) => createAgent(n, r, e, wsPath, profile, greeting)}
        onStartGenesis={(payload) => startGenesis(activeHost.id, payload)}
        onConfirmGenesis={(payload) => confirmGenesis(activeHost.id, payload)}
        onCancelGenesis={(gid) => cancelGenesis(activeHost.id, gid)}
        onMinimizeGenesis={() => setGenesisMinimized(activeHost.id, true)}
        onResumeGenesisView={() => setGenesisMinimized(activeHost.id, false)}
      />
    );
  }

  if (view === 'empty-dm' && activeHost && activeThread && activeDmAgent) {
    return (
      <EmptyDmWelcomeView
        activeHost={activeHost} activeThread={activeThread} activeDmAgent={activeDmAgent}
        skills={skills} uiMode={nav.uiMode} canDirectSendExample={nav.canDirectSendExample}
        exampleDisabledReason={nav.exampleDisabledReason}
        onOpenMemory={() => { fetchThreadMemory(activeThread.id); nav.setShowMemory(true); }}
        onRunPrompt={chat.handleExamplePrompt}
        onEditProfile={() => nav.openSettingsDrawer(true)}
        onShareProfile={() => nav.setShareTargetAgent(activeDmAgent)}
      />
    );
  }

  if (view === 'empty-workflow-group' && activeThread?.type === 'group' && activeThread.workflow) {
    return (
      <WorkflowEmptyWelcome
        threadName={activeThread.name} workflow={activeThread.workflow} agents={agents} isSimple={nav.isSimple}
        onSendPrompt={(promptText) => sendMessage(promptText)}
        onFillPrompt={(promptText) => {
          chat.setInput(promptText);
          requestAnimationFrame(() => chat.textareaRef.current?.focus());
        }}
      />
    );
  }

  if (!activeHost || !activeThread) return null;

  return (
    <ChatMessageFeed
      activeHost={activeHost} activeThread={activeThread} agents={agents} hostAgents={nav.hostAgents}
      threads={threads} uiMode={nav.uiMode} isSimple={nav.isSimple} feedRef={scroll.feedRef} autoFollowRef={scroll.autoFollowRef}
      sessionDividerAnchor={scroll.sessionDividerAnchor} highlightedStepId={nav.highlightedStepId}
      highlightedMessageId={highlightedMessageId}
      expandedApprovals={nav.expandedApprovals} setExpandedApprovals={nav.setExpandedApprovals}
      attachmentCache={attachmentCache} localImageCache={localImageCache}
      attachmentTextCache={attachmentTextCache} attachmentLoading={attachmentLoading}
      agentById={nav.agentById} isHiddenCompletedApproval={isHiddenCompletedApproval}
      onRequestAttachmentPreview={requestAttachmentPreview} onOpenLightbox={nav.openLightbox}
      onOpenInlineFilePreview={openInlineFilePreview}
      onOpenLocalImage={(p, list) => openLocalImage(p, list)}
      onOpenLocalFile={(p) => openLocalFile(p)}
      onDownloadLocalFile={(p, name) => downloadLocalFile(p, name)}
      onOpenMemory={() => { fetchThreadMemory(activeThread.id); nav.setShowMemory(true); }}
      onPinConstraint={chat.handlePinConstraint}
      onQuoteReply={chat.handleQuoteReply} onFlash={flash}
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
  );
}
