import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Link2, ShieldAlert } from 'lucide-react';
import { resolveWorkspaceAccentColor } from '@/components/WorkspaceIsolationBar';
import { GENERAL_WORKSPACE_ID, isRealNamedWorkspace } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import type { Host, TeamAccessMode, TeamScopeType, Thread, WorkspaceInfo } from '@/types/musedesk';
import { TeamInviteModeToggle } from './TeamInviteModeToggle';
import { renderActiveInvitesList, renderSharedScopeSelector } from './TeamInviteSections';
import { buildInviteShareUrl, filterActiveTeamInvites, formatTeamApiError, teamApi, type TeamInviteDTO } from './teamApi';

export interface TeamInvitePanelProps {
  host: Host;
  workspaces?: WorkspaceInfo[];
  workspaceId: string;
  workspaceName: string;
  workspaceColor: string;
  activeGroup?: Thread | null;
  scopedGroups: Thread[];
  invites: TeamInviteDTO[];
  busyId: string | null;
  setBusyId: (id: string | null) => void;
  onError: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onInviteRevoked: (inviteId: string) => void;
  onCreateWorkspace?: (payload: CreateWorkspaceInput) => Promise<CreateWorkspaceResult>;
}

export function TeamInvitePanel({
  host, workspaces = [], workspaceId, workspaceName, workspaceColor, activeGroup,
  scopedGroups, invites, busyId, setBusyId, onError, onReload, onInviteRevoked, onCreateWorkspace,
}: TeamInvitePanelProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const [accessMode, setAccessMode] = useState<TeamAccessMode>('isolated_tenant');
  const [scopeType, setScopeType] = useState<TeamScopeType>('workspace');
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(workspaceId);
  const [createdWorkspaces, setCreatedWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [maxUses, setMaxUses] = useState(1);
  const [creating, setCreating] = useState(false);
  const [generatedUrl, setGeneratedUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => { setSelectedWorkspaceId(workspaceId); }, [workspaceId]);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) { window.clearTimeout(copyTimerRef.current); copyTimerRef.current = null; }
  }, []);

  useEffect(() => {
    const defaultGrp = activeGroup?.type === 'group' ? activeGroup : scopedGroups[0];
    setSelectedGroupId(defaultGrp ? defaultGrp.rawId || defaultGrp.id : '');
  }, [activeGroup, scopedGroups]);

  const workspaceOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string }>();
    for (const w of [...workspaces, ...createdWorkspaces]) {
      if (isRealNamedWorkspace(w)) map.set(w.id, { id: w.id, name: w.name, color: resolveWorkspaceAccentColor(w) });
    }
    if (workspaceId && workspaceId !== 'all' && workspaceId !== 'ws_shared' && !map.has(workspaceId)) {
      map.set(workspaceId, { id: workspaceId, name: workspaceName || workspaceId, color: workspaceColor });
    }
    if (!map.has(GENERAL_WORKSPACE_ID)) {
      map.set(GENERAL_WORKSPACE_ID, { id: GENERAL_WORKSPACE_ID, name: pick('通用空间', 'General Workspace'), color: '#64748B' });
    }
    return Array.from(map.values());
  }, [workspaces, createdWorkspaces, workspaceId, workspaceName, workspaceColor, pick]);

  const activeInvites = useMemo(() => filterActiveTeamInvites(invites), [invites]);
  const chosenWorkspace = workspaceOptions.find((w) => w.id === selectedWorkspaceId) || workspaceOptions[0];
  const chosenGroup =
    scopedGroups.find((g) => (g.rawId || g.id) === selectedGroupId) ||
    (activeGroup?.type === 'group' ? activeGroup : undefined);

  const handleCreateInvite = async () => {
    const isIsolated = accessMode === 'isolated_tenant';
    const targetScopeId = scopeType === 'group' ? chosenGroup?.rawId || chosenGroup?.id || '' : chosenWorkspace?.id || workspaceId;
    const targetScopeName = scopeType === 'group' ? chosenGroup?.name || targetScopeId : chosenWorkspace?.name || workspaceName;
    if (!isIsolated && !targetScopeId) {
      onError(pick('当前工作区暂无可分享的群聊，请切回按工作区邀请或先建群。', 'No group available in this workspace.'));
      return;
    }
    setCreating(true);
    onError(null);
    const res = await teamApi.createInvite(
      isIsolated
        ? { hostId: host.id, accessMode: 'isolated_tenant', expiresInHours, maxUses }
        : { hostId: host.id, accessMode: 'shared_scope', scopeType, scopeId: targetScopeId, scopeName: targetScopeName, expiresInHours, maxUses },
    );
    setCreating(false);
    if (!res.ok) { onError(formatTeamApiError(res, isZh)); return; }
    const token = res.data.token || '';
    setGeneratedUrl(res.data.inviteUrl || (token ? buildInviteShareUrl(token) : ''));
    setCopied(false);
    await onReload();
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => { setCopied(false); copyTimerRef.current = null; }, 2000);
    } catch {
      onError(pick('复制失败，请手动选中链接复制', 'Copy failed, please copy manually'));
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setBusyId(inviteId);
    onError(null);
    const res = await teamApi.revokeInvite(inviteId);
    setBusyId(null);
    if (!res.ok) { onError(formatTeamApiError(res, isZh)); return; }
    onInviteRevoked(inviteId);
  };

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 p-3.5">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink)]">
            {accessMode === 'isolated_tenant'
              ? pick('生成独立零知情隔离区邀请链接', 'Create Zero-Knowledge Isolated Invite')
              : pick('生成邀请链接（按目标空间物理隔离）', 'Create Invite Link (Workspace-isolated)')}
          </span>
          {accessMode === 'isolated_tenant' ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
              {pick('独立隔离区', 'Isolated')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: chosenWorkspace?.color || workspaceColor }} />
              {chosenWorkspace?.name || workspaceName}
            </span>
          )}
        </div>

        <TeamInviteModeToggle value={accessMode} onChange={setAccessMode} />

        {accessMode === 'shared_scope' &&
          renderSharedScopeSelector({
            pick, scopeType, setScopeType, workspaceOptions, chosenWorkspace, setSelectedWorkspaceId,
            creating, onCreateWorkspace, scopedGroups, selectedGroupId, setSelectedGroupId,
            onWorkspaceCreated: (ws) => {
              setCreatedWorkspaces((prev) => (prev.some((x) => x.id === ws.id) ? prev : [...prev, ws]));
              setSelectedWorkspaceId(ws.id); setScopeType('workspace'); onError(null);
            },
          })}

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <select aria-label={pick('有效期', 'Expires in')} value={expiresInHours} onChange={(e) => setExpiresInHours(Number(e.target.value))} className="h-8.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]">
            <option value={24}>{pick('有效期 24 小时', '24 hours')}</option><option value={72}>{pick('有效期 3 天', '3 days')}</option><option value={168}>{pick('有效期 7 天', '7 days')}</option>
          </select>
          <select aria-label={pick('可使用次数', 'Max uses')} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} className="h-8.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]">
            <option value={1}>{pick('一次性（1 人）', 'Single use (1)')}</option><option value={5}>{pick('最多 5 人', 'Up to 5')}</option><option value={10}>{pick('最多 10 人', 'Up to 10')}</option>
          </select>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
            <ShieldAlert size={12} className="text-amber-500" />{pick('高危审批锁死 Owner，额度计入你的套餐', 'Approvals stay Owner-only')}
          </span>
          <button
            type="button" data-testid="create-team-invite-btn"
            disabled={creating || (accessMode === 'shared_scope' && scopeType === 'group' && !chosenGroup)}
            onClick={() => void handleCreateInvite()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            <Link2 size={13} />{creating ? pick('生成中…', 'Creating…') : pick('生成邀请链接', 'Generate Link')}
          </button>
        </div>

        {generatedUrl && (
          <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2">
            <input readOnly value={generatedUrl} data-testid="generated-invite-url" className="h-7.5 flex-1 rounded-lg bg-[var(--surface-solid)] px-2 font-mono text-[11px] text-[var(--ink)] outline-none" />
            <button type="button" onClick={() => void handleCopy()} className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-500">
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
            </button>
          </div>
        )}
      </div>

      {renderActiveInvitesList({ pick, activeInvites, busyId, onRevokeInvite: (id) => void handleRevokeInvite(id) })}
    </div>
  );
}
