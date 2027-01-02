import type { Dispatch, RefObject, SetStateAction } from 'react';
import { findActiveMentionQuery } from '@/features/chat/mentionComposer';
import type { QueuedMessageItem } from '@/stores/useWorkspaceStore';
import type {
  Agent,
  ArchivedSession,
  EngineKey,
  Host,
  PendingAttachment,
  ReferencedLocalFile,
  Thread,
} from '@/types/musedesk';

export const COMPOSER_FILE_ACCEPT = 'image/*,.txt,.md,.json,.csv,.log,.ts,.tsx,.js,.py,.go,.sql,.yaml,.yml,.pdf';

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
  onClearDraft?: () => void;
}

export function hasComposerPayload(input: string, pendingAttachmentsCount: number, referencedFilesCount: number): boolean {
  return Boolean(input.trim() || pendingAttachmentsCount > 0 || referencedFilesCount > 0);
}

export function resolveGroupMemberNames(
  isGroup: boolean,
  members: string[],
  agentById: (id?: string) => Agent | undefined,
): string[] {
  if (!isGroup) return [];
  return members.map((id) => agentById(id)?.name).filter((n): n is string => Boolean(n));
}

export interface MentionQueryTransition {
  open: boolean;
  query?: string;
  resetIndex?: boolean;
}

export function resolveMentionQueryTransition(params: {
  mode: 'change' | 'selection';
  isGroup: boolean;
  mentionOpen: boolean;
  value: string;
  cursorPos: number;
}): MentionQueryTransition | null {
  const { mode, isGroup, mentionOpen, value, cursorPos } = params;
  if (!isGroup) return null;
  if (mode === 'selection' && !mentionOpen) return null;
  const active = findActiveMentionQuery(value, cursorPos);
  if (!active) return { open: false };
  return mode === 'change' ? { open: true, query: active.query, resetIndex: true } : { open: true, query: active.query };
}
