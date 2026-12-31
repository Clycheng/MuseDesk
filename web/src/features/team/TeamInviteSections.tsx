import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { TeamScopeType, Thread, WorkspaceInfo } from '@/types/musedesk';
import { InlineQuickWorkspaceCreator } from './InlineQuickWorkspaceCreator';
import { normalizeTeamAccessMode, type TeamInviteDTO } from './teamApi';

export type TeamInvitePickFn = (zh: string, en: string) => string;

export function formatInviteExpiry(raw?: string | number): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function renderSharedScopeSelector(args: {
  pick: TeamInvitePickFn;
  scopeType: TeamScopeType;
  setScopeType: (next: TeamScopeType) => void;
  workspaceOptions: Array<{ id: string; name: string; color: string }>;
  chosenWorkspace?: { id: string; name: string; color: string };
  setSelectedWorkspaceId: (id: string) => void;
  creating: boolean;
  onCreateWorkspace?: (payload: CreateWorkspaceInput) => Promise<CreateWorkspaceResult>;
  onWorkspaceCreated: (ws: WorkspaceInfo) => void;
  scopedGroups: Thread[];
  selectedGroupId: string;
  setSelectedGroupId: (id: string) => void;
}) {
  const {
    pick, scopeType, setScopeType, workspaceOptions, chosenWorkspace, setSelectedWorkspaceId,
    creating, onCreateWorkspace, onWorkspaceCreated, scopedGroups, selectedGroupId, setSelectedGroupId,
  } = args;

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="invite-scope-workspace"
          onClick={() => setScopeType('workspace')}
          className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
            scopeType === 'workspace'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
              : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'
          }`}
        >
          {pick('按工作区邀请', 'By Workspace')}
        </button>
        <button
          type="button"
          data-testid="invite-scope-group"
          onClick={() => setScopeType('group')}
          className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
            scopeType === 'group'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
              : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'
          }`}
        >
          {pick('按单个群聊邀请', 'Single Group Only')}
        </button>
      </div>

      {scopeType === 'workspace' && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <select
            aria-label={pick('目标空间', 'Target workspace')}
            data-testid="invite-workspace-select"
            value={chosenWorkspace?.id || ''}
            onChange={(e) => setSelectedWorkspaceId(e.target.value)}
            className="h-8.5 min-w-[160px] flex-1 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          >
            {workspaceOptions.map((ws) => (
              <option key={ws.id} value={ws.id}>{ws.name}</option>
            ))}
          </select>
          <InlineQuickWorkspaceCreator
            disabled={creating}
            onCreateWorkspace={onCreateWorkspace}
            onCreated={onWorkspaceCreated}
          />
        </div>
      )}

      {scopeType === 'group' && (
        <div className="mt-2.5">
          {scopedGroups.length > 0 ? (
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="h-8.5 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            >
              {scopedGroups.map((g) => {
                const gid = g.rawId || g.id;
                return <option key={gid} value={gid}>{g.name}</option>;
              })}
            </select>
          ) : (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {pick('当前工作区暂无群聊，建议切回「按工作区邀请」。', 'No groups in this workspace yet.')}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function renderActiveInvitesList(args: {
  pick: TeamInvitePickFn;
  activeInvites: TeamInviteDTO[];
  busyId: string | null;
  onRevokeInvite: (inviteId: string) => void;
}) {
  const { pick, activeInvites, busyId, onRevokeInvite } = args;
  if (activeInvites.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold text-[var(--ink)]">
        {pick(`有效邀请链接 (${activeInvites.length})`, `Active Invites (${activeInvites.length})`)}
      </div>
      {activeInvites.map((inv) => (
        <div
          key={inv.id}
          data-testid={`team-invite-row-${inv.id}`}
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs"
        >
          <div className="min-w-0">
            <div className="truncate font-medium text-[var(--ink)]">
              {normalizeTeamAccessMode(inv.accessMode) === 'isolated_tenant'
                ? pick('[独立隔离区] 零知情空白工作区', '[Isolated Tenant] Zero-Knowledge Workspace')
                : `[${inv.scopeType === 'group' ? pick('共享群聊', 'Shared Group') : pick('共享工作区', 'Shared Workspace')}] ${inv.scopeName || inv.scopeId}`}
            </div>
            <div className="text-[11px] text-[var(--ink-2)]">
              {pick(`已用 ${inv.usedCount}/${inv.maxUses} · 过期 ${formatInviteExpiry(inv.expiresAt)}`, `${inv.usedCount}/${inv.maxUses} used · exp ${formatInviteExpiry(inv.expiresAt)}`)}
            </div>
          </div>
          <button
            type="button"
            data-testid={`revoke-invite-btn-${inv.id}`}
            disabled={busyId === inv.id}
            onClick={() => onRevokeInvite(inv.id)}
            className="rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:bg-rose-500/15 hover:text-rose-600"
          >
            {pick('撤销', 'Revoke')}
          </button>
        </div>
      ))}
    </div>
  );
}
