import type { ClipboardEvent, Dispatch, KeyboardEvent, SetStateAction } from 'react';
import {
  MENTION_ALL_TOKEN,
  hasBroadcastAllInInput,
  matchesMentionAllQuery,
} from '@/features/chat/mentionComposer';
import { isImeComposingKeyEvent, type ImeKeyEventLike } from '@/features/chat/MentionMirrorTextarea';
import type { Agent } from '@/types/musedesk';

export type ComposerTranslateFn = (key: string, vars?: Record<string, string>) => string;
export type ComposerPickFn = (zh: string, en: string) => string;

export interface ComposerMentionState {
  groupMemberCount: number;
  showMentionAll: boolean;
  totalMentionItems: number;
  showBroadcastAllHint: boolean;
}

export function computeComposerMentionState(params: {
  isGroup: boolean;
  groupMemberNames: string[];
  mentionQuery: string;
  mentionCandidatesCount: number;
  input: string;
}): ComposerMentionState {
  const { isGroup, groupMemberNames, mentionQuery, mentionCandidatesCount, input } = params;
  const groupMemberCount = groupMemberNames.length;
  const showMentionAll = isGroup && groupMemberCount > 0 && matchesMentionAllQuery(mentionQuery);
  const totalMentionItems = (showMentionAll ? 1 : 0) + mentionCandidatesCount;
  const showBroadcastAllHint = isGroup && groupMemberCount >= 4 && hasBroadcastAllInInput(input);
  return {
    groupMemberCount,
    showMentionAll,
    totalMentionItems,
    showBroadcastAllHint,
  };
}

export type ComposerKeyEvent = Pick<KeyboardEvent<HTMLTextAreaElement>, 'key' | 'shiftKey' | 'preventDefault'> &
  ImeKeyEventLike & {
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    currentTarget?: { selectionStart?: number | null; selectionEnd?: number | null } | null;
  };

export interface ComposerKeyDownHandlerParams {
  mentionOpen: boolean;
  totalMentionItems: number;
  mentionIndex: number;
  showMentionAll: boolean;
  mentionCandidates: Agent[];
  setMentionIndex: Dispatch<SetStateAction<number>>;
  setMentionOpen: Dispatch<SetStateAction<boolean>>;
  insertMention: (name: string) => void;
  onHistoryKeyDown?: (e: ComposerKeyEvent) => boolean;
  onSend: () => void;
}

export function createComposerKeyDownHandler(params: ComposerKeyDownHandlerParams) {
  const {
    mentionOpen,
    totalMentionItems,
    mentionIndex,
    showMentionAll,
    mentionCandidates,
    setMentionIndex,
    setMentionOpen,
    insertMention,
    onHistoryKeyDown,
    onSend,
  } = params;

  return (e: ComposerKeyEvent) => {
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
    if (!imeComposing && onHistoryKeyDown?.(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !imeComposing) {
      e.preventDefault();
      onSend();
    }
  };
}

export interface ClipboardItemLike {
  kind: string;
  getAsFile: () => File | null;
}

export function extractPastedFiles(
  clipboardData: { items?: ArrayLike<ClipboardItemLike> | null } | ClipboardEvent<HTMLTextAreaElement>['clipboardData'] | null | undefined,
): File[] {
  const files: File[] = [];
  for (const item of Array.from(clipboardData?.items || [])) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  return files;
}

export function resolveComposerPlaceholder(params: {
  workflowPromptMode: 'revise' | 'supplement' | undefined;
  isGroup: boolean;
  isSimple: boolean;
  dmAgentName?: string;
  t: ComposerTranslateFn;
  pick: ComposerPickFn;
}): string {
  const { workflowPromptMode, isGroup, isSimple, dmAgentName, t, pick } = params;
  if (workflowPromptMode === 'revise') {
    return pick('输入具体修改意见，回车直接打回重做…', 'Describe the requested revisions and press Enter…');
  }
  if (workflowPromptMode === 'supplement') {
    return pick('补充缺失信息或调整要求，回车继续执行…', 'Add missing context or adjustments and press Enter…');
  }
  if (isGroup) {
    return t('wb.placeholderGroup');
  }
  return t('wb.placeholderDm', {
    name: dmAgentName || (isSimple ? pick('成员', 'Member') : 'Agent'),
  });
}
