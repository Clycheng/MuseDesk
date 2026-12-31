import { type Dispatch, type RefObject, type SetStateAction, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { shouldShowComposerStop } from '@musedesk/core';
import type { QueuedMessageItem } from '@/stores/useWorkspaceStore';
import { renderRefFileIcon } from '@/features/chat/chatHelpers';
import {
  MENTION_ALL_TOKEN,
  findActiveMentionQuery,
  hasBroadcastAllInInput,
  matchesMentionAllQuery,
} from '@/features/chat/mentionComposer';
import { MentionMirrorTextarea, isImeComposingKeyEvent } from '@/features/chat/MentionMirrorTextarea';
import { ComposerAttachmentStrip } from '@/features/composer/ComposerAttachmentStrip';
import { ComposerPopovers } from '@/features/composer/ComposerPopovers';
import { ComposerQueueBar } from '@/features/composer/ComposerQueueBar';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import { WalkieTalkieButton, useComposerWalkieTalkie } from '@/features/voice/WalkieTalkieButton';
import type {
  Agent,
  ArchivedSession,
  EngineKey,
  Host,
  PendingAttachment,
  ReferencedLocalFile,
  Thread,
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

export function ChatComposer({
  activeHost,
  activeThread,
  isSimple,
  keyboardOpen = false,
  input,
  setInput,
  dragActive,
  setDragActive,
  showScrollBottom,
  activeThreadUnreadCount,
  scrollToBottom,
  textareaRef,
  fileInputRef,
  composerEngineMenuRef,
  composerEngineMenuOpen,
  setComposerEngineMenuOpen,
  mentionOpen,
  setMentionOpen,
  mentionQuery,
  setMentionQuery,
  mentionIndex,
  setMentionIndex,
  mentionCandidates,
  insertMention,
  citeOpen,
  setCiteOpen,
  citeQuery,
  setCiteQuery,
  archiveSessions,
  citedSessions,
  setCitedSessions,
  pendingAttachments,
  setPendingAttachments,
  referencedFiles,
  setReferencedFiles,
  queuedItems,
  workflowPromptMode,
  agentById,
  onAddFiles,
  onSend,
  onInterrupt,
  onSteerNow,
  onClearQueue,
  onRemoveQueued,
  onClearWorkflowPromptMode,
  onSetAgentPermission,
  onSwitchAgentEngine,
  onOpenEnginesModal,
  onOpenLightbox,
  onSendVoice,
}: ChatComposerProps) {
  const { t, pick } = useT();
  const voice = useComposerWalkieTalkie(activeThread, onSendVoice);
  const isBusy = shouldShowComposerStop(activeThread);
  const isGroup = activeThread.type === 'group';
  const dmAgent = activeThread.type === 'dm' && activeThread.agentId ? agentById(activeThread.agentId) : undefined;
  const hasPayload = Boolean(input.trim() || pendingAttachments.length > 0 || referencedFiles.length > 0);
  const groupMemberNames = useMemo(
    () =>
      isGroup
        ? activeThread.members
            .map((id) => agentById(id)?.name)
            .filter((name): name is string => Boolean(name))
        : [],
    [isGroup, activeThread.members, agentById],
  );
  const groupMemberCount = groupMemberNames.length;
  const showMentionAll = isGroup && groupMemberCount > 0 && matchesMentionAllQuery(mentionQuery);
  const totalMentionItems = (showMentionAll ? 1 : 0) + mentionCandidates.length;
  const showBroadcastAllHint = isGroup && groupMemberCount >= 4 && hasBroadcastAllInInput(input);

  return (
    <div
      data-testid="chat-composer-shell"
      data-keyboard-open={keyboardOpen ? 'true' : 'false'}
      className={`relative z-20 shrink-0 px-3 pt-2 sm:px-6 sm:pb-3 ${keyboardOpen ? 'pb-1.5' : 'safe-pb pb-2'}`}
    >
      <div
        className="relative mx-auto w-full max-w-[780px]"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) void onAddFiles(e.dataTransfer.files);
        }}
      >
        <AnimatePresence>
          {showScrollBottom && (
            <motion.button
              type="button"
              data-testid="jump-to-bottom-btn"
              initial={{ opacity: 0, y: 10, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.9 }}
              transition={APPLE_SPRING}
              onClick={() => scrollToBottom(true)}
              aria-label={pick('回到底部', 'Jump to latest')}
              className={`absolute -top-11 right-2 z-20 inline-flex h-8.5 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-md backdrop-blur-xl transition ${
                activeThreadUnreadCount > 0
                  ? 'bg-[var(--accent)] text-white shadow-[0_6px_16px_-4px_var(--accent)] hover:brightness-110'
                  : 'border border-[var(--sep)] bg-[var(--surface-solid)]/95 text-[var(--ink)] hover:bg-[var(--fill)]'
              }`}
            >
              <ArrowDown size={13} />
              <span>
                {activeThreadUnreadCount > 0
                  ? pick(
                      `${activeThreadUnreadCount} 条新消息`,
                      `${activeThreadUnreadCount} new ${activeThreadUnreadCount === 1 ? 'message' : 'messages'}`,
                    )
                  : pick('最新消息', 'Latest')}
              </span>
            </motion.button>
          )}
        </AnimatePresence>

        <ComposerPopovers
          activeHost={activeHost}
          activeThread={activeThread}
          isSimple={isSimple}
          mentionOpen={mentionOpen}
          mentionQuery={mentionQuery}
          mentionIndex={mentionIndex}
          setMentionIndex={setMentionIndex}
          mentionCandidates={mentionCandidates}
          showMentionAll={showMentionAll}
          groupMemberCount={groupMemberCount}
          insertMention={insertMention}
          citeOpen={citeOpen}
          setCiteOpen={setCiteOpen}
          citeQuery={citeQuery}
          setCiteQuery={setCiteQuery}
          archiveSessions={archiveSessions}
          citedSessions={citedSessions}
          setCitedSessions={setCitedSessions}
          workflowPromptMode={workflowPromptMode}
          agentById={agentById}
          onClearWorkflowPromptMode={onClearWorkflowPromptMode}
        />

        <ComposerQueueBar
          items={queuedItems}
          isSimple={isSimple}
          renderRefFileIcon={renderRefFileIcon}
          onSteerNow={onSteerNow}
          onClearQueue={onClearQueue}
          onRemoveItem={onRemoveQueued}
        />

        <div
          className={`flex flex-col rounded-[24px] border bg-[var(--surface-solid)]/95 px-3.5 pt-2.5 pb-2 shadow-[0_12px_36px_-18px_rgba(0,0,0,0.28)] backdrop-blur-2xl transition ${
            dragActive
              ? 'border-[var(--accent)] ring-4 ring-[var(--accent-soft)]'
              : 'border-black/10 focus-within:border-[var(--accent)]/60 focus-within:ring-4 focus-within:ring-[var(--accent-soft)] dark:border-white/14'
          }`}
        >
          <WalkieTalkieButton
            modeActive={voice.modeActive}
            supported={voice.walkie.supported}
            recording={voice.walkie.recording}
            cancelling={voice.walkie.cancelling}
            interimTranscript={voice.walkie.interimTranscript}
            error={voice.walkie.error}
            ttsSupported={voice.tts.supported}
            ttsSpeaking={voice.tts.speaking}
            autoReadEnabled={voice.tts.autoReadEnabled}
            onToggleAutoRead={() => voice.tts.setAutoReadEnabled(!voice.tts.autoReadEnabled)}
            onStopTTS={voice.tts.stop}
            onStartTalking={voice.walkie.startTalking}
            onUpdatePointerY={voice.walkie.updatePointerY}
            onStopTalking={voice.walkie.stopTalking}
            onCancelTalking={voice.walkie.cancelTalking}
            onToggleTalking={voice.walkie.toggleTalking}
            onCloseMode={voice.closeMode}
          />

          <ComposerAttachmentStrip
            isSimple={isSimple}
            referencedFiles={referencedFiles}
            citedSessions={citedSessions}
            pendingAttachments={pendingAttachments}
            renderRefFileIcon={renderRefFileIcon}
            onRemoveRefFile={(path) => setReferencedFiles((prev) => prev.filter((x) => x.path !== path))}
            onRemoveCitedSession={(id) => setCitedSessions((prev) => prev.filter((x) => x.id !== id))}
            onRemoveAttachment={(id) => setPendingAttachments((prev) => prev.filter((x) => x.id !== id))}
            onOpenLightbox={onOpenLightbox}
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.txt,.md,.json,.csv,.log,.ts,.tsx,.js,.py,.go,.sql,.yaml,.yml,.pdf"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void onAddFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <MentionMirrorTextarea
            textareaRef={textareaRef}
            rows={1}
            value={input}
            enabled={isGroup}
            memberNames={groupMemberNames}
            onFocus={() => {
              if (typeof window !== 'undefined' && window.innerWidth < 768 && typeof requestAnimationFrame !== 'undefined') {
                requestAnimationFrame(() => scrollToBottom(true));
              }
            }}
            onValueChange={(v, cursorPos) => {
              setInput(v);
              if (isGroup) {
                const active = findActiveMentionQuery(v, cursorPos);
                if (active) {
                  setMentionOpen(true);
                  setMentionQuery(active.query);
                  setMentionIndex(0);
                } else {
                  setMentionOpen(false);
                }
              }
            }}
            onSelectionChange={(cursorPos) => {
              if (!isGroup || !mentionOpen) return;
              const active = findActiveMentionQuery(input, cursorPos);
              if (active) {
                setMentionQuery(active.query);
              } else {
                setMentionOpen(false);
              }
            }}
            onPaste={(e) => {
              const files: File[] = [];
              for (const item of Array.from(e.clipboardData.items || [])) {
                if (item.kind === 'file') {
                  const f = item.getAsFile();
                  if (f) files.push(f);
                }
              }
              if (files.length > 0) {
                e.preventDefault();
                void onAddFiles(files);
              }
            }}
            onKeyDown={(e) => {
              const imeComposing = isImeComposingKeyEvent(e);
              if (mentionOpen && totalMentionItems > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % totalMentionItems);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMentionIndex((i) => (i - 1 + totalMentionItems) % totalMentionItems);
                  return;
                }
                if ((e.key === 'Enter' || e.key === 'Tab') && !imeComposing) {
                  e.preventDefault();
                  const clamped = Math.min(mentionIndex, totalMentionItems - 1);
                  if (showMentionAll && clamped === 0) {
                    insertMention(MENTION_ALL_TOKEN);
                  } else {
                    const target = mentionCandidates[showMentionAll ? clamped - 1 : clamped] ?? mentionCandidates[0];
                    if (target) insertMention(target.name);
                  }
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMentionOpen(false);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !imeComposing) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={
              workflowPromptMode === 'revise'
                ? pick('输入具体修改意见，回车直接打回重做…', 'Describe the requested revisions and press Enter…')
                : workflowPromptMode === 'supplement'
                  ? pick('补充缺失信息或调整要求，回车继续执行…', 'Add missing context or adjustments and press Enter…')
                  : isGroup
                    ? t('wb.placeholderGroup')
                    : t('wb.placeholderDm', {
                        name: dmAgent?.name || (isSimple ? pick('成员', 'Member') : 'Agent'),
                      })
            }
          />

          {showBroadcastAllHint && (
            <div className="px-2 pt-1 pb-0.5">
              <span
                data-testid="mention-all-hint"
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/18 dark:text-amber-300"
              >
                {pick(`将依次唤醒 ${groupMemberCount} 位成员`, `Will notify ${groupMemberCount} members sequentially`)}
              </span>
            </div>
          )}

          <ComposerToolbar
            activeHost={activeHost}
            activeThread={activeThread}
            dmAgent={dmAgent}
            isSimple={isSimple}
            isBusy={isBusy}
            hasPayload={hasPayload}
            citeOpen={citeOpen}
            setCiteOpen={setCiteOpen}
            citedCount={citedSessions.length}
            mentionOpen={mentionOpen}
            setMentionOpen={setMentionOpen}
            setMentionQuery={setMentionQuery}
            setMentionIndex={setMentionIndex}
            fileInputRef={fileInputRef}
            composerEngineMenuRef={composerEngineMenuRef}
            composerEngineMenuOpen={composerEngineMenuOpen}
            setComposerEngineMenuOpen={setComposerEngineMenuOpen}
            onSetAgentPermission={onSetAgentPermission}
            onSwitchAgentEngine={onSwitchAgentEngine}
            onOpenEnginesModal={onOpenEnginesModal}
            onInterrupt={onInterrupt}
            onSend={onSend}
            walkieModeActive={voice.modeActive}
            walkieRecording={voice.walkie.recording}
            ttsSpeaking={voice.tts.speaking}
            onToggleWalkieMode={voice.toggleMode}
          />
        </div>
      </div>
    </div>
  );
}
