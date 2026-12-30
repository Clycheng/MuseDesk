import { useMemo, useState } from 'react';
import { Pencil, Trash2, Users } from 'lucide-react';
import { GENERAL_WORKSPACE_ID, isRealNamedWorkspace } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { Host, TeamScopeType, Thread, WorkspaceInfo } from '@/types/musedesk';
import { formatTeamApiError, teamApi, type TeamInviteDTO, type TeamMemberDTO } from './teamApi';
import { TeamInvitePanel } from './TeamInvitePanel';

export interface TeamMembersTabProps {
  host: Host;
  workspaces: WorkspaceInfo[];
  workspaceId: string;
  workspaceName: string;
  workspaceColor: string;
  threads: Thread[];
  activeGroup?: Thread | null;
  scopedGroups: Thread[];
  loading: boolean;
  unsupportedCloud: boolean;
  error: string | null;
  invites: TeamInviteDTO[];
  members: TeamMemberDTO[];
  maxMembers: number;
  onReload: () => Promise<void>;
  onMemberUpdated: (member: TeamMemberDTO) => void;
  onMemberRemoved: (memberId: string) => void;
  onInviteRevoked: (inviteId: string) => void;
  onSwitchToAgents: () => void;
}

export function TeamMembersTab({
  host,
  workspaces,
  workspaceId,
  workspaceName,
  workspaceColor,
  threads,
  activeGroup,
  scopedGroups,
  loading,
  unsupportedCloud,
  error: loadError,
  invites,
  members,
  maxMembers,
  onReload,
  onMemberUpdated,
  onMemberRemoved,
  onInviteRevoked,
  onSwitchToAgents,
}: TeamMembersTabProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';

  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editScopeType, setEditScopeType] = useState<TeamScopeType>('workspace');
  const [editScopeId, setEditScopeId] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const workspaceOptions = useMemo(() => {
    const list: Array<{ id: string; name: string }> = workspaces
      .filter(isRealNamedWorkspace)
      .map((w) => ({ id: w.id, name: w.name }));
    list.push({ id: GENERAL_WORKSPACE_ID, name: pick('通用空间', 'General Workspace') });
    return list;
  }, [workspaces, pick]);

  const hostGroups = useMemo(
    () => threads.filter((t) => t.hostId === host.id && t.type === 'group' && !(t.rawId || t.id).startsWith('dm-')),
    [threads, host.id],
  );

  const activeMembers = useMemo(() => members.filter((m) => m.status !== 'revoked'), [members]);

  if (unsupportedCloud) {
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

  const startEditScope = (member: TeamMemberDTO) => {
    setActionError(null);
    setNotice(null);
    setConfirmRemoveId(null);
    setEditingMemberId(member.id);
    const nextType: TeamScopeType = member.scopeType === 'group' ? 'group' : 'workspace';
    setEditScopeType(nextType);
    if (nextType === 'group') {
      const matched = hostGroups.find((g) => (g.rawId || g.id) === member.scopeId);
      setEditScopeId(matched ? matched.rawId || matched.id : hostGroups[0]?.rawId || hostGroups[0]?.id || '');
    } else {
      const matched = workspaceOptions.find((w) => w.id === member.scopeId);
      setEditScopeId(matched ? matched.id : workspaceOptions[0]?.id || GENERAL_WORKSPACE_ID);
    }
  };

  const handleEditScopeTypeSwitch = (nextType: TeamScopeType) => {
    setEditScopeType(nextType);
    setEditScopeId(
      nextType === 'group'
        ? hostGroups[0]?.rawId || hostGroups[0]?.id || ''
        : workspaceOptions[0]?.id || GENERAL_WORKSPACE_ID,
    );
  };

  const handleSaveScope = async (member: TeamMemberDTO) => {
    const scopeName =
      editScopeType === 'group'
        ? hostGroups.find((g) => (g.rawId || g.id) === editScopeId)?.name || editScopeId
        : workspaceOptions.find((w) => w.id === editScopeId)?.name || editScopeId;
    if (!editScopeId || editScopeId === 'all' || editScopeId === 'ws_shared') {
      setActionError(pick('请选择有效的具体空间或群聊', 'Select a valid workspace or group'));
      return;
    }
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    const res = await teamApi.updateMemberScope(member.id, { scopeType: editScopeType, scopeId: editScopeId, scopeName });
    setBusyId(null);
    if (!res.ok) {
      setActionError(formatTeamApiError(res, isZh));
      return;
    }
    onMemberUpdated(res.data.member ?? { ...member, scopeType: editScopeType, scopeId: editScopeId, scopeName });
    setEditingMemberId(null);
    setNotice(pick('成员授权范围已更新，在线连接将自动重连并同步新边界。', 'Member scope updated. Active sessions will reconnect automatically.'));
  };

  const handleConfirmRemove = async (memberId: string) => {
    setBusyId(memberId);
    setActionError(null);
    setNotice(null);
    const res = await teamApi.removeMember(memberId);
    setBusyId(null);
    if (!res.ok) {
      setActionError(formatTeamApiError(res, isZh));
      return;
    }
    setConfirmRemoveId(null);
    if (editingMemberId === memberId) setEditingMemberId(null);
    onMemberRemoved(memberId);
  };

  const displayError = actionError || loadError;

  return (
    <div data-testid="team-members-tab" className="space-y-4">
      {displayError && (
        <div
          data-testid="team-members-error"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300"
        >
          {displayError}
        </div>
      )}
      {notice && (
        <div
          data-testid="team-members-notice"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
          <Users size={13} className="text-[var(--accent)]" />
          {pick(`已加入协作成员 (${activeMembers.length}/${maxMembers})`, `Collaborators (${activeMembers.length}/${maxMembers})`)}
        </div>
        {loading ? (
          <div className="py-3 text-xs text-[var(--ink-3)]">{pick('加载中…', 'Loading…')}</div>
        ) : activeMembers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--sep)] px-3 py-3 text-xs text-[var(--ink-3)]">
            {pick('还没有受邀成员，在下方生成邀请链接发给队友即可开始同群协作。', 'No collaborators yet.')}
          </div>
        ) : (
          <div className="space-y-2">
            {activeMembers.map((m) => {
              const displayName = m.memberDisplayName || m.memberName || m.memberEmail || m.memberUserId;
              const isEditing = editingMemberId === m.id;
              const isConfirmingRemove = confirmRemoveId === m.id;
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
                        <div className="mt-0.5 inline-flex items-center rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                          {m.scopeType === 'group' ? pick('群聊', 'Group') : pick('工作区', 'Workspace')} · {m.scopeName || m.scopeId}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`member-edit-scope-btn-${m.id}`}
                        disabled={busyId === m.id}
                        onClick={() => (isEditing ? setEditingMemberId(null) : startEditScope(m))}
                        className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)] disabled:opacity-50"
                      >
                        <Pencil size={11} />
                        {isEditing ? pick('收起', 'Close') : pick('调整范围', 'Scope')}
                      </button>
                      {isConfirmingRemove ? (
                        <>
                          <button
                            type="button"
                            data-testid={`member-confirm-remove-btn-${m.id}`}
                            disabled={busyId === m.id}
                            onClick={() => void handleConfirmRemove(m.id)}
                            className="inline-flex h-7 items-center rounded-full bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            {pick('确认移出', 'Confirm')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="inline-flex h-7 items-center rounded-full bg-[var(--fill)] px-2 text-[11px] font-semibold text-[var(--ink-2)]"
                          >
                            {pick('取消', 'Cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid={`member-remove-btn-${m.id}`}
                          disabled={busyId === m.id}
                          onClick={() => { setEditingMemberId(null); setConfirmRemoveId(m.id); }}
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-rose-500/12 px-2.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-400"
                        >
                          <Trash2 size={11} />
                          {pick('移出', 'Remove')}
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing && (
                    <div data-testid={`member-scope-editor-${m.id}`} className="mt-2.5 space-y-2 border-t border-[var(--sep)] pt-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg bg-[var(--fill)] p-0.5 text-[11px]">
                          <button
                            type="button"
                            data-testid={`edit-scope-type-workspace-${m.id}`}
                            onClick={() => handleEditScopeTypeSwitch('workspace')}
                            className={`rounded-md px-2.5 py-1 font-semibold ${editScopeType === 'workspace' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
                          >
                            {pick('按空间', 'Workspace')}
                          </button>
                          <button
                            type="button"
                            data-testid={`edit-scope-type-group-${m.id}`}
                            onClick={() => handleEditScopeTypeSwitch('group')}
                            className={`rounded-md px-2.5 py-1 font-semibold ${editScopeType === 'group' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}
                          >
                            {pick('按群聊', 'Group')}
                          </button>
                        </div>
                        <select
                          data-testid={`member-scope-select-${m.id}`}
                          value={editScopeId}
                          onChange={(e) => setEditScopeId(e.target.value)}
                          className="h-8 min-w-[170px] flex-1 rounded-lg border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                        >
                          {editScopeType === 'workspace'
                            ? workspaceOptions.map((ws) => <option key={ws.id} value={ws.id}>{ws.name}</option>)
                            : hostGroups.map((g) => { const gid = g.rawId || g.id; return <option key={gid} value={gid}>{g.name}</option>; })}
                        </select>
                        <button
                          type="button"
                          data-testid={`member-save-scope-btn-${m.id}`}
                          disabled={busyId === m.id || !editScopeId}
                          onClick={() => void handleSaveScope(m)}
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
            })}
          </div>
        )}
      </div>

      <TeamInvitePanel
        host={host}
        workspaces={workspaces}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        workspaceColor={workspaceColor}
        activeGroup={activeGroup}
        scopedGroups={scopedGroups}
        invites={invites}
        busyId={busyId}
        setBusyId={setBusyId}
        onError={setActionError}
        onReload={onReload}
        onInviteRevoked={onInviteRevoked}
      />
    </div>
  );
}
