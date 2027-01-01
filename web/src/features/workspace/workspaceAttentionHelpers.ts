import { isEmptyDmConversation, threadLastTs } from '@/features/chat/chatHelpers';
import { extractUserMessageFileRefs } from '@/lib/workspaceFiles';
import type { Agent, ChatMessage, Thread } from '@/types/musedesk';
import {
  compareThreadsForSidebar,
  isNeedsMeAttention,
  type HostAttentionSummary,
  type resolveAttentionBadgeLevel,
  type SidebarFilterMode,
  type ThreadAttentionInfo,
} from '@musedesk/core';

export type PickText = (zh: string, en: string) => string;

export type SimpleMixedChatEntry =
  | { kind: 'group'; thread: Thread; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number }
  | { kind: 'dm'; thread: Thread; agent: Agent; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number };

export interface SortedGeekAgentEntry {
  a: Agent; dm: Thread | undefined; order: number; info: ThreadAttentionInfo | undefined;
}

export interface ScopedNeedsMeStats {
  count: number; hasTier1: boolean; unreadCount: number; unreadThreadIds: string[];
}

export function formatWorkspaceMessagePreview(rawText: string, pick: PickText): string {
  const parsed = extractUserMessageFileRefs(rawText || '');
  if (parsed.refs.length === 0) return rawText;
  const label = parsed.refs.length === 1
    ? `[${parsed.refs[0].name}]`
    : pick(`[${parsed.refs[0].name} 等 ${parsed.refs.length} 个文件]`, `[${parsed.refs[0].name} +${parsed.refs.length - 1}]`);
  return parsed.body ? `${label} ${parsed.body}` : label;
}

function formatRelayReceiptPreview(receipts: NonNullable<ChatMessage['relayReceipts']>, pick: PickText): string {
  const last = receipts[receipts.length - 1];
  if (!last) return '';
  return last.mode === 'handoff'
    ? pick(`已转交 ${last.targetName}`, `Handed off to ${last.targetName}`)
    : pick(`已通知 ${last.targetName}`, `Notified ${last.targetName}`);
}

function formatAdminReceiptPreview(receipts: NonNullable<ChatMessage['adminReceipts']>, pick: PickText): string {
  const last = receipts[receipts.length - 1];
  if (!last) return '';
  return last.status === 'partial_failed'
    ? pick(`部分已完成 · ${last.summary}`, `Partially completed · ${last.summary}`)
    : pick(`已完成组建 · ${last.summary}`, `Created · ${last.summary}`);
}

export function findLastPreviewMessage(t: Thread): ChatMessage | undefined {
  return [...t.messages].reverse().find(
    (x) =>
      x.from !== 'system' &&
      (x.text.trim() !== '' || Boolean(x.relayMeta) || Boolean(x.relayReceipts?.length) || Boolean(x.adminReceipts?.length)),
  );
}

export function extractPreviewText(m: ChatMessage, pick: PickText): string {
  if (m.text.trim() !== '') return formatWorkspaceMessagePreview(m.text, pick);
  if (m.adminReceipts?.length) return formatAdminReceiptPreview(m.adminReceipts, pick);
  if (m.relayReceipts?.length) return formatRelayReceiptPreview(m.relayReceipts, pick);
  return '';
}

function formatRelayMetaText(m: ChatMessage, preview: string, isSimple: boolean, pick: PickText): string {
  const fromName = m.relayMeta?.fromAgentName || (isSimple ? pick('成员', 'Member') : 'Agent');
  return m.relayMeta?.mode === 'handoff'
    ? pick(`[转交] ${fromName}：${preview}`, `[Handoff] ${fromName}: ${preview}`)
    : pick(`[转达] ${fromName}：${preview}`, `[Relayed] ${fromName}: ${preview}`);
}

export function formatThreadLastText(
  t: Thread | undefined,
  opts: { isSimple: boolean; pick: PickText; agentById: (id?: string) => Agent | undefined },
): string {
  if (!t) return '';
  const m = findLastPreviewMessage(t);
  if (!m) return opts.pick('暂无消息', 'No messages yet');
  const preview = extractPreviewText(m, opts.pick);
  if (m.relayMeta) return formatRelayMetaText(m, preview, opts.isSimple, opts.pick);
  const who = m.from === 'user' ? opts.pick('我', 'You') : opts.agentById(m.from)?.name || (opts.isSimple ? opts.pick('成员', 'Member') : 'Agent');
  return t.type === 'group' ? `${who}：${preview}` : preview;
}

export function formatDmPreviewText(t: Thread | undefined, opts: { isSimple: boolean; pick: PickText }): string {
  if (!t || isEmptyDmConversation(t)) return '';
  const m = findLastPreviewMessage(t);
  if (!m) return '';
  const preview = extractPreviewText(m, opts.pick);
  if (m.relayMeta) return formatRelayMetaText(m, preview, opts.isSimple, opts.pick);
  return m.from === 'user' ? `${opts.pick('我', 'You')}：${preview}` : preview;
}

export function buildSimpleMixedChats(
  hostGroups: readonly Thread[], filteredAgents: readonly Agent[], threads: readonly Thread[],
  attentionSummary: HostAttentionSummary, sidebarFilter: SidebarFilterMode,
): SimpleMixedChatEntry[] {
  const list: SimpleMixedChatEntry[] = [];
  let order = 0;
  for (const g of hostGroups) {
    const info = attentionSummary.byThreadId[g.id];
    if (sidebarFilter === 'needs_me' && !isNeedsMeAttention(info)) continue;
    list.push({ kind: 'group', thread: g, info, lastTs: info?.lastActivityTs || threadLastTs(g), busy: g.typing.length > 0, order: order++ });
  }
  for (const a of filteredAgents) {
    const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
    if (!dm) continue;
    const info = attentionSummary.byThreadId[dm.id];
    if (sidebarFilter === 'needs_me' && !isNeedsMeAttention(info)) continue;
    list.push({
      kind: 'dm', thread: dm, agent: a, info, lastTs: info?.lastActivityTs || threadLastTs(dm),
      busy: a.status === 'working' || a.status === 'waiting' || dm.typing.length > 0, order: order++,
    });
  }
  list.sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter));
  return list;
}

export function buildSortedGeekGroups(
  hostGroups: readonly Thread[], attentionSummary: HostAttentionSummary, sidebarFilter: SidebarFilterMode,
): Thread[] {
  return hostGroups
    .map((t, order) => ({ t, order, info: attentionSummary.byThreadId[t.id] }))
    .filter((item) => sidebarFilter === 'all' || isNeedsMeAttention(item.info))
    .sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter))
    .map((item) => item.t);
}

export function buildSortedGeekAgents(
  filteredAgents: readonly Agent[], threads: readonly Thread[],
  attentionSummary: HostAttentionSummary, sidebarFilter: SidebarFilterMode,
): SortedGeekAgentEntry[] {
  return filteredAgents
    .map((a, order) => {
      const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
      return { a, dm, order, info: dm ? attentionSummary.byThreadId[dm.id] : undefined };
    })
    .filter((item) => Boolean(item.dm))
    .filter((item) => sidebarFilter === 'all' || isNeedsMeAttention(item.info))
    .sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter));
}

export function computeScopedNeedsMeStats(
  hostGroups: readonly Thread[], filteredAgents: readonly Agent[],
  threads: readonly Thread[], attentionSummary: HostAttentionSummary,
): ScopedNeedsMeStats {
  let count = 0; let hasTier1 = false; let unreadCount = 0;
  const unreadThreadIds: string[] = [];
  const collect = (id: string) => {
    const info = attentionSummary.byThreadId[id];
    if (isNeedsMeAttention(info)) { count += 1; if (info?.tier === 1) hasTier1 = true; }
    if ((info?.unreadCount ?? 0) > 0) { unreadCount += info!.unreadCount; unreadThreadIds.push(id); }
  };
  for (const g of hostGroups) collect(g.id);
  for (const a of filteredAgents) {
    const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
    if (dm) collect(dm.id);
  }
  return { count, hasTier1, unreadCount, unreadThreadIds };
}

export function resolveAggregateBadgeToneClass(level: ReturnType<typeof resolveAttentionBadgeLevel>): string {
  if (level === 'urgent') return 'bg-[#d92d20] text-white dark:bg-[#dc2626]';
  if (level === 'reply') return 'bg-[var(--accent)] text-white dark:bg-[#0068d6]';
  return 'bg-[#e5e7eb] text-[#374151] dark:bg-white/16 dark:text-[#e5e7eb]';
}
