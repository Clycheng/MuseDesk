import { useCallback, useEffect, useRef, useState } from 'react';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { WorkflowPipelineBar } from '@/components/WorkflowPipelineBar';
import { ChatHeaderBar } from '@/features/chat/ChatHeaderBar';
import { ChatScratchpadBar } from '@/features/chat/ChatScratchpadBar';
import { ChatSearchBar } from '@/features/chat/ChatSearchBar';
import { ChatStarredBar } from '@/features/chat/ChatStarredBar';
import { dispatchFeedRevealMessage } from '@/features/chat/chatFeedWindowLogic';
import { ChatComposer } from '@/features/composer/ChatComposer';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import { appendSnippetToDraft } from '@/lib/promptSnippets';
import { useReadingPrefs } from '@/lib/readingPrefs';
import { removeStarredMessage, useStarredMessages } from '@/lib/starredMessages';
import { useThreadNote } from '@/lib/threadNotes';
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
    createWorkspace, copyWorkspaceStyle, triggerContextHandoff,
    setGenesisMinimized, setNotifyLevel, markAllThreadsRead,
  } = useWorkspaceStore();

  const { activeHost, activeThread } = nav;
  const isNonOwner = isNonOwnerHost(activeHost);
  const [topPanel, setTopPanel] = useState<'none' | 'search' | 'starred' | 'notes'>('none');
  const [searchFocusNonce, setSearchFocusNonce] = useState(0);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const starredItems = useStarredMessages(activeHost?.id, activeThread?.id);
  const threadNote = useThreadNote(activeHost?.id, activeThread?.id);
  const readingPrefs = useReadingPrefs();
  const hasModal = Boolean(nav.agentModal || nav.groupModal || nav.archiveModal || nav.docsOpen || nav.showMemory || nav.mediaOpen || nav.channelsOpen || nav.schedulesOpen || nav.memorySyncOpen || nav.cmdPaletteOpen || nav.skillsModal || nav.wizardModal || nav.hostModal || nav.accountModal || nav.enginesModal || nav.settingsOpen || nav.diffOpen || nav.lightboxUrl || nav.shareTargetAgent);

  useEffect(() => { setTopPanel('none'); setHighlightedMessageId(null); }, [activeThread?.id]);
  useEffect(() => {
    if (!activeThread || hasModal) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault(); setTopPanel('search'); setSearchFocusNonce((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeThread?.id, hasModal]);

  const revealAndHighlightMessage = useCallback((target: { messageId: string; dbId?: number } | null) => {
    setHighlightedMessageId(target?.messageId ?? null);
    if (!target || !activeThread) return;
    scroll.autoFollowRef.current = false;
    dispatchFeedRevealMessage({ threadId: activeThread.id, messageId: target.messageId, dbId: target.dbId });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      scroll.feedRef.current?.querySelector<HTMLElement>('[data-search-highlighted="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }));
  }, [activeThread?.id, scroll.autoFollowRef, scroll.feedRef]);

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
        onOpenSidebar={() => nav.setSbOpen(true)} onOpenSettingsDrawer={() => nav.openSettingsDrawer(false)}
        onOpenSettingsOrHost={() => { if (activeThread) nav.openSettingsDrawer(false); else if (activeHost && !isNonOwner) nav.openHostDetail('default'); }}
        onJumpToAttention={scroll.jumpToAttentionTarget} onOpenWizard={() => nav.setWizardModal(true)}
        onOpenHostDetail={() => { if (!isNonOwner) nav.openHostDetail('default'); }}
        onOpenHostMaintenance={() => { if (!isNonOwner) nav.openHostDetail('maintenance'); }}
        onOpenEngines={() => { if (!isNonOwner) nav.setEnginesModal(true); }}
        onRefreshQuota={refreshQuotas} onSelectThread={(tid) => { nav.setTalentStudioOpen(false); selectThread(tid); }}
        onFlashOfflineSimple={() => flash(pick('当前电脑离线，请检查电脑上的 MuseDesk 连接状态。', 'Computer is offline. Check the MuseDesk connection on your computer.'))}
        onChangeUIMode={onChangeUIMode} onChangeNotifyLevel={setNotifyLevel} onMarkAllRead={markAllThreadsRead}
        onOpenGenesis={() => { if (activeHost) setGenesisMinimized(activeHost.id, false); nav.setTalentStudioOpen(true); }}
        onUpdateWorkspace={updateWorkspaceConfig} onCreateWorkspace={createWorkspace} onCopyWorkspaceStyle={copyWorkspaceStyle}
        onOpenMemory={() => { if (activeThread) fetchThreadMemory(activeThread.id); nav.setShowMemory(true); }}
        onQuickHandoff={() => { if (activeThread) triggerContextHandoff(activeThread.id); }}
        onOpenFiles={() => { nav.setMediaOpen(true); listLocalDir('', activeThread?.workspace || ''); }}
        onOpenDocs={() => nav.setDocsOpen(true)}
        onOpenDiff={() => { if (activeThread) { requestDiff(activeThread.id); nav.setDiffOpen(true); } }}
        searchOpen={topPanel === 'search'}
        onToggleSearch={() => setTopPanel((p) => { if (p === 'search') { setHighlightedMessageId(null); return 'none'; } setSearchFocusNonce((n) => n + 1); return 'search'; })}
        starredOpen={topPanel === 'starred'} starredCount={starredItems.length}
        onToggleStarred={() => { setHighlightedMessageId(null); setTopPanel((p) => (p === 'starred' ? 'none' : 'starred')); }}
        notesOpen={topPanel === 'notes'} hasNote={Boolean(threadNote.trim())}
        onToggleNotes={() => { setHighlightedMessageId(null); setTopPanel((p) => (p === 'notes' ? 'none' : 'notes')); }}
      />

      {nav.showGenesisFloatingPill && nav.activeGenesis && activeHost && (
        <GenesisFloatingPill
          session={nav.activeGenesis} placement="mobile-bar"
          onOpen={() => { setGenesisMinimized(activeHost.id, false); nav.setTalentStudioOpen(true); }}
        />
      )}

      {activeThread?.type === 'group' && activeThread.workflow && (
        <WorkflowPipelineBar
          workflow={activeThread.workflow} agents={agents} onJumpToStep={scroll.handleJumpToWorkflowStep}
          onToggleGateMode={(nextMode) => setWorkflowGateMode(activeThread.id, nextMode)}
        />
      )}

      {topPanel === 'search' && activeThread && (
        <ChatSearchBar
          thread={activeThread} agents={agents} hasMoreBefore={Boolean(activeThread.hasMoreBefore)}
          focusNonce={searchFocusNonce} onHighlightMatch={revealAndHighlightMessage}
          onClose={() => { setTopPanel('none'); setHighlightedMessageId(null); }}
        />
      )}

      {topPanel === 'starred' && activeHost && activeThread && (
        <ChatStarredBar
          thread={activeThread} items={starredItems} hasMoreBefore={Boolean(activeThread.hasMoreBefore)}
          onJumpToMessage={revealAndHighlightMessage}
          onRemoveStar={(mid) => removeStarredMessage(activeHost.id, activeThread.id, mid)}
          onClose={() => { setTopPanel('none'); setHighlightedMessageId(null); }}
        />
      )}

      {topPanel === 'notes' && activeHost && activeThread && (
        <ChatScratchpadBar
          hostId={activeHost.id} threadId={activeThread.id}
          onInsertToInput={(text) => {
            chat.setInput(appendSnippetToDraft(chat.input, text));
            requestAnimationFrame(() => { const el = chat.textareaRef.current; if (el) { el.focus(); const len = el.value.length; el.setSelectionRange(len, len); } });
          }}
          onClose={() => setTopPanel('none')}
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
          data-chat-font={readingPrefs.fontSize}
          data-chat-density={readingPrefs.density}
          className={`mx-auto flex w-full flex-col gap-3.5 ${nav.isEmbeddedTalentStudio ? 'max-w-[840px]' : 'max-w-[780px]'}`}
        >
          <WorkspaceMainFeedStage
            nav={nav} scroll={scroll} chat={chat} onChangeUIMode={onChangeUIMode} highlightedMessageId={highlightedMessageId}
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
          agentById={nav.agentById} onAddFiles={chat.addFiles} onSend={chat.handleSend} onClearDraft={chat.clearCurrentDraft}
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
