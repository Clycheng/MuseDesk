import { useEffect, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { HubModal } from '@/features/hub/HubModal';
import { GENERAL_WORKSPACE_ID, matchesSelectedWorkspace } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import { isSharedMemberHost, teamApi } from './teamApi';
import { TeamManagementModal } from './TeamManagementModal';

export interface TeamCenterTriggerProps {
  host: Host;
  activeThread?: Thread | null;
  wsStatus?: WsConnectionStatus;
  topbarWorkspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  agents: Agent[];
  threads: Thread[];
}

export function TeamCenterTrigger({
  host,
  activeThread,
  wsStatus = 'connected',
  topbarWorkspace,
  workspaces,
  agents,
  threads,
}: TeamCenterTriggerProps) {
  const { pick } = useT();
  const isMember = isSharedMemberHost(host);
  const [modalOpen, setModalOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [memberCount, setMemberCount] = useState(0);

  const hostOnline = host.status === 'online' && wsStatus === 'connected';
  const workspaceId = topbarWorkspace?.id || GENERAL_WORKSPACE_ID;
  const workspaceName = topbarWorkspace?.name || pick('通用空间', 'General');
  const workspaceColor = topbarWorkspace?.accentColor || '#0071e3';

  useEffect(() => {
    if (isMember) return;
    let cancelled = false;
    setMemberCount(0);
    void teamApi.listAccess(host.id).then((res) => {
      if (cancelled || !res.ok || !Array.isArray(res.data?.members)) return;
      setMemberCount(res.data.members.filter((m) => m.status !== 'revoked').length);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [host.id, isMember]);

  const scopedAgents = useMemo(
    () =>
      agents.filter(
        (a) =>
          a.hostId === host.id &&
          matchesSelectedWorkspace(workspaceId, workspaces, a.workspace, threads.find((t) => t.type === 'dm' && t.agentId === a.id)?.workspaceId),
      ),
    [agents, host.id, workspaceId, workspaces, threads],
  );

  const scopedGroups = useMemo(
    () => threads.filter((t) => t.hostId === host.id && t.type === 'group' && matchesSelectedWorkspace(workspaceId, workspaces, t.workspace, t.workspaceId)),
    [threads, host.id, workspaceId, workspaces],
  );

  if (isMember) return null;

  return (
    <>
      <button
        type="button"
        data-testid="topbar-team-center-btn"
        onClick={() => setModalOpen(true)}
        title={pick('团队管理：管理协作成员、授权范围与 AI 员工班底', 'Team Management: collaborators & AI agents')}
        aria-label={pick('团队管理', 'Team Management')}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
      >
        <Users size={13} className="shrink-0 text-emerald-500" />
        <span className="hidden xl:inline">{pick('团队管理', 'Team')}</span>
        {memberCount > 0 && (
          <span
            data-testid="topbar-team-center-badge"
            className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 px-1 text-[10.5px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-300"
          >
            {memberCount}
          </span>
        )}
      </button>
      <TeamManagementModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        host={host}
        workspaces={workspaces}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        workspaceColor={workspaceColor}
        agents={agents}
        threads={threads}
        activeGroup={activeThread?.type === 'group' ? activeThread : null}
        scopedGroups={scopedGroups}
        onMemberCountChange={setMemberCount}
        onOpenHub={() => { setModalOpen(false); setHubOpen(true); }}
      />
      <HubModal
        open={hubOpen}
        onClose={() => setHubOpen(false)}
        host={host}
        hostOnline={hostOnline}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        workspaceColor={workspaceColor}
        agents={scopedAgents}
        groups={scopedGroups}
      />
    </>
  );
}
