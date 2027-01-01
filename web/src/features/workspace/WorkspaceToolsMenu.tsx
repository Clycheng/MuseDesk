import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, BookMarked, ChevronDown, Share2, Sparkles, UserPlus } from 'lucide-react';
import { EvolutionScoreboardPanel } from '@/features/evolution/EvolutionScoreboardPanel';
import { HubModal } from '@/features/hub/HubModal';
import { GENERAL_WORKSPACE_ID, matchesSelectedWorkspace } from '@/features/sidebar/workspaceScope';
import { TeamInviteModal } from '@/features/team/TeamInviteModal';
import { isNonOwnerHost, isSharedScopeMemberHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import { TeamBundleModal } from './TeamBundleModal';
import { WorkspaceRulesModal } from './WorkspaceRulesModal';

export interface WorkspaceToolsMenuProps {
  host: Host;
  activeThread?: Thread | null;
  wsStatus?: WsConnectionStatus;
  topbarWorkspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  agents: Agent[];
  threads: Thread[];
}

export function WorkspaceToolsMenu({ host, activeThread, wsStatus = 'connected', topbarWorkspace, workspaces, agents, threads }: WorkspaceToolsMenuProps) {
  const { pick } = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [evolutionOpen, setEvolutionOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const isSharedMember = isSharedScopeMemberHost(host);
  const isNonOwner = isNonOwnerHost(host);

  const hostOnline = host.status === 'online' && wsStatus === 'connected';
  const workspaceId = topbarWorkspace?.id || GENERAL_WORKSPACE_ID;
  const workspaceName = topbarWorkspace?.name || pick('通用空间', 'General');
  const workspaceColor = topbarWorkspace?.accentColor || '#0071e3';

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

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

  return (
    <>
      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          data-testid="topbar-workspace-tools-btn"
          onClick={() => setMenuOpen((v) => !v)}
          title={pick('空间规矩与团队班底', 'Workspace Rules & Team Bundle')}
          className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
        >
          <BookMarked size={13} className="shrink-0 text-amber-500" />
          <span className="hidden xl:inline">{pick('规矩/班底', 'Rules & Team')}</span>
          <ChevronDown size={12} className="text-[var(--ink-2)]" />
        </button>

        {menuOpen && (
          <div data-testid="topbar-workspace-tools-menu" className="absolute right-0 z-50 mt-1.5 w-[224px] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-1.5 shadow-2xl">
            <div className="mb-1 flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor }} />
              <span className="truncate">{workspaceName}</span>
            </div>
            {!isSharedMember && (
              <button type="button" data-testid="menu-open-hub" onClick={() => { setMenuOpen(false); setHubOpen(true); }} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]">
                <Sparkles size={14} className="text-[var(--accent)]" />
                <span>{pick('MuseDesk Hub 广场', 'MuseDesk Hub')}</span>
              </button>
            )}
            <button type="button" data-testid="menu-open-workspace-rules" onClick={() => { setMenuOpen(false); setRulesOpen(true); }} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]">
              <BookMarked size={14} className="text-amber-500" />
              <span>{pick('空间规矩与偏好档案', 'Workspace Rules')}</span>
            </button>
            <button type="button" data-testid="menu-open-team-bundle" onClick={() => { setMenuOpen(false); setBundleOpen(true); }} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]">
              <Share2 size={14} className="text-[var(--accent)]" />
              <span>{pick('分享 / 导入 AI 班底', 'Share / Import Team')}</span>
            </button>
            {!isNonOwner && (
              <>
                <button type="button" data-testid="menu-open-evolution-scoreboard" onClick={() => { setMenuOpen(false); setEvolutionOpen(true); }} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]">
                  <Activity size={14} className="text-[var(--accent)]" />
                  <span>{pick('进化战绩与优化建议', 'Evolution Scoreboard')}</span>
                </button>
                <button type="button" data-testid="menu-open-team-invite" onClick={() => { setMenuOpen(false); setInviteOpen(true); }} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]">
                  <UserPlus size={14} className="text-emerald-500" />
                  <span>{pick('邀请团队协作', 'Invite Collaborators')}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {!isSharedMember && <HubModal open={hubOpen} onClose={() => setHubOpen(false)} host={host} hostOnline={hostOnline} workspaceId={workspaceId} workspaceName={workspaceName} workspaceColor={workspaceColor} agents={scopedAgents} groups={scopedGroups} />}
      <WorkspaceRulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} hostOnline={hostOnline} workspaceId={workspaceId} workspaceName={workspaceName} workspaceColor={workspaceColor} />
      <TeamBundleModal open={bundleOpen} onClose={() => setBundleOpen(false)} host={host} hostOnline={hostOnline} workspaceId={workspaceId} workspaceName={workspaceName} workspaceColor={workspaceColor} agents={scopedAgents} groups={scopedGroups} />
      {!isNonOwner && <EvolutionScoreboardPanel open={evolutionOpen} onClose={() => setEvolutionOpen(false)} hostOnline={hostOnline} workspaceId={workspaceId} workspaceName={workspaceName} workspaceColor={workspaceColor} />}
      {!isNonOwner && <TeamInviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} host={host} workspaceId={workspaceId} workspaceName={workspaceName} workspaceColor={workspaceColor} activeGroup={activeThread?.type === 'group' ? activeThread : null} scopedGroups={scopedGroups} workspaces={workspaces} agents={agents} threads={threads} onOpenHub={() => { setInviteOpen(false); setHubOpen(true); }} />}
    </>
  );
}
