import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { readFileAsPendingAttachment } from '@/features/chat/chatHelpers';
import { applyMentionInsertion } from '@/features/chat/mentionComposer';
import { getEngineDisplayName } from '@/lib/constants';
import { MAX_REFERENCED_FILES } from '@/lib/workspaceFiles';
import { hostWS } from '@/lib/ws';
import type { Agent, ArchivedSession, Host, PendingAttachment, ReferencedLocalFile, Thread, WorkspaceInfo } from '@/types/musedesk';
import type { SessionDividerAnchor } from './useChatFeedScrollAndJump';

export interface WorkspaceChatActionsInput {
  activeHost: Host | null;
  activeThread: Thread | null;
  activeThreadId: string | null;
  activeDmAgent: Agent | undefined;
  activeDmOnline: boolean;
  canDirectSendExample: boolean;
  topbarWorkspace: WorkspaceInfo | null;
  agents: Agent[];
  isSimple: boolean;
  pick: (zh: string, en: string) => string;
  flash: (text: string) => void;
  sendMessage: (
    text: string,
    options?: { attachments?: PendingAttachment[]; citedSessionIds?: string[]; referencedFiles?: ReferencedLocalFile[] },
  ) => void;
  answerPermission: (threadId: string, msgIndex: number, allow: boolean, trustTarget?: boolean) => void;
  sendWorkflowAction: (threadId: string, action: 'approve' | 'accept_blocked' | 'retry' | 'cancel') => void;
  listArchive: (workspaceId?: string, engine?: string, query?: string) => void;
  closeLocalFile: () => void;
  closeLocalImage: () => void;
  clearLocalImageCache: () => void;
  setMediaOpen: (open: boolean) => void;
  workflowPromptMode: Record<string, 'revise' | 'supplement'>;
  setWorkflowPromptMode: React.Dispatch<React.SetStateAction<Record<string, 'revise' | 'supplement'>>>;
  feedRef: RefObject<HTMLDivElement | null>;
  autoFollowRef: MutableRefObject<boolean>;
  setSessionDividerAnchor: (anchor: SessionDividerAnchor | null) => void;
  setShowScrollBottom: (show: boolean) => void;
  scrollToBottom: (smooth?: boolean) => void;
}

export function useWorkspaceChatActions({
  activeHost, activeThread, activeThreadId, activeDmAgent, activeDmOnline, canDirectSendExample,
  topbarWorkspace, agents, isSimple, pick, flash, sendMessage, answerPermission, sendWorkflowAction,
  listArchive, closeLocalFile, closeLocalImage, clearLocalImageCache, setMediaOpen,
  workflowPromptMode, setWorkflowPromptMode, feedRef, autoFollowRef, setSessionDividerAnchor,
  setShowScrollBottom, scrollToBottom,
}: WorkspaceChatActionsInput) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [citedSessions, setCitedSessions] = useState<ArchivedSession[]>([]);
  const [referencedFiles, setReferencedFiles] = useState<ReferencedLocalFile[]>([]);
  const [citeOpen, setCiteOpen] = useState(false);
  const [citeQuery, setCiteQuery] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionIndex, setMentionIndex] = useState(0);

  // Keep pinned if pending attachment bar grows the composer
  useEffect(() => {
    if (autoFollowRef.current && feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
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
    const arr = Array.from(files).slice(0, Math.max(0, 4 - pendingAttachments.length));
    if (arr.length === 0) { flash('单条消息最多附带 4 个文件或截图'); return; }
    const added: PendingAttachment[] = [];
    for (const f of arr) {
      if (f.size > 12_000_000) { flash(`${f.name} 超过 12MB，请压缩后再发送`); continue; }
      const item = await readFileAsPendingAttachment(f);
      if (item) added.push(item);
    }
    if (added.length > 0) setPendingAttachments((prev) => [...prev, ...added].slice(0, 4));
  };

  const mentionCandidates = useMemo(() => {
    if (!activeThread || activeThread.type !== 'group') return [];
    const q = mentionQuery.trim().toLowerCase();
    return activeThread.members
      .map((id) => agents.find((a) => a.id === id))
      .filter((a): a is Agent => Boolean(a))
      .filter((a) =>
        !q || a.name.toLowerCase().includes(q) || a.role.toLowerCase().includes(q) || a.engine.toLowerCase().includes(q) ||
        getEngineDisplayName(activeHost, a.engine).toLowerCase().includes(q) ||
        (a.profile?.summary || '').toLowerCase().includes(q) || (a.profile?.strengths || []).some((s) => s.toLowerCase().includes(q)),
      );
  }, [activeThread, activeHost, agents, mentionQuery]);

  const insertMention = (agentName: string) => {
    const cursor = textareaRef.current?.selectionStart ?? input.length;
    const next = applyMentionInsertion(input, cursor, agentName);
    setInput(next.text);
    setMentionOpen(false);
    setMentionQuery('');
    setMentionIndex(0);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.cursorPos, next.cursorPos);
    });
  };

  const focusInputEnd = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  };

  const handleExamplePrompt = (prompt: string, mode: 'send' | 'fill') => {
    const clean = prompt.trim();
    if (!clean) return;
    if (mode === 'fill') { focusInputEnd(clean); return; }
    if (canDirectSendExample) {
      autoFollowRef.current = true;
      setSessionDividerAnchor(null);
      setShowScrollBottom(false);
      sendMessage(clean);
      requestAnimationFrame(() => scrollToBottom(true));
      return;
    }
    focusInputEnd(clean);
    if (!activeDmOnline) {
      flash(
        isSimple
          ? pick('电脑当前离线，已将示例指令填入输入框。', 'Computer is offline — prompt filled into the input box.')
          : pick('主机当前离线，已将示例指令填入输入框', 'Host is offline — prompt filled into the input box.'),
      );
    } else {
      const busyName = activeDmAgent?.name || (isSimple ? pick('成员', 'Member') : 'Agent');
      flash(
        isSimple
          ? pick(`${busyName} 正在忙碌，已将示例指令填入输入框。`, `${busyName} is busy — prompt filled into the input box.`)
          : pick('Agent 正在忙碌，已将示例指令填入输入框', 'Agent is busy — prompt filled into the input box.'),
      );
    }
  };

  const handleSend = () => {
    if (!input.trim() && pendingAttachments.length === 0 && referencedFiles.length === 0) return;
    autoFollowRef.current = true;
    setSessionDividerAnchor(null);
    setShowScrollBottom(false);
    sendMessage(input, { attachments: pendingAttachments, citedSessionIds: citedSessions.map((s) => s.id), referencedFiles });
    setInput(''); setPendingAttachments([]); setCitedSessions([]); setReferencedFiles([]); setMentionOpen(false); setCiteOpen(false);
    if (activeThread && workflowPromptMode[activeThread.id]) {
      setWorkflowPromptMode((prev) => { const next = { ...prev }; delete next[activeThread.id]; return next; });
    }
    requestAnimationFrame(() => scrollToBottom(true));
  };

  const handleCiteFile = (incoming: ReferencedLocalFile | ReferencedLocalFile[]) => {
    if (!activeThread) { flash(pick('请先选择一个对话', 'Select a conversation first')); return; }
    const items = (Array.isArray(incoming) ? incoming : [incoming]).filter((f) => Boolean(f?.path));
    if (items.length === 0) return;

    const existingPaths = new Set(referencedFiles.map((x) => x.path));
    const uniqueNew = items.filter((f) => !existingPaths.has(f.path));
    const closeOverlaysAndFocus = () => {
      closeLocalFile(); closeLocalImage(); setMediaOpen(false); clearLocalImageCache();
      requestAnimationFrame(() => textareaRef.current?.focus());
    };

    if (uniqueNew.length === 0) {
      closeOverlaysAndFocus();
      flash(pick('已在待引用列表中', 'Already cited in composer'));
      return;
    }
    const remainingSlots = MAX_REFERENCED_FILES - referencedFiles.length;
    if (remainingSlots <= 0) {
      flash(pick(`单条消息最多引用 ${MAX_REFERENCED_FILES} 个文件，请先移除部分引用`, `You can cite up to ${MAX_REFERENCED_FILES} files per message`));
      return;
    }

    const toAdd = uniqueNew.slice(0, remainingSlots);
    setReferencedFiles((prev) => {
      const seen = new Set(prev.map((x) => x.path));
      const merged = [...prev];
      for (const item of toAdd) {
        if (!seen.has(item.path) && merged.length < MAX_REFERENCED_FILES) { seen.add(item.path); merged.push(item); }
      }
      return merged;
    });
    closeOverlaysAndFocus();
    if (uniqueNew.length > remainingSlots) {
      flash(pick(`已引用 ${toAdd.length} 个文件（单条消息上限 ${MAX_REFERENCED_FILES} 个）`, `Cited ${toAdd.length} file(s) (max ${MAX_REFERENCED_FILES} per message)`));
    } else if (toAdd.length === 1) {
      flash(pick(`已引用「${toAdd[0].name}」`, `Cited "${toAdd[0].name}"`));
    } else {
      flash(pick(`已引用 ${toAdd.length} 个文件`, `Cited ${toAdd.length} files`));
    }
  };

  const handlePinConstraint = (rawText: string) => {
    if (!activeThread) return;
    const cleaned = rawText.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const trimmedSnippet = cleaned.length <= 180 ? cleaned : `${cleaned.slice(0, 179).trimEnd()}…`;
    const sent = hostWS.send('workspace.rules.upsert', '', '', { workspaceId: topbarWorkspace?.id || '__general__', content: trimmedSnippet, locked: true });
    flash(sent ? pick('🔒 已存入当前空间规矩档案（本空间全员自动遵守）', '🔒 Saved to workspace rules (applies to all chats in this workspace)') : pick('主机离线，无法保存空间规矩', 'Host offline, could not save workspace rule'));
  };

  const handleAnswerPermission = (threadId: string, msgIndex: number, allow: boolean, trustTarget = false) => {
    setSessionDividerAnchor(null);
    answerPermission(threadId, msgIndex, allow, trustTarget);
  };

  const handleWorkflowAction = (threadId: string, action: 'approve' | 'accept_blocked' | 'retry' | 'cancel') => {
    setSessionDividerAnchor(null);
    sendWorkflowAction(threadId, action);
  };

  return {
    textareaRef, fileInputRef, input, setInput, pendingAttachments, setPendingAttachments,
    citedSessions, setCitedSessions, referencedFiles, setReferencedFiles, citeOpen, setCiteOpen,
    citeQuery, setCiteQuery, dragActive, setDragActive, mentionOpen, setMentionOpen,
    mentionQuery, setMentionQuery, mentionIndex, setMentionIndex, mentionCandidates, insertMention,
    addFiles, handleExamplePrompt, handleSend, handleCiteFile, handlePinConstraint,
    handleAnswerPermission, handleWorkflowAction,
  };
}

export type WorkspaceChatActionsState = ReturnType<typeof useWorkspaceChatActions>;
