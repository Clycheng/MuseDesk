import { useMemo, useState } from 'react';
import { GitCommitHorizontal, SlidersHorizontal } from 'lucide-react';
import { WorkspaceIsolationModal } from '@/features/workspace/WorkspaceIsolationModal';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { WorkspaceInfo } from '@/types/musedesk';

export const WORKSPACE_ACCENT_PALETTE = [
  { id: '#0071E3', label: '空间蓝' },
  { id: '#16A34A', label: '项目绿' },
  { id: '#D97706', label: '警戒琥珀' },
  { id: '#DC2626', label: '隔离红' },
  { id: '#7C3AED', label: '研发紫' },
  { id: '#0891B2', label: '青蓝' },
] as const;

export function resolveWorkspaceAccentColor(ws?: WorkspaceInfo | null): string {
  if (!ws) return '#64748B';
  if (ws.accentColor && /^#[0-9a-fA-F]{6}$/.test(ws.accentColor.trim())) {
    return ws.accentColor.trim();
  }
  let hash = 0;
  const seed = ws.id || ws.name || 'general';
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return WORKSPACE_ACCENT_PALETTE[hash % WORKSPACE_ACCENT_PALETTE.length].id;
}

export function resolveEffectiveWorkspace(
  activeThread: { workspaceId?: string; workspace?: string } | null | undefined,
  selectedWorkspaceId: string,
  workspaces: WorkspaceInfo[],
): WorkspaceInfo | null {
  const real = workspaces.filter((w) => w.id !== 'ws_shared');
  if (selectedWorkspaceId && selectedWorkspaceId !== 'all') {
    const selected = real.find((w) => w.id === selectedWorkspaceId);
    if (selected) return selected;
  }
  if (!activeThread) return null;
  if (
    activeThread.workspaceId &&
    activeThread.workspaceId !== 'ws_shared' &&
    activeThread.workspaceId !== '__general__'
  ) {
    const byId = real.find((w) => w.id === activeThread.workspaceId);
    if (byId) return byId;
  }
  const wsPath = (activeThread.workspace || '').trim().replace(/[\\/]+$/, '');
  if (wsPath) {
    let best: WorkspaceInfo | null = null;
    for (const w of real) {
      const root = (w.rootPath || '').trim().replace(/[\\/]+$/, '');
      if (!root) continue;
      if (wsPath === root || wsPath.startsWith(`${root}/`) || wsPath.startsWith(`${root}\\`)) {
        if (!best || root.length > (best.rootPath || '').length) {
          best = w;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

export interface WorkspaceEngineOption {
  id: string;
  label: string;
}

export interface WorkspaceIsolationBarProps {
  activeWorkspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  engines: WorkspaceEngineOption[];
  isIsolatedTenant?: boolean;
  onUpdateWorkspace: (payload: {
    workspaceId: string;
    name?: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
  }) => void;
  onCreateWorkspace: (payload: CreateWorkspaceInput) => void | Promise<CreateWorkspaceResult>;
  onCopyWorkspaceStyle?: (payload: {
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
  }) => void;
}

export function WorkspaceIsolationBar({
  activeWorkspace,
  workspaces,
  engines,
  isIsolatedTenant = false,
  onUpdateWorkspace,
  onCreateWorkspace,
  onCopyWorkspaceStyle,
}: WorkspaceIsolationBarProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'edit' | 'create'>('edit');

  const realWorkspaces = useMemo(() => workspaces.filter((w) => w.id !== 'ws_shared'), [workspaces]);
  const accent = resolveWorkspaceAccentColor(activeWorkspace);
  const label = activeWorkspace?.name || '通用空间';

  return (
    <>
      <button
        type="button"
        data-testid="topbar-workspace-badge"
        onClick={() => {
          setMode(activeWorkspace ? 'edit' : 'create');
          setOpen(true);
        }}
        title={
          activeWorkspace?.gitAuthorEmail
            ? `当前隔离空间：${label}（Git 身份：${activeWorkspace.gitAuthorEmail}）· 点击配置空间隔离`
            : `当前隔离空间：${label} · 点击配置空间色标、目录白名单与 Git 身份`
        }
        className="inline-flex h-8 max-w-[140px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs font-semibold text-[var(--ink)] shadow-2xs transition hover:bg-[var(--fill)] sm:max-w-[156px]"
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-black/10 dark:ring-white/15"
          style={{ backgroundColor: accent }}
          aria-hidden="true"
        />
        <span className="truncate">{label}</span>
        {activeWorkspace?.gitAuthorEmail && (
          <GitCommitHorizontal size={12} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
        )}
        <SlidersHorizontal size={11.5} className="shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
      </button>

      <WorkspaceIsolationModal
        open={open}
        mode={mode}
        onModeChange={setMode}
        onClose={() => setOpen(false)}
        activeWorkspace={activeWorkspace}
        realWorkspaces={realWorkspaces}
        engines={engines}
        isIsolatedTenant={isIsolatedTenant}
        onUpdateWorkspace={onUpdateWorkspace}
        onCreateWorkspace={onCreateWorkspace}
        onCopyWorkspaceStyle={onCopyWorkspaceStyle}
      />
    </>
  );
}
