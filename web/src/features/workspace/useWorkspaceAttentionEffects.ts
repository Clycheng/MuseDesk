import { useEffect, useMemo, useRef } from 'react';
import { formatShortTime } from '@/features/chat/chatHelpers';
import {
  resetDocumentTitle,
  resolveFaviconMode,
  syncAppBadge,
  syncDocumentFavicon,
  syncDocumentTitle,
} from '@/lib/browserNotifications';
import type { Agent, Host, Thread, User, WorkspaceInfo } from '@/types/musedesk';
import {
  computeHostAttentionSummary,
  computeOtherWorkspacesAttention,
  resolveAttentionBadgeLevel,
  type NotifyLevel,
  type ReadStateMap,
  type SidebarFilterMode,
} from '@musedesk/core';
import {
  buildSimpleMixedChats,
  buildSortedGeekAgents,
  buildSortedGeekGroups,
  computeScopedNeedsMeStats,
  formatDmPreviewText,
  formatThreadLastText,
  resolveAggregateBadgeToneClass,
} from './workspaceAttentionHelpers';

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

  const lastText = (t?: Thread) => formatThreadLastText(t, { isSimple, pick, agentById });
  const dmPreviewText = (t?: Thread) => formatDmPreviewText(t, { isSimple, pick });
  const formatShortTimeLabel = (ts: number) => formatShortTime(ts, pick);

  const simpleMixedChats = useMemo(
    () => buildSimpleMixedChats(hostGroups, filteredAgents, threads, attentionSummary, sidebarFilter),
    [hostGroups, filteredAgents, threads, attentionSummary, sidebarFilter],
  );
  const sortedGeekGroups = useMemo(
    () => buildSortedGeekGroups(hostGroups, attentionSummary, sidebarFilter),
    [hostGroups, attentionSummary, sidebarFilter],
  );
  const sortedGeekAgents = useMemo(
    () => buildSortedGeekAgents(filteredAgents, threads, attentionSummary, sidebarFilter),
    [filteredAgents, threads, attentionSummary, sidebarFilter],
  );
  const scopedNeedsMeStats = useMemo(
    () => computeScopedNeedsMeStats(hostGroups, filteredAgents, threads, attentionSummary),
    [hostGroups, filteredAgents, threads, attentionSummary],
  );

  const hostBadgeLevel = resolveAttentionBadgeLevel(
    attentionSummary.tier1Total,
    attentionSummary.replyNeededCount,
    attentionSummary.unreadTotal,
  );
  const aggregateBadgeToneClass = resolveAggregateBadgeToneClass(hostBadgeLevel);

  return {
    attentionSummary, attentionSummaryRef, otherWorkspacesAttention, activeThreadAttention,
    activeThreadUnreadCount, notifLang, lastText, dmPreviewText, formatShortTimeLabel,
    simpleMixedChats, sortedGeekGroups, sortedGeekAgents, scopedNeedsMeStats,
    hostBadgeLevel, aggregateBadgeToneClass,
  };
}

export type WorkspaceAttentionState = ReturnType<typeof useWorkspaceAttentionEffects>;
