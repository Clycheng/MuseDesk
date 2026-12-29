import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, ShieldAlert, Trash2, UserPlus, Users, X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { useT } from '@/lib/i18n';
import type { Host, TeamScopeType, Thread } from '@/types/musedesk';
import {
  buildInviteShareUrl,
  filterActiveTeamInvites,
  teamApi,
  type TeamInviteDTO,
  type TeamMemberDTO,
} from './teamApi';

export interface TeamInviteModalProps {
  open: boolean;
  onClose: () => void;
  host: Host;
  workspaceId: string;
  workspaceName: string;
  workspaceColor: string;
  activeGroup?: Thread | null;
  scopedGroups: Thread[];
}

function formatExpiry(raw?: string | number): string {
  if (!raw) return '—';
  const d = typeof raw === 'number' ? new Date(raw) : new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function TeamInviteModal({
  open,
  onClose,
  host,
  workspaceId,
  workspaceName,
  workspaceColor,
  activeGroup,
  scopedGroups,
}: TeamInviteModalProps) {
  const { pick } = useT();
  const [scopeType, setScopeType] = useState<TeamScopeType>('workspace');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [expiresInHours, setExpiresInHours] = useState<number>(72);
  const [maxUses, setMaxUses] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<TeamInviteDTO[]>([]);
  const [members, setMembers] = useState<TeamMemberDTO[]>([]);
  const [maxMembers, setMaxMembers] = useState<number>(10);
  const [generatedUrl, setGeneratedUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const loadAccess = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await teamApi.listAccess(host.id);
    setLoading(false);
    if (!res.ok) {
      setError(res.data?.error || res.data?.message || pick('加载协作列表失败（仅 Cloud 多账号模式支持）', 'Failed to load collaborators'));
      return;
    }
    setInvites(Array.isArray(res.data.invites) ? res.data.invites : []);
    setMembers(Array.isArray(res.data.members) ? res.data.members : []);
    if (typeof res.data.maxMembers === 'number' && res.data.maxMembers > 0) {
      setMaxMembers(res.data.maxMembers);
    }
  }, [host.id, pick]);

  useEffect(() => {
    if (!open) return;
    setScopeType('workspace');
    setGeneratedUrl('');
    setCopied(false);
    setError(null);
    const defaultGrp = activeGroup?.type === 'group' ? activeGroup : scopedGroups[0];
    setSelectedGroupId(defaultGrp ? defaultGrp.rawId || defaultGrp.id : '');
    void loadAccess();
  }, [open, activeGroup, scopedGroups, loadAccess]);

  const chosenGroup =
    scopedGroups.find((g) => (g.rawId || g.id) === selectedGroupId) ||
    (activeGroup?.type === 'group' ? activeGroup : undefined);

  const handleCreateInvite = async () => {
    const targetScopeId = scopeType === 'group' ? chosenGroup?.rawId || chosenGroup?.id || '' : workspaceId;
    const targetScopeName = scopeType === 'group' ? chosenGroup?.name || targetScopeId : workspaceName;
    if (!targetScopeId) {
      setError(pick('当前工作区暂无可分享的群聊，请切回按工作区邀请或先建群。', 'No group available in this workspace.'));
      return;
    }
    setCreating(true);
    setError(null);
    const res = await teamApi.createInvite({
      hostId: host.id,
      scopeType,
      scopeId: targetScopeId,
      scopeName: targetScopeName,
      expiresInHours,
      maxUses,
    });
    setCreating(false);
    if (!res.ok) {
      setError(res.data?.error || res.data?.message || pick('生成邀请链接失败', 'Failed to create invite link'));
      return;
    }
    const token = res.data.token || '';
    setGeneratedUrl(res.data.inviteUrl || (token ? buildInviteShareUrl(token) : ''));
    setCopied(false);
    await loadAccess();
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(pick('复制失败，请手动选中链接复制', 'Copy failed, please copy manually'));
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setBusyId(inviteId);
    const res = await teamApi.revokeInvite(inviteId);
    setBusyId(null);
    if (!res.ok) {
      setError(res.data?.error || pick('撤销邀请失败', 'Failed to revoke invite'));
      return;
    }
    setInvites((prev) => prev.filter((item) => item.id !== inviteId));
  };

  const handleRemoveMember = async (memberId: string) => {
    setBusyId(memberId);
    const res = await teamApi.removeMember(memberId);
    setBusyId(null);
    if (!res.ok) {
      setError(res.data?.error || pick('移出成员失败', 'Failed to remove member'));
      return;
    }
    setMembers((prev) => prev.filter((item) => item.id !== memberId));
  };

  const activeMembers = members.filter((m) => m.status !== 'revoked');
  const activeInvites = filterActiveTeamInvites(invites);

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="team-invite-modal" className="flex flex-col space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--sep)] pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <UserPlus size={16} />
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-[var(--ink)]">{pick('邀请团队协作', 'Invite Team Collaborators')}</h2>
              <p className="text-xs text-[var(--ink-2)]">
                {host.name} · {pick(`已接入 ${activeMembers.length}/${maxMembers} 位协作成员`, `${activeMembers.length}/${maxMembers} members`)}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]">
            <X size={15} />
          </button>
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink)]">
                {pick('授权范围（默认按当前工作区隔离）', 'Access Scope (Workspace-isolated by default)')}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor }} />
                {workspaceName}
              </span>
            </div>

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
                <div>{pick('按当前工作区邀请（推荐）', 'Current Workspace (Default)')}</div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  {pick('仅可见本工作区群聊与文档，彻底隔离其他工作区', 'Only groups & docs in this workspace')}
                </div>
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
                <div>{pick('按单个群聊邀请', 'Single Group Only')}</div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  {pick('最小权限，仅可见指定的 1 个群聊', 'Minimal access to one group')}
                </div>
              </button>
            </div>

            {scopeType === 'group' && (
              <div className="mt-3">
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
                  {pick('选择要开放协作的群聊', 'Select Group')}
                </label>
                {scopedGroups.length > 0 ? (
                  <select
                    value={selectedGroupId}
                    onChange={(e) => setSelectedGroupId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  >
                    {scopedGroups.map((g) => {
                      const gid = g.rawId || g.id;
                      return (
                        <option key={gid} value={gid}>
                          {g.name}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    {pick('当前工作区暂无群聊，建议切回「按工作区邀请」或先创建一个群聊。', 'No groups in this workspace yet.')}
                  </p>
                )}
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="text-[11px] font-medium text-[var(--ink-2)]">
                {pick('有效期', 'Expires in')}
                <select
                  value={expiresInHours}
                  onChange={(e) => setExpiresInHours(Number(e.target.value))}
                  className="mt-1 h-8.5 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]"
                >
                  <option value={24}>{pick('24 小时', '24 hours')}</option>
                  <option value={72}>{pick('3 天', '3 days')}</option>
                  <option value={168}>{pick('7 天', '7 days')}</option>
                </select>
              </label>
              <label className="text-[11px] font-medium text-[var(--ink-2)]">
                {pick('可使用次数', 'Max uses')}
                <select
                  value={maxUses}
                  onChange={(e) => setMaxUses(Number(e.target.value))}
                  className="mt-1 h-8.5 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]"
                >
                  <option value={1}>{pick('一次性（1 人）', 'Single use (1)')}</option>
                  <option value={5}>{pick('最多 5 人', 'Up to 5')}</option>
                  <option value={10}>{pick('最多 10 人', 'Up to 10')}</option>
                </select>
              </label>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                <ShieldAlert size={12} className="text-amber-500" />
                {pick('高危操作与审批始终锁死 Owner，额度计入你的套餐', 'Approvals stay Owner-only; quota billed to host owner')}
              </span>
              <button
                type="button"
                data-testid="create-team-invite-btn"
                disabled={creating || (scopeType === 'group' && !chosenGroup)}
                onClick={() => void handleCreateInvite()}
                className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                <Link2 size={13} />
                {creating ? pick('生成中…', 'Creating…') : pick('生成邀请链接', 'Generate Link')}
              </button>
            </div>

            {generatedUrl && (
              <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                <div className="mb-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {pick('邀请链接已生成（仅展示这一次，请立即复制发给成员）', 'Invite link ready (shown once, copy now)')}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={generatedUrl}
                    data-testid="generated-invite-url"
                    className="h-8 flex-1 rounded-lg bg-[var(--surface-solid)] px-2.5 font-mono text-[11px] text-[var(--ink)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {error}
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
                {pick('还没有受邀成员，生成上方链接发给队友即可开始同群协作。', 'No collaborators yet.')}
              </div>
            ) : (
              <div className="space-y-1.5">
                {activeMembers.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--ink)]">
                        {m.memberDisplayName || m.memberName || m.memberEmail || m.memberUserId}
                      </div>
                      <div className="text-[11px] text-[var(--ink-2)]">
                        {m.scopeType === 'group' ? pick('群聊', 'Group') : pick('工作区', 'Workspace')} · {m.scopeName || m.scopeId}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyId === m.id}
                      onClick={() => void handleRemoveMember(m.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-rose-500/12 px-2.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-400"
                    >
                      <Trash2 size={11} />
                      {pick('移出', 'Remove')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {activeInvites.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-[var(--ink)]">
                {pick(`有效邀请链接 (${activeInvites.length})`, `Active Invites (${activeInvites.length})`)}
              </div>
              <div className="space-y-1.5">
                {activeInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--ink)]">
                        [{inv.scopeType === 'group' ? pick('群聊', 'Group') : pick('工作区', 'Workspace')}] {inv.scopeName || inv.scopeId}
                      </div>
                      <div className="text-[11px] text-[var(--ink-2)]">
                        {pick(`已用 ${inv.usedCount}/${inv.maxUses} · 过期 ${formatExpiry(inv.expiresAt)}`, `${inv.usedCount}/${inv.maxUses} used · exp ${formatExpiry(inv.expiresAt)}`)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyId === inv.id}
                      onClick={() => void handleRevokeInvite(inv.id)}
                      className="rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:bg-rose-500/15 hover:text-rose-600"
                    >
                      {pick('撤销', 'Revoke')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
