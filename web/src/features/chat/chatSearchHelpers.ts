import { isHiddenCompletedApproval as defaultIsHiddenCompletedApproval } from '@/features/chat/workspaceHelpers';
import type { Agent, ChatMessage } from '@/types/musedesk';

export interface ChatSearchSenderOption {
  id: string;
  label: string;
}

export interface ChatSearchMatch {
  messageId: string;
  dbId?: number;
  origIdx: number;
  from: string;
}

export interface SearchThreadMessagesOptions {
  query?: string;
  senderId?: string;
  isHiddenCompletedApproval?: (m: ChatMessage) => boolean;
}

function attachmentBasename(rawName?: string): string {
  const parts = (rawName ?? '').split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

function isSearchableMessage(msg: ChatMessage, isHiddenApproval: (m: ChatMessage) => boolean): boolean {
  if (isHiddenApproval(msg)) return false;
  return Boolean(msg.text?.trim()) || (msg.attachments?.length ?? 0) > 0 || (msg.citations?.length ?? 0) > 0;
}

function resolveSenderOptionLabel(msg: ChatMessage, agents: Agent[], isZh: boolean): string {
  if (msg.from === 'user') return isZh ? '我' : 'User';
  if (msg.from === 'system') return isZh ? '系统' : 'System';
  if (msg.from === 'relay') return isZh ? '协作中继' : 'Relay';
  const agent = agents.find((a) => a.id === msg.from || a.rawId === msg.from);
  return (agent?.name || msg.senderName || msg.from).trim() || (isZh ? 'AI 成员' : 'Agent');
}

export function countSearchableLoadedMessages(
  messages: ChatMessage[],
  isHiddenApproval: (m: ChatMessage) => boolean = defaultIsHiddenCompletedApproval,
): number {
  let count = 0;
  for (const m of messages) {
    if (isSearchableMessage(m, isHiddenApproval)) count += 1;
  }
  return count;
}

export function collectThreadSearchSenders(
  messages: ChatMessage[],
  agents: Agent[],
  isZh: boolean,
  isHiddenApproval: (m: ChatMessage) => boolean = defaultIsHiddenCompletedApproval,
): ChatSearchSenderOption[] {
  const seen = new Set<string>();
  const out: ChatSearchSenderOption[] = [];
  for (const m of messages) {
    if (!isSearchableMessage(m, isHiddenApproval) || !m.from || seen.has(m.from)) continue;
    seen.add(m.from);
    out.push({ id: m.from, label: resolveSenderOptionLabel(m, agents, isZh) });
  }
  return out;
}

function matchesKeyword(msg: ChatMessage, needle: string): boolean {
  if ((msg.text ?? '').toLowerCase().includes(needle)) return true;
  for (const att of msg.attachments ?? []) {
    if (attachmentBasename(att.name).toLowerCase().includes(needle)) return true;
  }
  for (const cit of msg.citations ?? []) {
    if ((cit.title ?? '').toLowerCase().includes(needle)) return true;
  }
  return false;
}

export function searchThreadMessages(messages: ChatMessage[], options: SearchThreadMessagesOptions): ChatSearchMatch[] {
  const needle = (options.query ?? '').trim().toLowerCase();
  const senderId = (options.senderId ?? '').trim();
  if (!needle && !senderId) return [];

  const isHiddenApproval = options.isHiddenCompletedApproval ?? defaultIsHiddenCompletedApproval;
  const matches: ChatSearchMatch[] = [];
  for (let origIdx = 0; origIdx < messages.length; origIdx += 1) {
    const m = messages[origIdx];
    if (!isSearchableMessage(m, isHiddenApproval)) continue;
    if (senderId && m.from !== senderId) continue;
    if (needle && !matchesKeyword(m, needle)) continue;
    matches.push({ messageId: m.id, dbId: m.dbId, origIdx, from: m.from });
  }
  return matches;
}

export function stepSearchMatchIndex(currentIdx: number, total: number, dir: 'prev' | 'next'): number {
  if (total <= 0) return -1;
  if (currentIdx < 0 || currentIdx >= total) return dir === 'prev' ? total - 1 : 0;
  return dir === 'next' ? (currentIdx + 1) % total : (currentIdx - 1 + total) % total;
}
