import type { ThreadAttentionInfo } from '@musedesk/core';
import { filterWorkspaceAgents, filterWorkspaceGroups } from '@/features/sidebar/workspaceScope';
import { isImeComposingKeyEvent } from '@/lib/imeGuard';
import type { Agent, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface CommandPaletteItem {
  kind: 'group' | 'dm';
  threadId: string;
  rawId: string;
  title: string;
  subtitle: string;
  pinned: boolean;
  unreadCount: number;
  hasAttention: boolean;
  isWorking: boolean;
  memberCount?: number;
  agent?: Agent;
  group?: Thread;
}

export interface PaletteKeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

export function shouldIgnorePaletteKeyEvent(e: PaletteKeyLike): boolean {
  return isImeComposingKeyEvent(e);
}

export function isCommandPaletteShortcut(e: PaletteKeyLike): boolean {
  if (shouldIgnorePaletteKeyEvent(e)) return false;
  if (e.altKey) return false;
  if (!e.metaKey && !e.ctrlKey) return false;
  return e.key.toLowerCase() === 'k';
}

export function stepPaletteIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  const normalized = current < 0 || current >= total ? 0 : current;
  return (normalized + delta + total) % total;
}

export function buildCommandPaletteItems(params: {
  hostId: string | undefined;
  hostAgents: Agent[];
  hostThreads: Thread[];
  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  pinnedIds: readonly string[];
  attentionByThreadId: Record<string, ThreadAttentionInfo | undefined>;
  query: string;
}): CommandPaletteItem[] {
  const {
    hostId,
    hostAgents,
    hostThreads,
    workspaces,
    selectedWorkspaceId,
    pinnedIds,
    attentionByThreadId,
    query,
  } = params;
  if (!hostId) return [];

  const scopedAgents = hostAgents.filter((a) => a.hostId === hostId);
  const scopedThreads = hostThreads.filter((t) => t.hostId === hostId);
  const pinRank = new Map<string, number>();
  pinnedIds.forEach((id, idx) => {
    if (!pinRank.has(id)) pinRank.set(id, idx);
  });

  const matchedGroups = filterWorkspaceGroups(
    scopedThreads,
    hostId,
    scopedAgents,
    selectedWorkspaceId,
    workspaces,
    query,
  );
  const matchedAgents = filterWorkspaceAgents(
    scopedAgents,
    scopedThreads,
    selectedWorkspaceId,
    workspaces,
    query,
  );

  const dmByAgentId = new Map<string, Thread>();
  for (const th of scopedThreads) {
    if (th.type === 'dm' && th.agentId && !dmByAgentId.has(th.agentId)) {
      dmByAgentId.set(th.agentId, th);
    }
  }

  const items: Array<{ item: CommandPaletteItem; order: number; pinIdx: number }> = [];
  let order = 0;

  for (const g of matchedGroups) {
    const info = attentionByThreadId[g.id];
    const unreadCount = info?.unreadCount ?? 0;
    const hasAttention = Boolean(info && (info.kind !== 'none' || unreadCount > 0));
    const pinIdx = pinRank.has(g.id) ? (pinRank.get(g.id) as number) : Number.MAX_SAFE_INTEGER;
    items.push({
      order: order++,
      pinIdx,
      item: {
        kind: 'group',
        threadId: g.id,
        rawId: g.rawId || g.id,
        title: g.name,
        subtitle: `${g.members.length} 位成员`,
        pinned: pinIdx !== Number.MAX_SAFE_INTEGER,
        unreadCount,
        hasAttention,
        isWorking: g.typing.length > 0 || g.workflow?.status === 'running',
        memberCount: g.members.length,
        group: g,
      },
    });
  }

  for (const a of matchedAgents) {
    const dm = dmByAgentId.get(a.id);
    if (!dm) continue;
    const info = attentionByThreadId[dm.id];
    const unreadCount = info?.unreadCount ?? 0;
    const hasAttention = Boolean(info && (info.kind !== 'none' || unreadCount > 0));
    const pinIdx = pinRank.has(dm.id) ? (pinRank.get(dm.id) as number) : Number.MAX_SAFE_INTEGER;
    items.push({
      order: order++,
      pinIdx,
      item: {
        kind: 'dm',
        threadId: dm.id,
        rawId: a.rawId || a.id,
        title: a.name,
        subtitle: a.profile?.summary || a.role || 'AI 员工',
        pinned: pinIdx !== Number.MAX_SAFE_INTEGER,
        unreadCount,
        hasAttention,
        isWorking: a.status === 'working' || a.status === 'waiting' || dm.typing.length > 0,
        agent: a,
      },
    });
  }

  items.sort((a, b) => {
    if (a.pinIdx !== b.pinIdx) return a.pinIdx - b.pinIdx;
    return a.order - b.order;
  });

  return items.map((entry) => entry.item);
}
