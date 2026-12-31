import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveEffectiveWorkspace } from '@/components/WorkspaceIsolationBar';
import { filterWorkspaceAgents, filterWorkspaceGroups } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import { findUpgradeTarget } from '@/lib/nodeUpgrade';
import { loadInitialUIMode, loadStoredUIMode, resolveDefaultUIMode, saveUIMode, type UIMode } from '@/lib/uiMode';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Thread } from '@/types/musedesk';
import { isDmWelcomeBusy, type SidebarFilterMode } from '@musedesk/core';

export function useWorkspaceModalsAndNav() {
  const { pick } = useT();
  const store = useWorkspaceStore();
  const {
    user, hosts, activeHostId, agents, threads, activeThreadId, skills, diff, wsStatus,
    workspaces, selectedWorkspaceId, sharedDocs, threadMemories, handoffLoading,
    downloadsManifest, nodeUpgrades, dismissedUpgrades, genesisByHost,
    boot, flash, fetchThreadMemory, setGenesisMinimized,
  } = store;

  const [search, setSearch] = useState('');
  const [lightbox, setLightbox] = useState<{ url: string; urls: string[]; index: number } | null>(null);
  const lightboxUrl = lightbox?.url ?? null;
  const openLightbox = (url: string, urls?: string[], activeIndex?: number) => {
    const list = urls && urls.length > 0 ? urls : [url];
    const idx =
      typeof activeIndex === 'number' && activeIndex >= 0 && activeIndex < list.length
        ? activeIndex
        : Math.max(0, list.indexOf(url));
    setLightbox({ url: list[idx] || url, urls: list, index: idx });
  };
  const setLightboxUrl = (url: string | null) => (url ? openLightbox(url) : setLightbox(null));
  const selectLightboxIndex = (idx: number) =>
    setLightbox((cur) => (cur && idx >= 0 && idx < cur.urls.length ? { ...cur, url: cur.urls[idx], index: idx } : cur));
  const [sbOpen, setSbOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [agentModal, setAgentModal] = useState(false);
  const [talentStudioOpen, setTalentStudioOpen] = useState(false);
  const [groupModal, setGroupModal] = useState(false);
  const [archiveModal, setArchiveModal] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [channelsOpen, setChannelsOpen] = useState(false);
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const [memorySyncOpen, setMemorySyncOpen] = useState(false);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [skillsModal, setSkillsModal] = useState(false);
  const [wizardModal, setWizardModal] = useState(false);
  const [hostModal, setHostModal] = useState(false);
  const [hostDetailFocus, setHostDetailFocus] = useState<'default' | 'maintenance'>('default');
  const [accountModal, setAccountModal] = useState(false);
  const [enginesModal, setEnginesModal] = useState(false);
  const [composerEngineMenuOpen, setComposerEngineMenuOpen] = useState(false);
  const composerEngineMenuRef = useRef<HTMLDivElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsEditOnOpen, setSettingsEditOnOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [copiedStart, setCopiedStart] = useState(false);
  const [uiMode, setUIMode] = useState<UIMode>(() => loadInitialUIMode(user));
  const [simpleTab, setSimpleTab] = useState<'chats' | 'team'>('chats');
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilterMode>('all');
  const [expandedApprovals, setExpandedApprovals] = useState<Record<string, boolean>>({});
  const [shareTargetAgent, setShareTargetAgent] = useState<Agent | null>(null);
  const [highlightedStepId, setHighlightedStepId] = useState<string | null>(null);
  const [workflowPromptMode, setWorkflowPromptMode] = useState<Record<string, 'revise' | 'supplement'>>({});
  const isSimple = uiMode === 'simple';

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileMoreOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMoreOpen]);

  useEffect(() => {
    if (!user) return;
    if (loadStoredUIMode() === null) setUIMode(resolveDefaultUIMode(user));
  }, [user]);

  useEffect(() => {
    if (!composerEngineMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!composerEngineMenuRef.current?.contains(e.target as Node)) setComposerEngineMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setComposerEngineMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [composerEngineMenuOpen]);

  useEffect(() => {
    document.title = 'MuseDesk 工作台';
    void boot();
  }, [boot]);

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
  const activeThreadTitle = useMemo(() => {
    if (!activeThread) return undefined;
    if (activeThread.type === 'group') return activeThread.name;
    const a = agents.find((x) => x.id === activeThread.agentId);
    return a?.name || activeThread.name || 'Agent';
  }, [activeThread, agents]);

  const activeHostOnline = activeHost?.status === 'online';
  const activeThreadIsGitRepo = useMemo(() => {
    if (!activeThread) return false;
    if (activeThread.isGitRepo === false) return false;
    if (diff.threadId === activeThread.id && diff.branch === 'none') return false;
    return true;
  }, [activeThread, diff.threadId, diff.branch]);
  const showGitDiffEntry = !isSimple && Boolean(activeHost) && Boolean(activeThread) && activeThreadIsGitRepo;

  useEffect(() => {
    if (!showGitDiffEntry && diffOpen) setDiffOpen(false);
  }, [showGitDiffEntry, diffOpen]);

  useEffect(() => {
    if (showMemory && activeThread && wsStatus === 'connected') fetchThreadMemory(activeThread.id);
  }, [showMemory, activeThread?.id, wsStatus, activeHostOnline, fetchThreadMemory]);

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
  const visibleDocsCount = useMemo(() => {
    if (!activeDocsWorkspaceId || activeDocsWorkspaceId === 'all') return sharedDocs.length;
    return sharedDocs.filter((d) =>
      activeDocsWorkspaceId === '__general__' || activeDocsWorkspaceId === 'ws_shared'
        ? !d.workspaceId || d.workspaceId === '__general__' || d.workspaceId === 'ws_shared'
        : d.workspaceId === activeDocsWorkspaceId,
    ).length;
  }, [sharedDocs, activeDocsWorkspaceId]);

  const namedWorkspaces = useMemo(
    () =>
      workspaces.filter(
        (w) =>
          w.id !== 'ws_shared' && w.rootPath && !w.rootPath.includes('/.musedesk/general') &&
          w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
      ),
    [workspaces],
  );

  const agentById = (id?: string): Agent | undefined => (id ? agents.find((a) => a.id === id) : undefined);
  const dmOf = (agentId: string): Thread | undefined => threads.find((t) => t.type === 'dm' && t.agentId === agentId);
  const activeDmAgent = activeThread?.type === 'dm' ? agentById(activeThread.agentId) : undefined;
  const activeDmOnline = Boolean(activeHost && activeHost.status === 'online' && wsStatus === 'connected');
  const activeDmBusy = Boolean(activeThread && isDmWelcomeBusy(activeThread));
  const canDirectSendExample = activeDmOnline && !activeDmBusy;
  const exampleDisabledReason: 'offline' | 'busy' | null = !activeDmOnline ? 'offline' : activeDmBusy ? 'busy' : null;

  const memPct = Math.max(0, Math.min(100, Math.round(activeMemory?.health?.usedPercent ?? 0)));
  const memSoft = activeMemory?.health?.softThreshold && activeMemory.health.softThreshold > 0 ? Math.round(activeMemory.health.softThreshold) : 70;
  const memHard = Math.max(activeMemory?.health?.hardThreshold && activeMemory.health.hardThreshold > 0 ? Math.round(activeMemory.health.hardThreshold) : 78, memSoft + 1);
  const memBadgeClass =
    memPct >= memHard
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
      : memPct >= memSoft
        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  const enabledSkillsCount = skills.filter((s) => s.enabled).length;
  const userInitial = (user?.displayName || user?.email || 'M').slice(0, 1).toUpperCase();

  const openHireFlow = () => {
    if (isSimple) {
      if (activeHost) setGenesisMinimized(activeHost.id, false);
      setTalentStudioOpen(true);
    } else {
      setAgentModal(true);
    }
  };
  const openSettingsDrawer = (editProfile = false) => {
    setSettingsEditOnOpen(editProfile);
    setSettingsOpen(true);
  };
  const openHostDetail = (focus: 'default' | 'maintenance' = 'default') => {
    setHostDetailFocus(focus);
    setHostModal(true);
  };
  const handleChangeUIMode = (nextMode: UIMode, onSimpleExtras?: () => void) => {
    if (nextMode === uiMode) return;
    setUIMode(nextMode);
    saveUIMode(nextMode);
    if (nextMode === 'simple') {
      setDiffOpen(false); setShowMemory(false); setArchiveModal(false); setMemorySyncOpen(false);
      setSchedulesOpen(false); setChannelsOpen(false); setHostModal(false); setEnginesModal(false);
      setComposerEngineMenuOpen(false); setHostMenuOpen(false); setPlusOpen(false);
      onSimpleExtras?.();
    }
    flash(nextMode === 'simple' ? pick('已切换为简洁模式', 'Switched to Simple mode') : pick('已切换为极客模式', 'Switched to Geek mode'));
  };

  return {
    search, setSearch, lightboxUrl, setLightboxUrl, openLightbox,
    lightboxUrls: lightbox?.urls ?? [], lightboxIndex: lightbox?.index ?? 0, selectLightboxIndex,
    sbOpen, setSbOpen, plusOpen, setPlusOpen,
    hostMenuOpen, setHostMenuOpen, mobileMoreOpen, setMobileMoreOpen, agentModal, setAgentModal,
    talentStudioOpen, setTalentStudioOpen, groupModal, setGroupModal, archiveModal, setArchiveModal,
    docsOpen, setDocsOpen, showMemory, setShowMemory, mediaOpen, setMediaOpen, channelsOpen, setChannelsOpen,
    schedulesOpen, setSchedulesOpen, memorySyncOpen, setMemorySyncOpen, cmdPaletteOpen, setCmdPaletteOpen,
    skillsModal, setSkillsModal, wizardModal, setWizardModal, hostModal, setHostModal, hostDetailFocus, setHostDetailFocus, openHostDetail,
    accountModal, setAccountModal, enginesModal, setEnginesModal, composerEngineMenuOpen, setComposerEngineMenuOpen,
    composerEngineMenuRef, settingsOpen, setSettingsOpen, settingsEditOnOpen, setSettingsEditOnOpen,
    diffOpen, setDiffOpen, copiedStart, setCopiedStart, uiMode, isSimple, simpleTab, setSimpleTab,
    sidebarFilter, setSidebarFilter, expandedApprovals, setExpandedApprovals, shareTargetAgent, setShareTargetAgent,
    highlightedStepId, setHighlightedStepId, workflowPromptMode, setWorkflowPromptMode,
    activeHost, activeUpgradeTarget, activeUpgradeState, activeGenesis, activeUpgradeDismissed,
    activeThread, isEmbeddedTalentStudio, showGenesisFloatingPill, activeMemory, activeHandoffLoading,
    activeThreadTitle, activeHostOnline, showGitDiffEntry, activeWorkspace, topbarWorkspace,
    hostAgents, hostThreads, hostGroups, filteredAgents, activeDocsWorkspaceId, visibleDocsCount,
    namedWorkspaces, agentById, dmOf, activeDmAgent, activeDmOnline, activeDmBusy,
    canDirectSendExample, exampleDisabledReason, memPct, memBadgeClass, enabledSkillsCount, userInitial,
    openHireFlow, openSettingsDrawer, handleChangeUIMode,
  };
}

export type WorkspaceModalsAndNavState = ReturnType<typeof useWorkspaceModalsAndNav>;
