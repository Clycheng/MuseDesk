import type { WsConnectionStatus } from '@/lib/ws';
import type { Agent, Host, SharedDoc, Thread, User, WorkspaceInfo } from '@/types/musedesk';
import { isDmWelcomeBusy } from '@musedesk/core';

export interface LightboxState {
  url: string;
  urls: string[];
  index: number;
}

export interface MemoryHealthBadge {
  memPct: number;
  memBadgeClass: string;
}

export interface ExampleSendState {
  activeDmOnline: boolean;
  activeDmBusy: boolean;
  canDirectSendExample: boolean;
  exampleDisabledReason: 'offline' | 'busy' | null;
}

export function buildLightboxState(url: string, urls?: string[], activeIndex?: number): LightboxState {
  const list = urls && urls.length > 0 ? urls : [url];
  const idx =
    typeof activeIndex === 'number' && activeIndex >= 0 && activeIndex < list.length
      ? activeIndex
      : Math.max(0, list.indexOf(url));
  return { url: list[idx] || url, urls: list, index: idx };
}

export function selectLightboxStateIndex(cur: LightboxState | null, idx: number): LightboxState | null {
  return cur && idx >= 0 && idx < cur.urls.length ? { ...cur, url: cur.urls[idx], index: idx } : cur;
}

export function resolveActiveThreadTitle(activeThread: Thread | null, agents: readonly Agent[]): string | undefined {
  if (!activeThread) return undefined;
  if (activeThread.type === 'group') return activeThread.name;
  const a = agents.find((x) => x.id === activeThread.agentId);
  return a?.name || activeThread.name || 'Agent';
}

export function isActiveThreadGitRepo(
  activeThread: Thread | null,
  diff: { threadId?: string | null; branch?: string | null },
): boolean {
  if (!activeThread) return false;
  if (activeThread.isGitRepo === false) return false;
  if (diff.threadId === activeThread.id && diff.branch === 'none') return false;
  return true;
}

export function countVisibleSharedDocs(sharedDocs: readonly SharedDoc[], activeDocsWorkspaceId: string): number {
  if (!activeDocsWorkspaceId || activeDocsWorkspaceId === 'all') return sharedDocs.length;
  return sharedDocs.filter((d) =>
    activeDocsWorkspaceId === '__general__' || activeDocsWorkspaceId === 'ws_shared'
      ? !d.workspaceId || d.workspaceId === '__general__' || d.workspaceId === 'ws_shared'
      : d.workspaceId === activeDocsWorkspaceId,
  ).length;
}

export function filterNamedWorkspaces(workspaces: readonly WorkspaceInfo[]): WorkspaceInfo[] {
  return workspaces.filter(
    (w) =>
      w.id !== 'ws_shared' &&
      Boolean(w.rootPath) &&
      !w.rootPath.includes('/.musedesk/general') &&
      w.name !== 'Codex 任务区' &&
      w.name !== 'Claude 临时工作区',
  );
}

export function resolveMemoryHealthBadge(
  activeMemory?: { health?: { usedPercent?: number; softThreshold?: number; hardThreshold?: number } },
): MemoryHealthBadge {
  const memPct = Math.max(0, Math.min(100, Math.round(activeMemory?.health?.usedPercent ?? 0)));
  const memSoft =
    activeMemory?.health?.softThreshold && activeMemory.health.softThreshold > 0
      ? Math.round(activeMemory.health.softThreshold)
      : 70;
  const memHard = Math.max(
    activeMemory?.health?.hardThreshold && activeMemory.health.hardThreshold > 0
      ? Math.round(activeMemory.health.hardThreshold)
      : 78,
    memSoft + 1,
  );
  const memBadgeClass =
    memPct >= memHard
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
      : memPct >= memSoft
        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  return { memPct, memBadgeClass };
}

export function resolveExampleSendState(
  activeHost: Host | null,
  wsStatus: WsConnectionStatus,
  activeThread: Thread | null,
): ExampleSendState {
  const activeDmOnline = Boolean(activeHost && activeHost.status === 'online' && wsStatus === 'connected');
  const activeDmBusy = Boolean(activeThread && isDmWelcomeBusy(activeThread));
  const canDirectSendExample = activeDmOnline && !activeDmBusy;
  const exampleDisabledReason: 'offline' | 'busy' | null = !activeDmOnline ? 'offline' : activeDmBusy ? 'busy' : null;
  return { activeDmOnline, activeDmBusy, canDirectSendExample, exampleDisabledReason };
}

export function resolveUserInitial(user: User | null): string {
  return (user?.displayName || user?.email || 'M').slice(0, 1).toUpperCase();
}
