import { useEffect, useMemo, useRef, useState } from 'react';
import { readFileAsPendingAttachment } from '@/features/chat/chatHelpers';
import { applyMentionInsertion } from '@/features/chat/mentionComposer';
import { mergeQuoteIntoDraft } from '@/features/chat/messageQuickActions';
import { recordPromptHistory } from '@/lib/promptHistory';
import { buildThreadDraftKey, clearThreadDraft, flushThreadDraftByKey, getThreadDraft } from '@/lib/threadDrafts';
import { MAX_REFERENCED_FILES } from '@/lib/workspaceFiles';
import { hostWS } from '@/lib/ws';
import type { ArchivedSession, PendingAttachment, ReferencedLocalFile } from '@/types/musedesk';
import {
  filterMentionCandidates, formatPinnedConstraintSnippet, MAX_PENDING_ATTACHMENTS,
  partitionPendingFiles, planCitedLocalFilesUpdate, resolveExamplePromptFallbackMessage,
  type WorkspaceChatActionsInput,
} from './workspaceChatActionHelpers';

export type { WorkspaceChatActionsInput } from './workspaceChatActionHelpers';

const DRAFT_DEBOUNCE_MS = 200;

export function useWorkspaceChatActions({
  activeHost, activeThread, activeThreadId, activeDmAgent, activeDmOnline, canDirectSendExample,
  topbarWorkspace, agents, isSimple, pick, flash, sendMessage, answerPermission, sendWorkflowAction,
  listArchive, closeLocalFile, closeLocalImage, clearLocalImageCache, setMediaOpen,
  workflowPromptMode, setWorkflowPromptMode, feedRef, autoFollowRef, setSessionDividerAnchor,
  setShowScrollBottom, scrollToBottom,
}: WorkspaceChatActionsInput) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initialDraftKey = buildThreadDraftKey(activeHost?.id, activeThreadId);
  const activeDraftKeyRef = useRef<string>(initialDraftKey);
  const [input, setInputState] = useState(() => (initialDraftKey ? getThreadDraft(activeHost?.id, activeThreadId) : ''));
  const inputRef = useRef<string>(input);
  inputRef.current = input;
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelDraftTimer = () => { if (draftTimerRef.current !== null) { clearTimeout(draftTimerRef.current); draftTimerRef.current = null; } };
  const setInput = (next: string) => { inputRef.current = next; setInputState(next); };
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [citedSessions, setCitedSessions] = useState<ArchivedSession[]>([]);
  const [referencedFiles, setReferencedFiles] = useState<ReferencedLocalFile[]>([]);
  const [citeOpen, setCiteOpen] = useState(false); const [citeQuery, setCiteQuery] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false); const [mentionQuery, setMentionQuery] = useState('');
  const [mentionIndex, setMentionIndex] = useState(0);

  useEffect(() => {
    const nextKey = buildThreadDraftKey(activeHost?.id, activeThreadId);
    if (nextKey === activeDraftKeyRef.current) return;
    cancelDraftTimer(); flushThreadDraftByKey(activeDraftKeyRef.current, inputRef.current);
    activeDraftKeyRef.current = nextKey;
    const restored = nextKey ? getThreadDraft(activeHost?.id, activeThreadId) : '';
    inputRef.current = restored; setInputState(restored);
    setMentionOpen(false); setMentionQuery(''); setMentionIndex(0); setCiteOpen(false); setCiteQuery('');
  }, [activeHost?.id, activeThreadId]);

  useEffect(() => {
    if (!activeDraftKeyRef.current) return;
    cancelDraftTimer();
    draftTimerRef.current = setTimeout(() => { draftTimerRef.current = null; flushThreadDraftByKey(activeDraftKeyRef.current, inputRef.current); }, DRAFT_DEBOUNCE_MS);
    return cancelDraftTimer;
  }, [input]);

  useEffect(() => {
    const onFlush = () => { cancelDraftTimer(); flushThreadDraftByKey(activeDraftKeyRef.current, inputRef.current); };
    if (typeof window !== 'undefined') window.addEventListener('beforeunload', onFlush);
    return () => { if (typeof window !== 'undefined') window.removeEventListener('beforeunload', onFlush); onFlush(); };
  }, []);

  // Keep pinned if pending attachment bar grows the composer
  useEffect(() => {
    if (autoFollowRef.current && feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [pendingAttachments.length, autoFollowRef, feedRef]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(220, Math.max(54, el.scrollHeight))}px`;
  }, [input, activeThreadId]);

  useEffect(() => {
    if (citeOpen && activeHost) listArchive('all', 'all', citeQuery);
  }, [citeOpen, citeQuery, activeHost, listArchive]);

  const addFiles = async (files: FileList | File[]) => {
    const { accepted, limitReached, oversizedNames } = partitionPendingFiles(Array.from(files), pendingAttachments.length);
    if (limitReached) { flash('单条消息最多附带 4 个文件或截图'); return; }
    for (const name of oversizedNames) flash(`${name} 超过 12MB，请压缩后再发送`);
    const added: PendingAttachment[] = [];
    for (const f of accepted) {
      const item = await readFileAsPendingAttachment(f);
      if (item) added.push(item);
    }
    if (added.length > 0) setPendingAttachments((prev) => [...prev, ...added].slice(0, MAX_PENDING_ATTACHMENTS));
  };

  const mentionCandidates = useMemo(
    () => filterMentionCandidates(activeThread, activeHost, agents, mentionQuery),
    [activeThread, activeHost, agents, mentionQuery],
  );

  const insertMention = (agentName: string) => {
    const next = applyMentionInsertion(input, textareaRef.current?.selectionStart ?? input.length, agentName);
    setInput(next.text); setMentionOpen(false); setMentionQuery(''); setMentionIndex(0);
    requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(next.cursorPos, next.cursorPos); });
  };

  const focusInputEnd = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus(); el.setSelectionRange(text.length, text.length);
    });
  };

  const handleExamplePrompt = (prompt: string, mode: 'send' | 'fill') => {
    const clean = prompt.trim();
    if (!clean) return;
    if (mode === 'fill') { focusInputEnd(clean); return; }
    if (canDirectSendExample) {
      autoFollowRef.current = true; setSessionDividerAnchor(null); setShowScrollBottom(false);
      sendMessage(clean);
      requestAnimationFrame(() => scrollToBottom(true));
      return;
    }
    focusInputEnd(clean);
    flash(resolveExamplePromptFallbackMessage(activeDmOnline, isSimple, activeDmAgent?.name, pick));
  };

  const handleSend = () => {
    if (!input.trim() && pendingAttachments.length === 0 && referencedFiles.length === 0) return;
    cancelDraftTimer();
    clearThreadDraft(activeHost?.id, activeThreadId);
    if (input.trim()) recordPromptHistory(activeHost?.id, activeThreadId, input);
    autoFollowRef.current = true; setSessionDividerAnchor(null); setShowScrollBottom(false);
    sendMessage(input, { attachments: pendingAttachments, citedSessionIds: citedSessions.map((s) => s.id), referencedFiles });
    setInput(''); setPendingAttachments([]); setCitedSessions([]); setReferencedFiles([]); setMentionOpen(false); setCiteOpen(false);
    if (activeThread && workflowPromptMode[activeThread.id]) {
      setWorkflowPromptMode((prev) => { const next = { ...prev }; delete next[activeThread.id]; return next; });
    }
    requestAnimationFrame(() => scrollToBottom(true));
  };

  const clearCurrentDraft = () => {
    cancelDraftTimer(); clearThreadDraft(activeHost?.id, activeThreadId);
    setInput(''); setMentionOpen(false); setMentionQuery(''); setCiteOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
    flash(pick('已清空当前会话草稿', 'Cleared current chat draft'));
  };

  const handleQuoteReply = (quoteBlock: string) => {
    const merged = mergeQuoteIntoDraft(inputRef.current, quoteBlock);
    if (merged) focusInputEnd(merged);
  };

  const handleCiteFile = (incoming: ReferencedLocalFile | ReferencedLocalFile[]) => {
    if (!activeThread) { flash(pick('请先选择一个对话', 'Select a conversation first')); return; }
    const plan = planCitedLocalFilesUpdate(referencedFiles, incoming, MAX_REFERENCED_FILES, pick);
    if (plan.toAdd.length > 0) {
      setReferencedFiles((prev) => {
        const seen = new Set(prev.map((x) => x.path));
        const merged = [...prev];
        for (const item of plan.toAdd) {
          if (!seen.has(item.path) && merged.length < MAX_REFERENCED_FILES) { seen.add(item.path); merged.push(item); }
        }
        return merged;
      });
    }
    if (plan.closeOverlays) {
      closeLocalFile(); closeLocalImage(); setMediaOpen(false); clearLocalImageCache();
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
    if (plan.flashMessage) flash(plan.flashMessage);
  };

  const handlePinConstraint = (rawText: string) => {
    if (!activeThread) return;
    const trimmedSnippet = formatPinnedConstraintSnippet(rawText);
    if (!trimmedSnippet) return;
    const sent = hostWS.send('workspace.rules.upsert', '', '', { workspaceId: topbarWorkspace?.id || '__general__', content: trimmedSnippet, locked: true });
    flash(sent ? pick('🔒 已存入当前空间规矩档案（本空间全员自动遵守）', '🔒 Saved to workspace rules (applies to all chats in this workspace)') : pick('主机离线，无法保存空间规矩', 'Host offline, could not save workspace rule'));
  };

  const handleAnswerPermission = (threadId: string, msgIndex: number, allow: boolean, trustTarget = false) => {
    setSessionDividerAnchor(null); answerPermission(threadId, msgIndex, allow, trustTarget);
  };

  const handleWorkflowAction = (threadId: string, action: 'approve' | 'accept_blocked' | 'retry' | 'cancel') => {
    setSessionDividerAnchor(null); sendWorkflowAction(threadId, action);
  };

  return {
    textareaRef, fileInputRef, input, setInput, pendingAttachments, setPendingAttachments,
    citedSessions, setCitedSessions, referencedFiles, setReferencedFiles, citeOpen, setCiteOpen,
    citeQuery, setCiteQuery, dragActive, setDragActive, mentionOpen, setMentionOpen,
    mentionQuery, setMentionQuery, mentionIndex, setMentionIndex, mentionCandidates, insertMention,
    addFiles, handleExamplePrompt, handleSend, clearCurrentDraft, handleQuoteReply, handleCiteFile, handlePinConstraint,
    handleAnswerPermission, handleWorkflowAction,
  };
}

export type WorkspaceChatActionsState = ReturnType<typeof useWorkspaceChatActions>;
