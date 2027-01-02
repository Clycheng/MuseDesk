import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { useT } from '@/lib/i18n';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import { TeamAgentsTab } from './TeamAgentsTab';
import { TeamManagementHeader } from './TeamManagementHeader';
import { TeamMembersTab } from './TeamMembersTab';
import {
  formatTeamApiError, isNonOwnerHost, isTeamAccessUnsupported, teamApi,
  type TeamInviteDTO, type TeamMemberDTO,
} from './teamApi';
import {
  applyTeamMemberRemoval, applyTeamMemberUpdate, countActiveTeamMembers,
  countHostAgents, normalizeTeamAccessPayload,
} from './teamManagementLogic';

export type TeamCenterTab = 'members' | 'agents';

export interface TeamManagementModalProps {
  open: boolean;
  onClose: () => void;
  host: Host;
  workspaces: WorkspaceInfo[];
  workspaceId: string;
  workspaceName: string;
  workspaceColor: string;
  agents: Agent[];
  threads: Thread[];
  activeGroup?: Thread | null;
  scopedGroups: Thread[];
  initialTab?: TeamCenterTab;
  onOpenHub?: () => void;
  onMemberCountChange?: (count: number) => void;
}

export function TeamManagementModal({
  open, onClose, host, workspaces, workspaceId, workspaceName, workspaceColor,
  agents, threads, activeGroup, scopedGroups, initialTab = 'members', onOpenHub, onMemberCountChange,
}: TeamManagementModalProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const isMember = isNonOwnerHost(host);

  const [tab, setTab] = useState<TeamCenterTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [unsupportedCloud, setUnsupportedCloud] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<TeamInviteDTO[]>([]);
  const [members, setMembers] = useState<TeamMemberDTO[]>([]);
  const [maxMembers, setMaxMembers] = useState(10);
  const reqSeqRef = useRef(0);
  const onMemberCountChangeRef = useRef(onMemberCountChange);
  onMemberCountChangeRef.current = onMemberCountChange;

  const loadAccess = useCallback(async () => {
    if (isMember) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    setUnsupportedCloud(false);
    try {
      const res = await teamApi.listAccess(host.id);
      if (seq !== reqSeqRef.current) return;
      setLoading(false);
      if (!res.ok) {
        if (isTeamAccessUnsupported(res)) {
          setUnsupportedCloud(true);
          setInvites([]);
          setMembers([]);
          onMemberCountChangeRef.current?.(0);
          return;
        }
        setError(formatTeamApiError(res, isZh));
        return;
      }
      const normalized = normalizeTeamAccessPayload(res.data, 10);
      setInvites(normalized.invites);
      setMembers(normalized.members);
      setMaxMembers((prev) => normalizeTeamAccessPayload(res.data, prev).maxMembers);
      onMemberCountChangeRef.current?.(normalized.activeMembersCount);
    } catch {
      if (seq !== reqSeqRef.current) return;
      setLoading(false);
      setUnsupportedCloud(true);
    }
  }, [host.id, isMember, isZh]);

  useEffect(() => {
    if (!open || isMember) return;
    setTab(initialTab);
    void loadAccess();
  }, [open, isMember, initialTab, loadAccess]);

  const activeMembersCount = useMemo(() => countActiveTeamMembers(members), [members]);
  const hostAgentsCount = useMemo(() => countHostAgents(agents, host.id), [agents, host.id]);

  if (isMember) return null;

  const handleMemberUpdated = (updated: TeamMemberDTO) => setMembers((prev) => applyTeamMemberUpdate(prev, updated));
  const handleInviteRevoked = (inviteId: string) => setInvites((prev) => prev.filter((item) => item.id !== inviteId));
  const handleMemberRemoved = (memberId: string) => {
    setMembers((prev) => {
      const { members: next, activeMembersCount: count } = applyTeamMemberRemoval(prev, memberId);
      onMemberCountChangeRef.current?.(count);
      return next;
    });
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="team-management-modal" className="flex flex-col space-y-4">
        {TeamManagementHeader({
          hostName: host.name, tab, unsupportedCloud, activeMembersCount, maxMembers,
          hostAgentsCount, pick, onSelectTab: setTab, onClose,
        })}

        {tab === 'members' ? (
          <TeamMembersTab
            host={host} workspaces={workspaces} workspaceId={workspaceId} workspaceName={workspaceName}
            workspaceColor={workspaceColor} threads={threads} activeGroup={activeGroup} scopedGroups={scopedGroups}
            loading={loading} unsupportedCloud={unsupportedCloud} error={error} invites={invites}
            members={members} maxMembers={maxMembers} onReload={loadAccess} onMemberUpdated={handleMemberUpdated}
            onMemberRemoved={handleMemberRemoved} onInviteRevoked={handleInviteRevoked} onSwitchToAgents={() => setTab('agents')}
          />
        ) : (
          <TeamAgentsTab host={host} workspaces={workspaces} agents={agents} threads={threads} onClose={onClose} onOpenHub={onOpenHub} />
        )}
      </div>
    </ModalShell>
  );
}
