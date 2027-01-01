import { useMemo } from 'react';
import { resolveEffectiveWorkspace } from '@/components/WorkspaceIsolationBar';
import { filterWorkspaceAgents, filterWorkspaceGroups } from '@/features/sidebar/workspaceScope';
import { findUpgradeTarget } from '@/lib/nodeUpgrade';
import type { WorkspaceStore } from '@/stores/slices/types';
import type { Agent, Thread } from '@/types/musedesk';
import {
  countVisibleSharedDocs,
  filterNamedWorkspaces,
  isActiveThreadGitRepo,
  resolveActiveThreadTitle,
  resolveExampleSendState,
  resolveMemoryHealthBadge,
  resolveUserInitial,
} from './workspaceModalsNavHelpers';

export function useWorkspaceDerivedState(
  store: WorkspaceStore,
  opts: { search: string; isSimple: boolean; talentStudioOpen: boolean },
) {
  const {
    user, hosts, activeHostId, agents, threads, activeThreadId, skills, diff, wsStatus,
    workspaces, selectedWorkspaceId, sharedDocs, threadMemories, handoffLoading,
    downloadsManifest, nodeUpgrades, dismissedUpgrades, genesisByHost,
  } = store;
  const { search, isSimple, talentStudioOpen } = opts;

  const activeHost = useMemo(() => hosts.find((h) => h.id === activeHostId) ?? null, [hosts, activeHostId]);
  const activeUpgradeTarget = useMemo(() => findUpgradeTarget(activeHost, downloadsManifest), [activeHost, downloadsManifest]);
  const activeUpgradeState = activeHost ? nodeUpgrades[activeHost.id] : undefined;
  const activeGenesis = activeHost ? genesisByHost[activeHost.id] : undefined;
  const activeUpgradeDismissed = Boolean(
    activeHost && activeUpgradeTarget && dismissedUpgrades[activeHost.id] === activeUpgradeTarget.targetVersion,
  );
  const activeThread = useMemo(() => threads.find((t) => t.id === activeThreadId) ?? null, [threads, activeThreadId]);
  const isEmbeddedTalentStudio = Boolean(user && activeHost && activeHost.status === 'online' && !activeThread && isSimple);
  const showGenesisFloatingPill = Boolean(
    activeHost && activeGenesis && activeGenesis.minimized && !talentStudioOpen && !isEmbeddedTalentStudio,
  );
  const activeMemory = activeThread ? threadMemories[activeThread.id] : undefined;
  const activeHandoffLoading = activeThread ? handoffLoading[activeThread.id] : false;
  const activeThreadTitle = useMemo(() => resolveActiveThreadTitle(activeThread, agents), [activeThread, agents]);

  const activeHostOnline = activeHost?.status === 'online';
  const activeThreadIsGitRepo = useMemo(
    () => isActiveThreadGitRepo(activeThread, diff),
    [activeThread, diff.threadId, diff.branch],
  );
  const showGitDiffEntry = !isSimple && Boolean(activeHost) && Boolean(activeThread) && activeThreadIsGitRepo;

  const activeWorkspace = useMemo(() => workspaces.find((w) => w.id === selectedWorkspaceId) ?? null, [workspaces, selectedWorkspaceId]);
  const topbarWorkspace = useMemo(() => resolveEffectiveWorkspace(activeThread, selectedWorkspaceId, workspaces), [activeThread, selectedWorkspaceId, workspaces]);
  const hostAgents = useMemo(() => (activeHost ? agents.filter((a) => a.hostId === activeHost.id) : []), [agents, activeHost]);
  const hostThreads = useMemo(() => (activeHost ? threads.filter((t) => t.hostId === activeHost.id) : []), [threads, activeHost]);
  const hostGroups = useMemo(
    () => filterWorkspaceGroups(threads, activeHost?.id, hostAgents, selectedWorkspaceId, workspaces, search),
    [threads, activeHost, hostAgents, selectedWorkspaceId, workspaces, search],
  );
  const filteredAgents = useMemo(
    () => filterWorkspaceAgents(hostAgents, threads, selectedWorkspaceId, workspaces, search),
    [hostAgents, threads, selectedWorkspaceId, workspaces, search],
  );
  const activeDocsWorkspaceId = activeThread?.workspaceId || selectedWorkspaceId || 'all';
  const visibleDocsCount = useMemo(
    () => countVisibleSharedDocs(sharedDocs, activeDocsWorkspaceId),
    [sharedDocs, activeDocsWorkspaceId],
  );
  const namedWorkspaces = useMemo(() => filterNamedWorkspaces(workspaces), [workspaces]);

  const agentById = (id?: string): Agent | undefined => (id ? agents.find((a) => a.id === id) : undefined);
  const dmOf = (agentId: string): Thread | undefined => threads.find((t) => t.type === 'dm' && t.agentId === agentId);
  const activeDmAgent = activeThread?.type === 'dm' ? agentById(activeThread.agentId) : undefined;
  const { activeDmOnline, activeDmBusy, canDirectSendExample, exampleDisabledReason } = resolveExampleSendState(
    activeHost,
    wsStatus,
    activeThread,
  );
  const { memPct, memBadgeClass } = resolveMemoryHealthBadge(activeMemory);
  const enabledSkillsCount = skills.filter((s) => s.enabled).length;
  const userInitial = resolveUserInitial(user);

  return {
    activeHost, activeUpgradeTarget, activeUpgradeState, activeGenesis, activeUpgradeDismissed,
    activeThread, isEmbeddedTalentStudio, showGenesisFloatingPill, activeMemory, activeHandoffLoading,
    activeThreadTitle, activeHostOnline, showGitDiffEntry, activeWorkspace, topbarWorkspace,
    hostAgents, hostThreads, hostGroups, filteredAgents, activeDocsWorkspaceId, visibleDocsCount,
    namedWorkspaces, agentById, dmOf, activeDmAgent, activeDmOnline, activeDmBusy,
    canDirectSendExample, exampleDisabledReason, memPct, memBadgeClass, enabledSkillsCount, userInitial,
  };
}
