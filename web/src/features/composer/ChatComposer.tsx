import { useEffect, useMemo, useState } from 'react';
import { shouldShowComposerStop } from '@musedesk/core';
import { renderRefFileIcon } from '@/features/chat/chatHelpers';
import { renderBroadcastAllHint, renderDraftStatusBar, renderJumpToBottomButton } from '@/features/composer/ChatComposerChrome';
import { computeComposerMentionState, createComposerKeyDownHandler, resolveComposerPlaceholder } from '@/features/composer/chatComposerHelpers';
import { type ChatComposerProps, hasComposerPayload, resolveGroupMemberNames } from '@/features/composer/chatComposerInputLogic';
import { ComposerAttachmentStrip } from '@/features/composer/ComposerAttachmentStrip';
import { ComposerEditorBody } from '@/features/composer/ComposerEditorBody';
import { ComposerPopovers } from '@/features/composer/ComposerPopovers';
import { ComposerQueueBar } from '@/features/composer/ComposerQueueBar';
import { ComposerSnippetsButton } from '@/features/composer/ComposerSnippetsButton';
import { ComposerSnippetsPopover } from '@/features/composer/ComposerSnippetsPopover';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import { WalkieTalkieButton, useComposerWalkieTalkie } from '@/features/voice/WalkieTalkieButton';
import { useT } from '@/lib/i18n';
import { appendSnippetToDraft } from '@/lib/promptSnippets';

export type { ChatComposerProps } from '@/features/composer/chatComposerInputLogic';

export function ChatComposer(props: ChatComposerProps) {
  const {
    activeHost, activeThread, isSimple, keyboardOpen = false, input, setInput,
    dragActive, setDragActive, showScrollBottom, activeThreadUnreadCount, scrollToBottom,
    textareaRef, fileInputRef, composerEngineMenuRef, composerEngineMenuOpen, setComposerEngineMenuOpen,
    mentionOpen, setMentionOpen, mentionQuery, setMentionQuery, mentionIndex, setMentionIndex,
    mentionCandidates, insertMention, citeOpen, setCiteOpen, citeQuery, setCiteQuery,
    archiveSessions, citedSessions, setCitedSessions, pendingAttachments, setPendingAttachments,
    referencedFiles, setReferencedFiles, queuedItems, workflowPromptMode, agentById,
    onAddFiles, onSend, onInterrupt, onSteerNow, onClearQueue, onRemoveQueued,
    onClearWorkflowPromptMode, onSetAgentPermission, onSwitchAgentEngine, onOpenEnginesModal,
    onOpenLightbox, onSendVoice, onClearDraft,
  } = props;
  const { t, pick } = useT();
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  useEffect(() => { setSnippetsOpen(false); }, [activeThread.id]);
  const handleInsertSnippet = (content: string) => {
    const next = appendSnippetToDraft(input, content);
    setInput(next); setSnippetsOpen(false);
    requestAnimationFrame(() => { const el = textareaRef.current; if (!el) return; el.focus(); el.setSelectionRange(next.length, next.length); });
  };
  const voice = useComposerWalkieTalkie(activeThread, onSendVoice);
  const isBusy = shouldShowComposerStop(activeThread);
  const isGroup = activeThread.type === 'group';
  const dmAgent = activeThread.type === 'dm' && activeThread.agentId ? agentById(activeThread.agentId) : undefined;
  const hasPayload = hasComposerPayload(input, pendingAttachments.length, referencedFiles.length);
  const groupMemberNames = useMemo(
    () => resolveGroupMemberNames(isGroup, activeThread.members, agentById),
    [isGroup, activeThread.members, agentById],
  );
  const { groupMemberCount, showMentionAll, totalMentionItems, showBroadcastAllHint } = computeComposerMentionState({
    isGroup, groupMemberNames, mentionQuery, mentionCandidatesCount: mentionCandidates.length, input,
  });
  const handleKeyDown = createComposerKeyDownHandler({
    mentionOpen, totalMentionItems, mentionIndex, showMentionAll, mentionCandidates,
    setMentionIndex, setMentionOpen, insertMention, onSend,
  });
  const placeholder = resolveComposerPlaceholder({
    workflowPromptMode, isGroup, isSimple, dmAgentName: dmAgent?.name, t, pick,
  });

  return (
    <div
      data-testid="chat-composer-shell"
      data-keyboard-open={keyboardOpen ? 'true' : 'false'}
      className={`relative z-20 shrink-0 px-3 pt-2 sm:px-6 sm:pb-3 ${keyboardOpen ? 'pb-1.5' : 'safe-pb pb-2'}`}
    >
      <div
        className="relative mx-auto w-full max-w-[780px]"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) void onAddFiles(e.dataTransfer.files);
        }}
      >
        {renderJumpToBottomButton({ showScrollBottom, activeThreadUnreadCount, scrollToBottom, pick })}

        <ComposerPopovers
          activeHost={activeHost} activeThread={activeThread} isSimple={isSimple}
          mentionOpen={mentionOpen} mentionQuery={mentionQuery} mentionIndex={mentionIndex}
          setMentionIndex={setMentionIndex} mentionCandidates={mentionCandidates}
          showMentionAll={showMentionAll} groupMemberCount={groupMemberCount} insertMention={insertMention}
          citeOpen={citeOpen} setCiteOpen={setCiteOpen} citeQuery={citeQuery} setCiteQuery={setCiteQuery}
          archiveSessions={archiveSessions} citedSessions={citedSessions} setCitedSessions={setCitedSessions}
          workflowPromptMode={workflowPromptMode} agentById={agentById}
          onClearWorkflowPromptMode={onClearWorkflowPromptMode}
        />

        <ComposerSnippetsPopover open={snippetsOpen} currentInput={input} onSelectSnippet={handleInsertSnippet} onClose={() => setSnippetsOpen(false)} />

        <ComposerQueueBar
          items={queuedItems} isSimple={isSimple} renderRefFileIcon={renderRefFileIcon}
          onSteerNow={onSteerNow} onClearQueue={onClearQueue} onRemoveItem={onRemoveQueued}
        />

        <div
          className={`flex flex-col rounded-[24px] border bg-[var(--surface-solid)]/95 px-3.5 pt-2.5 pb-2 shadow-[0_12px_36px_-18px_rgba(0,0,0,0.28)] backdrop-blur-2xl transition ${
            dragActive
              ? 'border-[var(--accent)] ring-4 ring-[var(--accent-soft)]'
              : 'border-black/10 focus-within:border-[var(--accent)]/60 focus-within:ring-4 focus-within:ring-[var(--accent-soft)] dark:border-white/14'
          }`}
        >
          <WalkieTalkieButton
            modeActive={voice.modeActive} supported={voice.walkie.supported}
            recording={voice.walkie.recording} cancelling={voice.walkie.cancelling}
            interimTranscript={voice.walkie.interimTranscript} error={voice.walkie.error}
            ttsSupported={voice.tts.supported} ttsSpeaking={voice.tts.speaking}
            autoReadEnabled={voice.tts.autoReadEnabled}
            onToggleAutoRead={() => voice.tts.setAutoReadEnabled(!voice.tts.autoReadEnabled)}
            onStopTTS={voice.tts.stop} onStartTalking={voice.walkie.startTalking}
            onUpdatePointerY={voice.walkie.updatePointerY} onStopTalking={voice.walkie.stopTalking}
            onCancelTalking={voice.walkie.cancelTalking} onToggleTalking={voice.walkie.toggleTalking}
            onCloseMode={voice.closeMode}
          />

          {renderDraftStatusBar({
            hasDraft: input.trim().length > 0,
            onClearDraft: onClearDraft ?? (() => setInput('')),
            pick,
          })}

          <ComposerAttachmentStrip
            isSimple={isSimple} referencedFiles={referencedFiles} citedSessions={citedSessions}
            pendingAttachments={pendingAttachments} renderRefFileIcon={renderRefFileIcon}
            onRemoveRefFile={(path) => setReferencedFiles((prev) => prev.filter((x) => x.path !== path))}
            onRemoveCitedSession={(id) => setCitedSessions((prev) => prev.filter((x) => x.id !== id))}
            onRemoveAttachment={(id) => setPendingAttachments((prev) => prev.filter((x) => x.id !== id))}
            onOpenLightbox={onOpenLightbox}
          />

          {ComposerEditorBody({
            fileInputRef, textareaRef, input, isGroup, groupMemberNames, mentionOpen, placeholder,
            setInput, setMentionOpen, setMentionQuery, setMentionIndex, scrollToBottom, onAddFiles,
            onKeyDown: handleKeyDown,
          })}

          {renderBroadcastAllHint({ showBroadcastAllHint, groupMemberCount, pick })}

          <ComposerToolbar
            activeHost={activeHost} activeThread={activeThread} dmAgent={dmAgent} isSimple={isSimple}
            isBusy={isBusy} hasPayload={hasPayload} citeOpen={citeOpen} setCiteOpen={setCiteOpen}
            citedCount={citedSessions.length} mentionOpen={mentionOpen} setMentionOpen={setMentionOpen}
            setMentionQuery={setMentionQuery} setMentionIndex={setMentionIndex} fileInputRef={fileInputRef}
            composerEngineMenuRef={composerEngineMenuRef} composerEngineMenuOpen={composerEngineMenuOpen}
            setComposerEngineMenuOpen={setComposerEngineMenuOpen} onSetAgentPermission={onSetAgentPermission}
            onSwitchAgentEngine={onSwitchAgentEngine} onOpenEnginesModal={onOpenEnginesModal}
            onInterrupt={onInterrupt} onSend={onSend} walkieModeActive={voice.modeActive}
            walkieRecording={voice.walkie.recording} ttsSpeaking={voice.tts.speaking}
            onToggleWalkieMode={voice.toggleMode}
            snippetsSlot={<ComposerSnippetsButton open={snippetsOpen} onToggle={() => { setSnippetsOpen((v) => !v); setMentionOpen(false); setCiteOpen(false); }} />}
          />
        </div>
      </div>
    </div>
  );
}
