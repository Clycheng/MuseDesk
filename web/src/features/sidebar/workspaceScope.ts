import type { Agent, Thread, WorkspaceInfo } from '@/types/musedesk';

export const GENERAL_WORKSPACE_ID = '__general__';

export function normalizeWorkspacePath(path?: string): string {
  const trimmed = (path || '').trim();
  if (!trimmed) return '';
  if (trimmed === '/' || /^[A-Za-z]:[\\/]?$/.test(trimmed)) return trimmed;
  return trimmed.replace(/[\\/]+$/, '');
}

export function isPathWithinWorkspaceRoot(wsPath?: string, rootPath?: string): boolean {
  const target = normalizeWorkspacePath(wsPath);
  const root = normalizeWorkspacePath(rootPath);
  if (!target || !root) return false;
  if (target === root) return true;
  if (root === '/') return target.startsWith('/');
  return target.startsWith(`${root}/`) || target.startsWith(`${root}\\`);
}

export function isRealNamedWorkspace(w: WorkspaceInfo): boolean {
  return Boolean(w.id && w.id !== 'ws_shared' && w.id !== GENERAL_WORKSPACE_ID);
}

export function findBestMatchingWorkspace(
  wsPath: string | undefined,
  workspaces: WorkspaceInfo[],
): WorkspaceInfo | null {
  const target = normalizeWorkspacePath(wsPath);
  if (!target) return null;
  let best: WorkspaceInfo | null = null;
  let bestLen = -1;
  for (const w of workspaces) {
    if (!isRealNamedWorkspace(w)) continue;
    const root = normalizeWorkspacePath(w.rootPath);
    if (!root || !isPathWithinWorkspaceRoot(target, root)) continue;
    if (root.length > bestLen) {
      best = w;
      bestLen = root.length;
    }
  }
  return best;
}

export function matchesSelectedWorkspace(
  selectedWorkspaceId: string,
  workspaces: WorkspaceInfo[],
  wsPath?: string,
  wsId?: string,
): boolean {
  const sel = (selectedWorkspaceId || 'all').trim();
  if (!sel || sel === 'all') return true;

  const realById = new Map<string, WorkspaceInfo>();
  for (const w of workspaces) {
    if (isRealNamedWorkspace(w)) {
      realById.set(w.id, w);
    }
  }

  const cleanWsId = (wsId || '').trim();

  if (sel === GENERAL_WORKSPACE_ID) {
    if (cleanWsId === GENERAL_WORKSPACE_ID || cleanWsId === 'ws_shared') return true;
    if (cleanWsId && realById.has(cleanWsId)) return false;
    return findBestMatchingWorkspace(wsPath, workspaces) === null;
  }

  const activeWs = realById.get(sel);
  if (!activeWs) return true;

  if (cleanWsId) {
    if (cleanWsId === activeWs.id) return true;
    if (cleanWsId === GENERAL_WORKSPACE_ID || cleanWsId === 'ws_shared' || realById.has(cleanWsId)) {
      return false;
    }
  }

  const best = findBestMatchingWorkspace(wsPath, workspaces);
  return best?.id === activeWs.id;
}

export function reconcileSelectedWorkspaceId(
  persistedId: string | null | undefined,
  workspaces: WorkspaceInfo[],
): string {
  const clean = (persistedId || '').trim();
  if (!clean || clean === 'all') return 'all';
  if (clean === GENERAL_WORKSPACE_ID) return GENERAL_WORKSPACE_ID;
  if (workspaces.some((w) => isRealNamedWorkspace(w) && w.id === clean)) {
    return clean;
  }
  return 'all';
}

export function selectedWorkspaceStorageKey(hostId: string): string {
  return `musedesk.selectedWorkspace.v1:${hostId}`;
}

export function filterWorkspaceAgents(
  hostAgents: Agent[],
  threads: Thread[],
  selectedWorkspaceId: string,
  workspaces: WorkspaceInfo[],
  search: string,
): Agent[] {
  const dmWorkspaceByAgentId = new Map<string, string | undefined>();
  for (const t of threads) {
    if (t.type === 'dm' && t.agentId && !dmWorkspaceByAgentId.has(t.agentId)) {
      dmWorkspaceByAgentId.set(t.agentId, t.workspaceId);
    }
  }
  const q = search.trim().toLowerCase();
  return hostAgents.filter(
    (a) =>
      matchesSelectedWorkspace(selectedWorkspaceId, workspaces, a.workspace, dmWorkspaceByAgentId.get(a.id)) &&
      (!q ||
        a.name.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        (a.profile?.summary || '').toLowerCase().includes(q) ||
        (a.profile?.strengths || []).some((s) => s.toLowerCase().includes(q))),
  );
}

export function filterWorkspaceGroups(
  threads: Thread[],
  hostId: string | undefined,
  hostAgents: Agent[],
  selectedWorkspaceId: string,
  workspaces: WorkspaceInfo[],
  search: string,
): Thread[] {
  if (!hostId) return [];
  const q = search.trim().toLowerCase();
  const agentNameById = q ? new Map<string, string>() : null;
  if (agentNameById) {
    for (const a of hostAgents) {
      const lower = a.name.toLowerCase();
      agentNameById.set(a.id, lower);
      if (a.rawId) agentNameById.set(a.rawId, lower);
    }
  }
  return threads.filter((t) => {
    if (t.type !== 'group' || t.hostId !== hostId) return false;
    if (!matchesSelectedWorkspace(selectedWorkspaceId, workspaces, t.workspace, t.workspaceId)) return false;
    if (!q) return true;
    if (t.name.toLowerCase().includes(q)) return true;
    return t.members.some((mid) => (agentNameById?.get(mid) || '').includes(q));
  });
}

export const DEFAULT_VISIBLE_DM_LIMIT = 8;

export interface FoldableDmCandidate {
  threadId: string;
  hasAttention: boolean;
  isWorking: boolean;
}

export interface DmFoldResult<T> {
  visible: T[];
  hidden: T[];
  isFolded: boolean;
}

/**
 * Collapses low-frequency DM entries when a workspace has more than `limit` unpinned DMs,
 * always keeping the active thread, unread/attention threads, working/typing threads,
 * and expanding completely during search or explicit user expansion.
 */
export function partitionFoldableDms<T>(
  items: readonly T[],
  opts: {
    getCandidate: (item: T) => FoldableDmCandidate;
    activeThreadId: string | null;
    search: string;
    expanded: boolean;
    limit?: number;
  },
): DmFoldResult<T> {
  const limit = Math.max(1, opts.limit ?? DEFAULT_VISIBLE_DM_LIMIT);
  if (opts.expanded || opts.search.trim() !== '' || items.length <= limit) {
    return { visible: [...items], hidden: [], isFolded: false };
  }
  const visible: T[] = [];
  const hidden: T[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const cand = opts.getCandidate(item);
    const keepAlways =
      i < limit ||
      (Boolean(opts.activeThreadId) && cand.threadId === opts.activeThreadId) ||
      cand.hasAttention ||
      cand.isWorking;
    if (keepAlways) {
      visible.push(item);
    } else {
      hidden.push(item);
    }
  }
  return { visible, hidden, isFolded: hidden.length > 0 };
}
