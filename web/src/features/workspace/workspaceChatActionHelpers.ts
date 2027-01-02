import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import { getEngineDisplayName } from '@/lib/constants';
import type { Agent, Host, PendingAttachment, ReferencedLocalFile, Thread, WorkspaceInfo } from '@/types/musedesk';
import type { SessionDividerAnchor } from './useChatFeedScrollAndJump';

export const MAX_PENDING_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 12_000_000;
export const MAX_PINNED_CONSTRAINT_LEN = 180;

export type ChatActionPickFn = (zh: string, en: string) => string;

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
  pick: ChatActionPickFn;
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
  setWorkflowPromptMode: Dispatch<SetStateAction<Record<string, 'revise' | 'supplement'>>>;
  feedRef: RefObject<HTMLDivElement | null>;
  autoFollowRef: MutableRefObject<boolean>;
  setSessionDividerAnchor: (anchor: SessionDividerAnchor | null) => void;
  setShowScrollBottom: (show: boolean) => void;
  scrollToBottom: (smooth?: boolean) => void;
}

export function filterMentionCandidates(
  activeThread: Thread | null,
  activeHost: Host | null,
  agents: Agent[],
  mentionQuery: string,
): Agent[] {
  if (!activeThread || activeThread.type !== 'group') return [];
  const q = mentionQuery.trim().toLowerCase();
  return activeThread.members
    .map((id) => agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a))
    .filter(
      (a) =>
        !q ||
        a.name.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        a.engine.toLowerCase().includes(q) ||
        getEngineDisplayName(activeHost, a.engine).toLowerCase().includes(q) ||
        (a.profile?.summary || '').toLowerCase().includes(q) ||
        (a.profile?.strengths || []).some((s) => s.toLowerCase().includes(q)),
    );
}

export function partitionPendingFiles<T extends { name: string; size: number }>(
  files: Iterable<T>,
  currentCount: number,
): { accepted: T[]; limitReached: boolean; oversizedNames: string[] } {
  const arr = Array.from(files).slice(0, Math.max(0, MAX_PENDING_ATTACHMENTS - currentCount));
  if (arr.length === 0) return { accepted: [], limitReached: true, oversizedNames: [] };
  const accepted: T[] = [];
  const oversizedNames: string[] = [];
  for (const f of arr) {
    if (f.size > MAX_ATTACHMENT_BYTES) oversizedNames.push(f.name);
    else accepted.push(f);
  }
  return { accepted, limitReached: false, oversizedNames };
}

export function resolveExamplePromptFallbackMessage(
  activeDmOnline: boolean,
  isSimple: boolean,
  activeDmAgentName: string | undefined,
  pick: ChatActionPickFn,
): string {
  if (!activeDmOnline) {
    return isSimple
      ? pick('电脑当前离线，已将示例指令填入输入框。', 'Computer is offline — prompt filled into the input box.')
      : pick('主机当前离线，已将示例指令填入输入框', 'Host is offline — prompt filled into the input box.');
  }
  const busyName = activeDmAgentName || (isSimple ? pick('成员', 'Member') : 'Agent');
  return isSimple
    ? pick(`${busyName} 正在忙碌，已将示例指令填入输入框。`, `${busyName} is busy — prompt filled into the input box.`)
    : pick('Agent 正在忙碌，已将示例指令填入输入框', 'Agent is busy — prompt filled into the input box.');
}

export function planCitedLocalFilesUpdate(
  existing: ReferencedLocalFile[],
  incoming: ReferencedLocalFile | ReferencedLocalFile[],
  maxFiles: number,
  pick: ChatActionPickFn,
): { toAdd: ReferencedLocalFile[]; closeOverlays: boolean; flashMessage: string | null } {
  const items = (Array.isArray(incoming) ? incoming : [incoming]).filter((f) => Boolean(f?.path));
  if (items.length === 0) return { toAdd: [], closeOverlays: false, flashMessage: null };

  const seen = new Set(existing.map((x) => x.path));
  const uniqueNew: ReferencedLocalFile[] = [];
  for (const item of items) {
    if (!seen.has(item.path)) {
      seen.add(item.path);
      uniqueNew.push(item);
    }
  }
  if (uniqueNew.length === 0) {
    return { toAdd: [], closeOverlays: true, flashMessage: pick('已在待引用列表中', 'Already cited in composer') };
  }
  const remainingSlots = maxFiles - existing.length;
  if (remainingSlots <= 0) {
    return {
      toAdd: [],
      closeOverlays: false,
      flashMessage: pick(`单条消息最多引用 ${maxFiles} 个文件，请先移除部分引用`, `You can cite up to ${maxFiles} files per message`),
    };
  }
  const toAdd = uniqueNew.slice(0, remainingSlots);
  const flashMessage =
    uniqueNew.length > remainingSlots
      ? pick(`已引用 ${toAdd.length} 个文件（单条消息上限 ${maxFiles} 个）`, `Cited ${toAdd.length} file(s) (max ${maxFiles} per message)`)
      : toAdd.length === 1
        ? pick(`已引用「${toAdd[0].name}」`, `Cited "${toAdd[0].name}"`)
        : pick(`已引用 ${toAdd.length} 个文件`, `Cited ${toAdd.length} files`);
  return { toAdd, closeOverlays: true, flashMessage };
}

export function formatPinnedConstraintSnippet(rawText: string, maxLen = MAX_PINNED_CONSTRAINT_LEN): string | null {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}
