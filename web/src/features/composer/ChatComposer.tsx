import { type Dispatch, type RefObject, type SetStateAction, useMemo } from 'react';
import { useT } from '@/lib/i18n';
import { shouldShowComposerStop } from '@musedesk/core';
import type { QueuedMessageItem } from '@/stores/useWorkspaceStore';
import { renderRefFileIcon } from '@/features/chat/chatHelpers';
import { findActiveMentionQuery } from '@/features/chat/mentionComposer';
import { MentionMirrorTextarea } from '@/features/chat/MentionMirrorTextarea';
import {
  computeComposerMentionState,
  createComposerKeyDownHandler,
  extractPastedFiles,
  resolveComposerPlaceholder,
} from '@/features/composer/chatComposerHelpers';
import { renderBroadcastAllHint, renderJumpToBottomButton } from '@/features/composer/ChatComposerChrome';
import { ComposerAttachmentStrip } from '@/features/composer/ComposerAttachmentStrip';
import { ComposerPopovers } from '@/features/composer/ComposerPopovers';
import { ComposerQueueBar } from '@/features/composer/ComposerQueueBar';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import { WalkieTalkieButton, useComposerWalkieTalkie } from '@/features/voice/WalkieTalkieButton';
import type {
  Agent, ArchivedSession, EngineKey, Host, PendingAttachment, ReferencedLocalFile, Thread,
} from '@/types/musedesk';

export interface ChatComposerProps {
  activeHost: Host;
  activeThread: Thread;
  isSimple: boolean;
  keyboardOpen?: boolean;
  input: string;
  setInput: (v: string) => void;
  dragActive: boolean;
  setDragActive: (v: boolean) => void;
  showScrollBottom: boolean;
  activeThreadUnreadCount: number;
  scrollToBottom: (smooth?: boolean) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  composerEngineMenuRef: RefObject<HTMLDivElement | null>;
  composerEngineMenuOpen: boolean;
  setComposerEngineMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  mentionOpen: boolean;
  setMentionOpen: Dispatch<SetStateAction<boolean>>;
  mentionQuery: string;
  setMentionQuery: (v: string) => void;
  mentionIndex: number;
  setMentionIndex: Dispatch<SetStateAction<number>>;
  mentionCandidates: Agent[];
  insertMention: (name: string) => void;
  citeOpen: boolean;
  setCiteOpen: Dispatch<SetStateAction<boolean>>;
  citeQuery: string;
  setCiteQuery: (v: string) => void;
  archiveSessions: ArchivedSession[];
  citedSessions: ArchivedSession[];
  setCitedSessions: Dispatch<SetStateAction<ArchivedSession[]>>;
  pendingAttachments: PendingAttachment[];
  setPendingAttachments: Dispatch<SetStateAction<PendingAttachment[]>>;
  referencedFiles: ReferencedLocalFile[];
  setReferencedFiles: Dispatch<SetStateAction<ReferencedLocalFile[]>>;
  queuedItems: QueuedMessageItem[];
  workflowPromptMode: 'revise' | 'supplement' | undefined;
  agentById: (id?: string) => Agent | undefined;
  onAddFiles: (files: FileList | File[]) => void;
  onSend: () => void;
  onInterrupt: () => void;
  onSteerNow: () => void;
  onClearQueue: () => void;
  onRemoveQueued: (msgId: string) => void;
  onClearWorkflowPromptMode: () => void;
  onSetAgentPermission: (agentId: string, mode: 'auto' | 'ask' | 'readonly') => void;
  onSwitchAgentEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  onOpenEnginesModal: () => void;
  onOpenLightbox: (url: string) => void;
  onSendVoice?: (text: string) => void;
}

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
    onOpenLightbox, onSendVoice,
  } = props;
  const { t, pick } = useT();
  const voice = useComposerWalkieTalkie(activeThread, onSendVoice);
  const isBusy = shouldShowComposerStop(activeThread);
  const isGroup = activeThread.type === 'group';
  const dmAgent = activeThread.type === 'dm' && activeThread.agentId ? agentById(activeThread.agentId) : undefined;
  const hasPayload = Boolean(input.trim() || pendingAttachments.length > 0 || referencedFiles.length > 0);
  const groupMemberNames = useMemo(
    () => (isGroup ? activeThread.members.map((id) => agentById(id)?.name).filter((n): n is string => Boolean(n)) : []),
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

          <ComposerAttachmentStrip
            isSimple={isSimple} referencedFiles={referencedFiles} citedSessions={citedSessions}
            pendingAttachments={pendingAttachments} renderRefFileIcon={renderRefFileIcon}
            onRemoveRefFile={(path) => setReferencedFiles((prev) => prev.filter((x) => x.path !== path))}
            onRemoveCitedSession={(id) => setCitedSessions((prev) => prev.filter((x) => x.id !== id))}
            onRemoveAttachment={(id) => setPendingAttachments((prev) => prev.filter((x) => x.id !== id))}
            onOpenLightbox={onOpenLightbox}
          />

          <input
            ref={fileInputRef} type="file" multiple className="hidden"
            accept="image/*,.txt,.md,.json,.csv,.log,.ts,.tsx,.js,.py,.go,.sql,.yaml,.yml,.pdf"
            onChange={(e) => { if (e.target.files?.length) void onAddFiles(e.target.files); e.target.value = ''; }}
          />

          <MentionMirrorTextarea
            textareaRef={textareaRef} rows={1} value={input} enabled={isGroup} memberNames={groupMemberNames}
            onFocus={() => {
              if (typeof window !== 'undefined' && window.innerWidth < 768 && typeof requestAnimationFrame !== 'undefined') {
                requestAnimationFrame(() => scrollToBottom(true));
              }
            }}
            onValueChange={(v, cursorPos) => {
              setInput(v);
              if (!isGroup) return;
              const active = findActiveMentionQuery(v, cursorPos);
              if (active) {
                setMentionOpen(true);
                setMentionQuery(active.query);
                setMentionIndex(0);
              } else {
                setMentionOpen(false);
              }
            }}
            onSelectionChange={(cursorPos) => {
              if (!isGroup || !mentionOpen) return;
              const active = findActiveMentionQuery(input, cursorPos);
              if (active) setMentionQuery(active.query);
              else setMentionOpen(false);
            }}
            onPaste={(e) => {
              const files = extractPastedFiles(e.clipboardData);
              if (files.length > 0) {
                e.preventDefault();
                void onAddFiles(files);
              }
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
          />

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
          />
        </div>
      </div>
    </div>
  );
}
