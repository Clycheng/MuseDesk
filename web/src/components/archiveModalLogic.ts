import type { ArchivedSession, ArchiveStats, WorkspaceInfo } from '@/types/musedesk';

export type ArchiveEngineFilter = 'all' | 'claude' | 'codex' | 'antigravity';

export const ARCHIVE_ENGINE_TABS: ReadonlyArray<readonly [ArchiveEngineFilter, string]> = [
  ['all', '全部'],
  ['claude', 'Claude'],
  ['codex', 'Codex'],
  ['antigravity', 'Antigravity'],
] as const;

export interface ArchiveWorkspaceOption {
  value: string;
  label: string;
  badge: number;
}

export function buildArchiveWorkspaceOptions(
  workspaces: WorkspaceInfo[],
  workspaceCount: number,
): ArchiveWorkspaceOption[] {
  return [
    { value: 'all', label: '全部项目', badge: workspaceCount },
    ...workspaces
      .filter((w) => w.sessionCount > 0)
      .map((w) => ({ value: w.id, label: w.name, badge: w.sessionCount })),
  ];
}

export function resolveSelectedArchivedSession(
  sessions: ArchivedSession[],
  selectedId: string,
): ArchivedSession | null {
  return sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null;
}

export function formatArchiveStatsSummary(stats: ArchiveStats): string {
  const claude = stats.byEngine?.claude || 0;
  const codex = stats.byEngine?.codex || 0;
  const antigravity = stats.byEngine?.antigravity || 0;
  return `已只读汇总 ${stats.workspaceCount} 个项目 · ${stats.sessionCount} 条会话（Claude ${claude} / Codex ${codex} / Antigravity ${antigravity}）· ${stats.docCount} 份文档`;
}

export function shouldCloseAfterAdopt(
  adoptingSessionId: string | null,
  wasAdopting: boolean,
  open: boolean,
): boolean {
  return !adoptingSessionId && wasAdopting && open;
}
