import { useEffect, useMemo, useRef } from 'react';
import { formatShortTime, isEmptyDmConversation, threadLastTs } from '@/features/chat/chatHelpers';
import {
  resetDocumentTitle,
  resolveFaviconMode,
  syncAppBadge,
  syncDocumentFavicon,
  syncDocumentTitle,
} from '@/lib/browserNotifications';
import { extractUserMessageFileRefs } from '@/lib/workspaceFiles';
import type { Agent, ChatMessage, Host, Thread, User, WorkspaceInfo } from '@/types/musedesk';
import {
  compareThreadsForSidebar,
  computeHostAttentionSummary,
  computeOtherWorkspacesAttention,
  isNeedsMeAttention,
  resolveAttentionBadgeLevel,
  type NotifyLevel,
  type ReadStateMap,
  type SidebarFilterMode,
  type ThreadAttentionInfo,
} from '@musedesk/core';

export interface WorkspaceAttentionEffectsInput {
  user: User | null;
  activeHost: Host | null;
  activeThread: Thread | null;
  hostThreads: Thread[];
  hostGroups: Thread[];
  filteredAgents: Agent[];
  threads: Thread[];
  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  readState: ReadStateMap;
  notifyLevel: NotifyLevel;
  isSimple: boolean;
  sidebarFilter: SidebarFilterMode;
  locale: string;
  pick: (zh: string, en: string) => string;
  agentById: (id?: string) => Agent | undefined;
}

export function useWorkspaceAttentionEffects({
  user, activeHost, activeThread, hostThreads, hostGroups, filteredAgents,
  threads, workspaces, selectedWorkspaceId, readState, notifyLevel,
  isSimple, sidebarFilter, locale, pick, agentById,
}: WorkspaceAttentionEffectsInput) {
  const attentionSummary = useMemo(
    () => computeHostAttentionSummary(hostThreads, readState, workspaces),
    [hostThreads, readState, workspaces],
  );
  const attentionSummaryRef = useRef(attentionSummary);
  attentionSummaryRef.current = attentionSummary;

  const otherWorkspacesAttention = useMemo(
    () => computeOtherWorkspacesAttention(attentionSummary, selectedWorkspaceId),
    [attentionSummary, selectedWorkspaceId],
  );
  const activeThreadAttention = activeThread ? attentionSummary.byThreadId[activeThread.id] : undefined;
  const activeThreadUnreadCount = activeThreadAttention?.unreadCount ?? 0;
  const notifLang: 'zh' | 'en' = locale === 'zh-CN' ? 'zh' : 'en';

  useEffect(() => {
    if (!user || !activeHost) {
      resetDocumentTitle(notifLang);
      syncDocumentFavicon('none');
      syncAppBadge(attentionSummary, 'mute');
      return;
    }
    syncDocumentTitle(attentionSummary, notifyLevel, notifLang);
    syncDocumentFavicon(resolveFaviconMode(attentionSummary, notifyLevel));
    syncAppBadge(attentionSummary, notifyLevel);
  }, [user, activeHost, attentionSummary, notifyLevel, notifLang]);

  useEffect(() => {
    return () => {
      resetDocumentTitle(notifLang);
      syncDocumentFavicon('none');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formatMessagePreview = (rawText: string) => {
    const parsed = extractUserMessageFileRefs(rawText || '');
    if (parsed.refs.length === 0) return rawText;
    const label =
      parsed.refs.length === 1
        ? `[${parsed.refs[0].name}]`
        : pick(`[${parsed.refs[0].name} 等 ${parsed.refs.length} 个文件]`, `[${parsed.refs[0].name} +${parsed.refs.length - 1}]`);
    return parsed.body ? `${label} ${parsed.body}` : label;
  };

  const formatRelayReceiptPreview = (receipts: NonNullable<ChatMessage['relayReceipts']>) => {
    const last = receipts[receipts.length - 1];
    if (!last) return '';
    return last.mode === 'handoff'
      ? pick(`已转交 ${last.targetName}`, `Handed off to ${last.targetName}`)
      : pick(`已通知 ${last.targetName}`, `Notified ${last.targetName}`);
  };

  const formatAdminReceiptPreview = (receipts: NonNullable<ChatMessage['adminReceipts']>) => {
    const last = receipts[receipts.length - 1];
    if (!last) return '';
    return last.status === 'partial_failed'
      ? pick(`部分已完成 · ${last.summary}`, `Partially completed · ${last.summary}`)
      : pick(`已完成组建 · ${last.summary}`, `Created · ${last.summary}`);
  };

  const findLastPreviewMessage = (t: Thread) =>
    [...t.messages]
      .reverse()
      .find(
        (x) =>
          x.from !== 'system' &&
          (x.text.trim() !== '' ||
            Boolean(x.relayMeta) ||
            Boolean(x.relayReceipts && x.relayReceipts.length > 0) ||
            Boolean(x.adminReceipts && x.adminReceipts.length > 0)),
      );

  const extractPreviewText = (m: ChatMessage) =>
    m.text.trim() !== ''
      ? formatMessagePreview(m.text)
      : m.adminReceipts && m.adminReceipts.length > 0
        ? formatAdminReceiptPreview(m.adminReceipts)
        : m.relayReceipts && m.relayReceipts.length > 0
          ? formatRelayReceiptPreview(m.relayReceipts)
          : '';

  const formatRelayMetaText = (m: ChatMessage, preview: string) => {
    const fromName = m.relayMeta?.fromAgentName || (isSimple ? pick('成员', 'Member') : 'Agent');
    if (m.relayMeta?.mode === 'handoff') {
      return pick(`[转交] ${fromName}：${preview}`, `[Handoff] ${fromName}: ${preview}`);
    }
    return pick(`[转达] ${fromName}：${preview}`, `[Relayed] ${fromName}: ${preview}`);
  };

  const lastText = (t?: Thread) => {
    if (!t) return '';
    const m = findLastPreviewMessage(t);
    if (!m) return pick('暂无消息', 'No messages yet');
    const preview = extractPreviewText(m);
    if (m.relayMeta) return formatRelayMetaText(m, preview);
    const who = m.from === 'user' ? pick('我', 'You') : agentById(m.from)?.name || (isSimple ? pick('成员', 'Member') : 'Agent');
    return t.type === 'group' ? `${who}：${preview}` : preview;
  };

  const dmPreviewText = (t?: Thread) => {
    if (!t || isEmptyDmConversation(t)) return '';
    const m = findLastPreviewMessage(t);
    if (!m) return '';
    const preview = extractPreviewText(m);
    if (m.relayMeta) return formatRelayMetaText(m, preview);
    return m.from === 'user' ? `${pick('我', 'You')}：${preview}` : preview;
  };

  const formatShortTimeLabel = (ts: number) => formatShortTime(ts, pick);

  const simpleMixedChats = useMemo(() => {
    type ChatEntry =
      | { kind: 'group'; thread: Thread; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number }
      | { kind: 'dm'; thread: Thread; agent: Agent; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number };
    const list: ChatEntry[] = [];
    let order = 0;
    for (const g of hostGroups) {
      const info = attentionSummary.byThreadId[g.id];
      if (sidebarFilter === 'needs_me' && !isNeedsMeAttention(info)) continue;
      list.push({
        kind: 'group', thread: g, info, lastTs: info?.lastActivityTs || threadLastTs(g),
        busy: g.typing.length > 0, order: order++,
      });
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
  }, [hostGroups, filteredAgents, threads, attentionSummary, sidebarFilter]);

  const sortedGeekGroups = useMemo(() => {
    return hostGroups
      .map((t, order) => ({ t, order, info: attentionSummary.byThreadId[t.id] }))
      .filter((item) => sidebarFilter === 'all' || isNeedsMeAttention(item.info))
      .sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter))
      .map((item) => item.t);
  }, [hostGroups, attentionSummary, sidebarFilter]);

  const sortedGeekAgents = useMemo(() => {
    return filteredAgents
      .map((a, order) => {
        const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
        const info = dm ? attentionSummary.byThreadId[dm.id] : undefined;
        return { a, dm, order, info };
      })
      .filter((item) => Boolean(item.dm))
      .filter((item) => sidebarFilter === 'all' || isNeedsMeAttention(item.info))
      .sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter));
  }, [filteredAgents, threads, attentionSummary, sidebarFilter]);

  const scopedNeedsMeStats = useMemo(() => {
    let count = 0;
    let hasTier1 = false;
    let unreadCount = 0;
    const unreadThreadIds: string[] = [];
    for (const g of hostGroups) {
      const info = attentionSummary.byThreadId[g.id];
      if (isNeedsMeAttention(info)) { count += 1; if (info?.tier === 1) hasTier1 = true; }
      if ((info?.unreadCount ?? 0) > 0) { unreadCount += info!.unreadCount; unreadThreadIds.push(g.id); }
    }
    for (const a of filteredAgents) {
      const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
      if (!dm) continue;
      const info = attentionSummary.byThreadId[dm.id];
      if (isNeedsMeAttention(info)) { count += 1; if (info?.tier === 1) hasTier1 = true; }
      if ((info?.unreadCount ?? 0) > 0) { unreadCount += info!.unreadCount; unreadThreadIds.push(dm.id); }
    }
    return { count, hasTier1, unreadCount, unreadThreadIds };
  }, [hostGroups, filteredAgents, threads, attentionSummary]);

  const hostBadgeLevel = resolveAttentionBadgeLevel(
    attentionSummary.tier1Total,
    attentionSummary.replyNeededCount,
    attentionSummary.unreadTotal,
  );
  const aggregateBadgeToneClass =
    hostBadgeLevel === 'urgent'
      ? 'bg-[#d92d20] text-white dark:bg-[#dc2626]'
      : hostBadgeLevel === 'reply'
        ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
        : 'bg-[#e5e7eb] text-[#374151] dark:bg-white/16 dark:text-[#e5e7eb]';

  return {
    attentionSummary, attentionSummaryRef, otherWorkspacesAttention, activeThreadAttention,
    activeThreadUnreadCount, notifLang, lastText, dmPreviewText, formatShortTimeLabel,
    simpleMixedChats, sortedGeekGroups, sortedGeekAgents, scopedNeedsMeStats,
    hostBadgeLevel, aggregateBadgeToneClass,
  };
}

export type WorkspaceAttentionState = ReturnType<typeof useWorkspaceAttentionEffects>;
