import { useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { GENERAL_WORKSPACE_ID, isRealNamedWorkspace } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { Host, TeamScopeType, Thread, WorkspaceInfo } from '@/types/musedesk';
import { formatTeamApiError, normalizeTeamAccessMode, teamApi, type TeamInviteDTO, type TeamMemberDTO } from './teamApi';
import { TeamInvitePanel } from './TeamInvitePanel';
import { renderSelfHostedNotice, renderTeamMemberRow } from './TeamMemberRow';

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

export function TeamMembersTab(props: TeamMembersTabProps) {
  const {
    host, workspaces, workspaceId, workspaceName, workspaceColor, threads, activeGroup,
    scopedGroups, loading, unsupportedCloud, error: loadError, invites, members, maxMembers,
    onReload, onMemberUpdated, onMemberRemoved, onInviteRevoked, onSwitchToAgents,
  } = props;
  const { pick, locale } = useT();
  const isZh = locale !== 'en';

  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editScopeType, setEditScopeType] = useState<TeamScopeType>('workspace');
  const [editScopeId, setEditScopeId] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [wipeTenantData, setWipeTenantData] = useState(false);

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

  if (unsupportedCloud) return renderSelfHostedNotice(pick, onSwitchToAgents);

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
    if (!res.ok) { setActionError(formatTeamApiError(res, isZh)); return; }
    onMemberUpdated(res.data.member ?? { ...member, scopeType: editScopeType, scopeId: editScopeId, scopeName });
    setEditingMemberId(null);
    setNotice(pick('成员授权范围已更新，在线连接将自动重连并同步新边界。', 'Member scope updated. Active sessions will reconnect automatically.'));
  };

  const handleConfirmRemove = async (member: TeamMemberDTO) => {
    const isIsolated = normalizeTeamAccessMode(member.accessMode) === 'isolated_tenant';
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    const res =
      isIsolated && wipeTenantData
        ? await teamApi.removeMember(member.id, { wipeTenantData: true })
        : await teamApi.removeMember(member.id);
    setBusyId(null);
    if (!res.ok) { setActionError(formatTeamApiError(res, isZh)); return; }
    setConfirmRemoveId(null);
    setWipeTenantData(false);
    if (editingMemberId === member.id) setEditingMemberId(null);
    onMemberRemoved(member.id);
  };

  const displayError = actionError || loadError;

  return (
    <div data-testid="team-members-tab" className="space-y-4">
      {displayError && (
        <div data-testid="team-members-error" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          {displayError}
        </div>
      )}
      {notice && (
        <div data-testid="team-members-notice" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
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
            {activeMembers.map((m) =>
              renderTeamMemberRow({
                member: m, pick, busyId, editingMemberId, editScopeType, editScopeId,
                confirmRemoveId, wipeTenantData, workspaceOptions, hostGroups,
                onStartEditScope: startEditScope,
                onCloseEditScope: () => setEditingMemberId(null),
                onSwitchEditScopeType: handleEditScopeTypeSwitch,
                onChangeEditScopeId: setEditScopeId,
                onSaveScope: (target) => void handleSaveScope(target),
                onRequestRemove: (id) => { setEditingMemberId(null); setWipeTenantData(false); setConfirmRemoveId(id); },
                onCancelRemove: () => { setConfirmRemoveId(null); setWipeTenantData(false); },
                onConfirmRemove: (target) => void handleConfirmRemove(target),
                onToggleWipeTenantData: setWipeTenantData,
              }),
            )}
          </div>
        )}
      </div>

      <TeamInvitePanel
        host={host} workspaces={workspaces} workspaceId={workspaceId} workspaceName={workspaceName}
        workspaceColor={workspaceColor} activeGroup={activeGroup} scopedGroups={scopedGroups}
        invites={invites} busyId={busyId} setBusyId={setBusyId} onError={setActionError}
        onReload={onReload} onInviteRevoked={onInviteRevoked}
      />
    </div>
  );
}
