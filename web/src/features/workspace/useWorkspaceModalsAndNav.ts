import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { shouldToggleShortcutsModal } from '@/lib/keyboardShortcuts';
import { loadInitialUIMode, loadStoredUIMode, resolveDefaultUIMode, saveUIMode, type UIMode } from '@/lib/uiMode';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent } from '@/types/musedesk';
import type { SidebarFilterMode } from '@musedesk/core';
import { useWorkspaceDerivedState } from './useWorkspaceDerivedState';
import { buildLightboxState, type LightboxState, selectLightboxStateIndex } from './workspaceModalsNavHelpers';

export function useWorkspaceModalsAndNav() {
  const { pick } = useT();
  const store = useWorkspaceStore();
  const { user, wsStatus, boot, flash, fetchThreadMemory, setGenesisMinimized } = store;

  const [search, setSearch] = useState('');
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const lightboxUrl = lightbox?.url ?? null;
  const openLightbox = (url: string, urls?: string[], activeIndex?: number) =>
    setLightbox(buildLightboxState(url, urls, activeIndex));
  const setLightboxUrl = (url: string | null) => (url ? openLightbox(url) : setLightbox(null));
  const selectLightboxIndex = (idx: number) => setLightbox((cur) => selectLightboxStateIndex(cur, idx));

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
  const [shortcutsModal, setShortcutsModal] = useState(false);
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

  const shortcutsGuardRef = useRef({ isOpen: false, hasBlockingOverlay: true });
  shortcutsGuardRef.current = {
    isOpen: shortcutsModal,
    hasBlockingOverlay:
      !user ||
      Boolean(lightbox) ||
      store.localImageViewer.open ||
      store.localFileViewer.open ||
      agentModal || talentStudioOpen || groupModal || archiveModal || docsOpen || showMemory ||
      mediaOpen || channelsOpen || schedulesOpen || memorySyncOpen || cmdPaletteOpen ||
      skillsModal || wizardModal || hostModal || accountModal || enginesModal ||
      settingsOpen || diffOpen || Boolean(shareTargetAgent),
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const guard = shortcutsGuardRef.current;
      const domDialogOpen = !guard.isOpen && typeof document !== 'undefined' && Boolean(document.querySelector('[role="dialog"]'));
      if (!shouldToggleShortcutsModal(e, { isOpen: guard.isOpen, hasBlockingOverlay: guard.hasBlockingOverlay || domDialogOpen })) return;
      e.preventDefault();
      setShortcutsModal((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  const derived = useWorkspaceDerivedState(store, { search, isSimple, talentStudioOpen });
  const { activeHost, activeThread, activeHostOnline, showGitDiffEntry } = derived;

  useEffect(() => {
    if (!showGitDiffEntry && diffOpen) setDiffOpen(false);
  }, [showGitDiffEntry, diffOpen]);

  useEffect(() => {
    if (showMemory && activeThread && wsStatus === 'connected') fetchThreadMemory(activeThread.id);
  }, [showMemory, activeThread?.id, wsStatus, activeHostOnline, fetchThreadMemory]);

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
    schedulesOpen, setSchedulesOpen, memorySyncOpen, setMemorySyncOpen, cmdPaletteOpen, setCmdPaletteOpen, shortcutsModal, setShortcutsModal,
    skillsModal, setSkillsModal, wizardModal, setWizardModal, hostModal, setHostModal, hostDetailFocus, setHostDetailFocus, openHostDetail,
    accountModal, setAccountModal, enginesModal, setEnginesModal, composerEngineMenuOpen, setComposerEngineMenuOpen,
    composerEngineMenuRef, settingsOpen, setSettingsOpen, settingsEditOnOpen, setSettingsEditOnOpen,
    diffOpen, setDiffOpen, copiedStart, setCopiedStart, uiMode, isSimple, simpleTab, setSimpleTab,
    sidebarFilter, setSidebarFilter, expandedApprovals, setExpandedApprovals, shareTargetAgent, setShareTargetAgent,
    highlightedStepId, setHighlightedStepId, workflowPromptMode, setWorkflowPromptMode,
    ...derived,
    openHireFlow, openSettingsDrawer, handleChangeUIMode,
  };
}

export type WorkspaceModalsAndNavState = ReturnType<typeof useWorkspaceModalsAndNav>;
