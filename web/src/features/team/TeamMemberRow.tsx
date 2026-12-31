import { Pencil, Trash2, Users } from 'lucide-react';
import type { TeamScopeType, Thread } from '@/types/musedesk';
import { normalizeTeamAccessMode, type TeamMemberDTO } from './teamApi';

export type TeamPickFn = (zh: string, en: string) => string;

export function renderSelfHostedNotice(pick: TeamPickFn, onSwitchToAgents: () => void) {
  return (
    <div
      data-testid="team-members-selfhosted-notice"
      className="space-y-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 p-5 text-center"
    >
      <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
        <Users size={18} />
      </div>
      <div className="text-sm font-semibold text-[var(--ink)]">
        {pick('当前为本机单账号模式，未接入 Cloud 真人协作服务', 'Single-user self-hosted mode')}
      </div>
      <p className="mx-auto max-w-md text-xs leading-relaxed text-[var(--ink-2)]">
        {pick(
          '邀请真人同事同群协作需要接入 MuseDesk Cloud 多账号中继；你本机的「AI 员工班底」与所有空间完全本地可用。',
          'Inviting human collaborators requires MuseDesk Cloud multi-account relay. Your local AI agents work fully offline.',
        )}
      </p>
      <button
        type="button"
        onClick={onSwitchToAgents}
        className="inline-flex h-8.5 items-center rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:brightness-110"
      >
        {pick('查看本机 AI 员工班底', 'View AI Agents')}
      </button>
    </div>
  );
}

export interface TeamMemberRowRenderArgs {
  member: TeamMemberDTO;
  pick: TeamPickFn;
  busyId: string | null;
  editingMemberId: string | null;
  editScopeType: TeamScopeType;
  editScopeId: string;
  confirmRemoveId: string | null;
  wipeTenantData: boolean;
  workspaceOptions: Array<{ id: string; name: string }>;
  hostGroups: Thread[];
  onStartEditScope: (member: TeamMemberDTO) => void;
  onCloseEditScope: () => void;
  onSwitchEditScopeType: (nextType: TeamScopeType) => void;
  onChangeEditScopeId: (nextId: string) => void;
  onSaveScope: (member: TeamMemberDTO) => void;
  onRequestRemove: (memberId: string) => void;
  onCancelRemove: () => void;
  onConfirmRemove: (member: TeamMemberDTO) => void;
  onToggleWipeTenantData: (checked: boolean) => void;
}

export function renderTeamMemberRow(args: TeamMemberRowRenderArgs) {
  const { member: m, pick, busyId, editScopeType, editScopeId, wipeTenantData, workspaceOptions, hostGroups } = args;
  const displayName = m.memberDisplayName || m.memberName || m.memberEmail || m.memberUserId;
  const isIsolated = normalizeTeamAccessMode(m.accessMode) === 'isolated_tenant';
  const isEditing = !isIsolated && args.editingMemberId === m.id;
  const isConfirmingRemove = args.confirmRemoveId === m.id;

  return (
    <div key={m.id} data-testid={`team-member-row-${m.id}`} className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent)]">
            {displayName.trim().charAt(0).toUpperCase() || 'M'}
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[var(--ink)]">{displayName}</div>
            {m.memberEmail && m.memberEmail !== displayName && (
              <div className="truncate text-[11px] text-[var(--ink-3)]">{m.memberEmail}</div>
            )}
            <div
              data-testid={`member-mode-badge-${m.id}`}
              className={`mt-0.5 inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                isIsolated ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'bg-[var(--fill)] text-[var(--ink-2)]'
              }`}
            >
              {isIsolated
                ? pick('独立隔离区 · 零知情', 'Isolated Tenant')
                : `${m.scopeType === 'group' ? pick('共享群聊', 'Shared Group') : pick('共享空间', 'Shared Workspace')} · ${m.scopeName || m.scopeId}`}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isIsolated && (
            <button
              type="button" data-testid={`member-edit-scope-btn-${m.id}`} disabled={busyId === m.id}
              onClick={() => (isEditing ? args.onCloseEditScope() : args.onStartEditScope(m))}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)] disabled:opacity-50"
            >
              <Pencil size={11} />
              {isEditing ? pick('收起', 'Close') : pick('调整范围', 'Scope')}
            </button>
          )}
          {isConfirmingRemove ? (
            <>
              <button
                type="button" data-testid={`member-confirm-remove-btn-${m.id}`} disabled={busyId === m.id}
                onClick={() => args.onConfirmRemove(m)}
                className="inline-flex h-7 items-center rounded-full bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {pick('确认移出', 'Confirm')}
              </button>
              <button
                type="button" onClick={args.onCancelRemove}
                className="inline-flex h-7 items-center rounded-full bg-[var(--fill)] px-2 text-[11px] font-semibold text-[var(--ink-2)]"
              >
                {pick('取消', 'Cancel')}
              </button>
            </>
          ) : (
            <button
              type="button" data-testid={`member-remove-btn-${m.id}`} disabled={busyId === m.id}
              onClick={() => args.onRequestRemove(m.id)}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-rose-500/12 px-2.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-400"
            >
              <Trash2 size={11} />
              {pick('移出', 'Remove')}
            </button>
          )}
        </div>
      </div>

      {isConfirmingRemove && isIsolated && (
        <div data-testid={`member-confirm-remove-panel-${m.id}`} className="mt-2.5 space-y-1.5 border-t border-[var(--sep)] pt-2.5 text-xs">
          <label className="flex cursor-pointer items-center gap-2 text-[11.5px] font-medium text-[var(--ink)]">
            <input
              type="checkbox" data-testid={`member-wipe-tenant-checkbox-${m.id}`} checked={wipeTenantData}
              onChange={(e) => args.onToggleWipeTenantData(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-rose-600"
            />
            <span>{pick('同时清空该成员独立隔离区数据（不可恢复）', 'Also permanently wipe this member’s isolated tenant data')}</span>
          </label>
          {wipeTenantData && (
            <div data-testid={`member-wipe-warning-${m.id}`} className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
              {pick('不可逆警示：将永久删除该成员在主机上的独立数据库、工作区文件与所有对话记录！', 'Irreversible: permanently deletes the member’s isolated database, workspace files, and chat history!')}
            </div>
          )}
        </div>
      )}

      {isEditing && (
        <div data-testid={`member-scope-editor-${m.id}`} className="mt-2.5 space-y-2 border-t border-[var(--sep)] pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-[var(--fill)] p-0.5 text-[11px]">
              <button
                type="button" data-testid={`edit-scope-type-workspace-${m.id}`}
                onClick={() => args.onSwitchEditScopeType('workspace')}
                className={`rounded-md px-2.5 py-1 font-semibold ${editScopeType === 'workspace' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
              >
                {pick('按空间', 'Workspace')}
              </button>
              <button
                type="button" data-testid={`edit-scope-type-group-${m.id}`}
                onClick={() => args.onSwitchEditScopeType('group')}
                className={`rounded-md px-2.5 py-1 font-semibold ${editScopeType === 'group' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
              >
                {pick('按群聊', 'Group')}
              </button>
            </div>
            <select
              data-testid={`member-scope-select-${m.id}`} value={editScopeId}
              onChange={(e) => args.onChangeEditScopeId(e.target.value)}
              className="h-8 min-w-[170px] flex-1 rounded-lg border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            >
              {editScopeType === 'workspace'
                ? workspaceOptions.map((ws) => <option key={ws.id} value={ws.id}>{ws.name}</option>)
                : hostGroups.map((g) => { const gid = g.rawId || g.id; return <option key={gid} value={gid}>{g.name}</option>; })}
            </select>
            <button
              type="button" data-testid={`member-save-scope-btn-${m.id}`} disabled={busyId === m.id || !editScopeId}
              onClick={() => args.onSaveScope(m)}
              className="inline-flex h-8 items-center rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {pick('保存并生效', 'Save')}
            </button>
          </div>
          <p className="text-[11px] text-[var(--ink-3)]">
            {pick('保存后将立即刷新该成员在线连接，自动同步新授权边界。', 'Saving reconnects the member automatically with the new scope.')}
          </p>
        </div>
      )}
    </div>
  );
}
