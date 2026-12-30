import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Users, X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { useT } from '@/lib/i18n';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import {
  formatTeamApiError,
  isSharedMemberHost,
  isTeamAccessUnsupported,
  teamApi,
  type TeamInviteDTO,
  type TeamMemberDTO,
} from './teamApi';
import { TeamAgentsTab } from './TeamAgentsTab';
import { TeamMembersTab } from './TeamMembersTab';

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
  open,
  onClose,
  host,
  workspaces,
  workspaceId,
  workspaceName,
  workspaceColor,
  agents,
  threads,
  activeGroup,
  scopedGroups,
  initialTab = 'members',
  onOpenHub,
  onMemberCountChange,
}: TeamManagementModalProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const isMember = isSharedMemberHost(host);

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
      const nextInvites = Array.isArray(res.data.invites) ? res.data.invites : [];
      const nextMembers = Array.isArray(res.data.members) ? res.data.members : [];
      setInvites(nextInvites);
      setMembers(nextMembers);
      if (typeof res.data.maxMembers === 'number' && res.data.maxMembers > 0) {
        setMaxMembers(res.data.maxMembers);
      }
      onMemberCountChangeRef.current?.(nextMembers.filter((m) => m.status !== 'revoked').length);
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

  const activeMembersCount = useMemo(() => members.filter((m) => m.status !== 'revoked').length, [members]);
  const hostAgentsCount = useMemo(() => agents.filter((a) => a.hostId === host.id).length, [agents, host.id]);

  if (isMember) return null;

  const handleMemberUpdated = (updated: TeamMemberDTO) => setMembers((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
  const handleInviteRevoked = (inviteId: string) => setInvites((prev) => prev.filter((item) => item.id !== inviteId));
  const handleMemberRemoved = (memberId: string) => {
    setMembers((prev) => {
      const next = prev.filter((item) => item.id !== memberId);
      onMemberCountChangeRef.current?.(next.filter((m) => m.status !== 'revoked').length);
      return next;
    });
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="team-management-modal" className="flex flex-col space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--sep)] pb-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Users size={16} />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-bold text-[var(--ink)]">
                {pick('团队管理中心', 'Team Management Center')}
              </h2>
              <p data-testid="team-modal-quota" className="truncate text-xs text-[var(--ink-2)]">
                {host.name} ·{' '}
                {unsupportedCloud
                  ? pick(`AI 员工 ${hostAgentsCount} 位`, `${hostAgentsCount} AI agents`)
                  : pick(
                      `真人成员 ${activeMembersCount}/${maxMembers} · AI 员工 ${hostAgentsCount} 位`,
                      `${activeMembersCount}/${maxMembers} members · ${hostAgentsCount} AI agents`,
                    )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
          >
            <X size={15} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--fill)] p-1">
          <button
            type="button"
            data-testid="team-tab-members"
            onClick={() => setTab('members')}
            className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'members'
                ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Users size={13} />
            <span>{pick('真人协作成员', 'Collaborators')}</span>
            {!unsupportedCloud && (
              <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] tabular-nums text-[var(--ink-2)]">
                {activeMembersCount}
              </span>
            )}
          </button>
          <button
            type="button"
            data-testid="team-tab-agents"
            onClick={() => setTab('agents')}
            className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'agents'
                ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Bot size={13} />
            <span>{pick('AI 员工班底', 'AI Agents')}</span>
            <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] tabular-nums text-[var(--ink-2)]">
              {hostAgentsCount}
            </span>
          </button>
        </div>

        {tab === 'members' ? (
          <TeamMembersTab
            host={host}
            workspaces={workspaces}
            workspaceId={workspaceId}
            workspaceName={workspaceName}
            workspaceColor={workspaceColor}
            threads={threads}
            activeGroup={activeGroup}
            scopedGroups={scopedGroups}
            loading={loading}
            unsupportedCloud={unsupportedCloud}
            error={error}
            invites={invites}
            members={members}
            maxMembers={maxMembers}
            onReload={loadAccess}
            onMemberUpdated={handleMemberUpdated}
            onMemberRemoved={handleMemberRemoved}
            onInviteRevoked={handleInviteRevoked}
            onSwitchToAgents={() => setTab('agents')}
          />
        ) : (
          <TeamAgentsTab
            host={host}
            workspaces={workspaces}
            agents={agents}
            threads={threads}
            onClose={onClose}
            onOpenHub={onOpenHub}
          />
        )}
      </div>
    </ModalShell>
  );
}
