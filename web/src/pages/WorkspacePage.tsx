import { useEffect, useMemo, useRef, useState } from 'react';
import { getEngineDisplayName } from '@/lib/constants';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { NodeUpgradeBanner } from '@/components/NodeUpgradeBanner';
import { ShareEmployeeModal } from '@/components/ShareEmployeeModal';
import { WorkflowPipelineBar } from '@/components/WorkflowPipelineBar';
import { WorkflowEmptyWelcome } from '@/components/WorkflowCards';
import { TalentStudio } from '@/components/TalentStudio';
import { findUpgradeTarget } from '@/lib/nodeUpgrade';
import { AccessGateModal, WorkspaceOverlaySlot } from '@/plugins/edition';
import { OnboardingGuide } from '@/components/OnboardingGuide';
import { ArchiveModal } from '@/components/ArchiveModal';
import { DocsDrawer } from '@/components/DocsDrawer';
import { MemoryDrawer } from '@/components/MemoryDrawer';
import { resolveEffectiveWorkspace } from '@/components/WorkspaceIsolationBar';
import {
  AccountModal,
  AddHostWizardModal,
  CreateAgentModal,
  CreateGroupModal,
  HostDetailModal,
  SkillsModal,
} from '@/components/Modals';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { LocalFilePreviewModal, LocalImageLightbox, LocalMediaDrawer } from '@/components/LocalMediaDrawer';
import { ChannelsModal } from '@/components/ChannelsModal';
import { SchedulesModal } from '@/components/SchedulesModal';
import { MemorySyncModal } from '@/components/MemorySyncModal';
import { EnginesModal } from '@/components/EnginesModal';
import {
  resetDocumentTitle,
  resolveFaviconMode,
  syncAppBadge,
  syncDocumentFavicon,
  syncDocumentTitle,
} from '@/lib/browserNotifications';
import { useT } from '@/lib/i18n';
import { useMobileViewport } from '@/lib/useMobileViewport';
import {
  loadInitialUIMode,
  loadStoredUIMode,
  resolveDefaultUIMode,
  saveUIMode,
  type UIMode,
} from '@/lib/uiMode';
import { extractUserMessageFileRefs, MAX_REFERENCED_FILES } from '@/lib/workspaceFiles';
import {
  compareThreadsForSidebar,
  computeHostAttentionSummary,
  computeOtherWorkspacesAttention,
  isDmWelcomeBusy,
  isNeedsMeAttention,
  resolveAttentionBadgeLevel,
  resolveThreadWorkspaceId,
  type AttentionKind,
  type SidebarFilterMode,
  type ThreadAttentionInfo,
} from '@musedesk/core';
import {
  formatShortTime,
  isEmptyDmConversation,
  isHiddenCompletedApproval,
  isLegacyDefaultWelcomeText,
  readFileAsPendingAttachment,
  threadLastTs,
} from '@/features/chat/chatHelpers';
import { CommandPalette } from '@/features/sidebar/CommandPalette';
import { WorkspaceSidebar } from '@/features/sidebar/WorkspaceSidebar';
import { filterWorkspaceAgents, filterWorkspaceGroups } from '@/features/sidebar/workspaceScope';
import { ChatHeaderBar } from '@/features/chat/ChatHeaderBar';
import { EmptyDmWelcomeView, OfflineHostState, OnlineEmptyHostState } from '@/features/chat/ChatEmptyStates';
import { ChatMessageFeed } from '@/features/chat/ChatMessageFeed';
import { ImageLightbox } from '@/features/chat/ImageLightbox';
import { applyMentionInsertion } from '@/features/chat/mentionComposer';
import { ChatComposer } from '@/features/composer/ChatComposer';
import type { Agent, ArchivedSession, ChatMessage, PendingAttachment, ReferencedLocalFile, Thread } from '@/types/musedesk';

export { isEmptyDmConversation };

export function WorkspacePage() {
  const { pick, locale } = useT();
  const { keyboardOpen } = useMobileViewport();
  const {
    initialized,
    booted,
    user,
    hosts,
    activeHostId,
    agents,
    threads,
    activeThreadId,
    skills,
    flashText,
    diff,
    wsStatus,
    probingEngines,
    creatingAgent,
    creatingGroup,
    createGroupError,
    workspaces,
    selectedWorkspaceId,
    archiveStats,
    archiveSessions,
    archiveLoading,
    archivePreview,
    adoptingSessionId,
    sharedDocs,
    docReader,
    boot,
    syncServer,
    setUser,
    logout,
    selectHost,
    selectThread,
    selectWorkspace,
    flash,
    sendMessage,
    removeQueuedMessage,
    clearThreadQueue,
    steerThreadNow,
    answerPermission,
    createAgent,
    switchAgentEngine,
    setAgentPermission,
    setAgentWorkspace,
    setAgentPlatformAdmin,
    updateAgentProfile,
    deleteAgent,
    createGroup,
    clearCreateGroupError,
    setWorkflowGateMode,
    sendWorkflowAction,
    sendRelayCheckpointAction,
    setGroupRelayLimit,
    requestHostDiagnostics,
    hostDiagnosticsByHostId,
    updateGroup,
    deleteGroup,
    clearThread,
    interruptThread,
    requestDiff,
    commitWorkspace,
    refreshQuotas,
    scanArchive,
    listArchive,
    previewSession,
    adoptSession,
    readDoc,
    clearDocReader,
    pinDoc,
    saveDoc,
    attachmentCache,
    attachmentTextCache,
    attachmentLoading,
    requestAttachmentPreview,
    localFS,
    localImageCache,
    localImageLoading,
    localImageViewer,
    localFileViewer,
    queuedMessages,
    threadMemories,
    handoffLoading,
    listLocalDir,
    uploadLocalFile,
    openLocalImage,
    closeLocalImage,
    openLocalFile,
    downloadLocalFile,
    openInlineFilePreview,
    closeLocalFile,
    clearLocalImageCache,
    fetchThreadMemory,
    upsertMemoryItem,
    deleteMemoryItem,
    toggleMemoryLock,
    setMemoryItemStatus,
    updateWorkspaceConfig,
    createWorkspace,
    copyWorkspaceStyle,
    triggerContextHandoff,
    setAutoHandoff,
    installSkill,
    toggleSkill,
    deleteSkill,
    deleteHost,
    downloadsManifest,
    nodeUpgrades,
    dismissedUpgrades,
    triggerNodeUpgrade,
    dismissNodeUpgrade,
    clearNodeUpgradeState,
    genesisByHost,
    startGenesis,
    confirmGenesis,
    cancelGenesis,
    setGenesisMinimized,
    readState,
    notifyLevel,
    pendingJump,
    setNotifyLevel,
    markThreadRead,
    markThreadsRead,
    markAllThreadsRead,
    setViewerReadingState,
    clearPendingJump,
  } = useWorkspaceStore();

  const [search, setSearch] = useState('');
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [citedSessions, setCitedSessions] = useState<ArchivedSession[]>([]);
  const [referencedFiles, setReferencedFiles] = useState<ReferencedLocalFile[]>([]);
  const [citeOpen, setCiteOpen] = useState(false);
  const [citeQuery, setCiteQuery] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxUrl]);
  const [dragActive, setDragActive] = useState(false);
  const [sbOpen, setSbOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  useEffect(() => {
    if (!mobileMoreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMoreOpen]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionIndex, setMentionIndex] = useState(0);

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
  const [accountModal, setAccountModal] = useState(false);
  const [enginesModal, setEnginesModal] = useState(false);
  const [composerEngineMenuOpen, setComposerEngineMenuOpen] = useState(false);
  const composerEngineMenuRef = useRef<HTMLDivElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsEditOnOpen, setSettingsEditOnOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [copiedStart, setCopiedStart] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [uiMode, setUIMode] = useState<UIMode>(() => loadInitialUIMode(user));
  const [simpleTab, setSimpleTab] = useState<'chats' | 'team'>('chats');
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilterMode>('all');
  const [sessionDividerAnchor, setSessionDividerAnchor] = useState<{
    threadId: string;
    firstUnreadIndex: number;
    firstUnreadMsgId: string;
  } | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{
    threadId: string;
    nonce: number;
  } | null>(null);
  const pendingScrollRef = useRef(false);
  const highlightCleanupRef = useRef<(() => void) | null>(null);
  const jumpBottomSyncTimerRef = useRef<number | null>(null);
  const smoothScrollSuppressUntilRef = useRef<number>(0);
  const [expandedApprovals, setExpandedApprovals] = useState<Record<string, boolean>>({});
  const [shareTargetAgent, setShareTargetAgent] = useState<Agent | null>(null);
  const [highlightedStepId, setHighlightedStepId] = useState<string | null>(null);
  const [workflowPromptMode, setWorkflowPromptMode] = useState<Record<string, 'revise' | 'supplement'>>({});
  const isSimple = uiMode === 'simple';

  useEffect(() => {
    if (!user) return;
    if (loadStoredUIMode() === null) {
      setUIMode(resolveDefaultUIMode(user));
    }
  }, [user]);

  const handleChangeUIMode = (nextMode: UIMode) => {
    if (nextMode === uiMode) return;
    setUIMode(nextMode);
    saveUIMode(nextMode);
    if (nextMode === 'simple') {
      setDiffOpen(false);
      setShowMemory(false);
      setArchiveModal(false);
      setMemorySyncOpen(false);
      setSchedulesOpen(false);
      setChannelsOpen(false);
      setHostModal(false);
      setEnginesModal(false);
      setComposerEngineMenuOpen(false);
      setCiteOpen(false);
      setHostMenuOpen(false);
      setPlusOpen(false);
    }
    flash(
      nextMode === 'simple'
        ? pick('已切换为简洁模式', 'Switched to Simple mode')
        : pick('已切换为极客模式', 'Switched to Geek mode'),
    );
  };

  useEffect(() => {
    if (!composerEngineMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!composerEngineMenuRef.current?.contains(e.target as Node)) {
        setComposerEngineMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setComposerEngineMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [composerEngineMenuOpen]);

  const feedRef = useRef<HTMLDivElement>(null);
  const feedInnerRef = useRef<HTMLDivElement>(null);
  const autoFollowRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'MuseDesk 工作台';
    void boot();
  }, [boot]);

  const activeHost = useMemo(() => hosts.find((h) => h.id === activeHostId) ?? null, [hosts, activeHostId]);
  const activeUpgradeTarget = useMemo(
    () => findUpgradeTarget(activeHost, downloadsManifest),
    [activeHost, downloadsManifest],
  );
  const activeUpgradeState = activeHost ? nodeUpgrades[activeHost.id] : undefined;
  const activeGenesis = activeHost ? genesisByHost[activeHost.id] : undefined;
  const activeUpgradeDismissed = Boolean(
    activeHost && activeUpgradeTarget && dismissedUpgrades[activeHost.id] === activeUpgradeTarget.targetVersion,
  );
  const activeThread = useMemo(() => threads.find((t) => t.id === activeThreadId) ?? null, [threads, activeThreadId]);
  const isEmbeddedTalentStudio = Boolean(
    user && activeHost && activeHost.status === 'online' && !activeThread && isSimple,
  );
  const showGenesisFloatingPill = Boolean(
    activeHost &&
      activeGenesis &&
      activeGenesis.minimized &&
      !talentStudioOpen &&
      !isEmbeddedTalentStudio,
  );
  const openHireFlow = () => {
    if (isSimple) {
      if (activeHost) setGenesisMinimized(activeHost.id, false);
      setTalentStudioOpen(true);
    } else {
      setAgentModal(true);
    }
  };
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
    if (!showGitDiffEntry && diffOpen) {
      setDiffOpen(false);
    }
  }, [showGitDiffEntry, diffOpen]);

  useEffect(() => {
    if (showMemory && activeThread && wsStatus === 'connected') {
      fetchThreadMemory(activeThread.id);
    }
  }, [showMemory, activeThread?.id, wsStatus, activeHostOnline, fetchThreadMemory]);
  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWorkspaceId) ?? null,
    [workspaces, selectedWorkspaceId],
  );
  const topbarWorkspace = useMemo(
    () => resolveEffectiveWorkspace(activeThread, selectedWorkspaceId, workspaces),
    [activeThread, selectedWorkspaceId, workspaces],
  );
  const hostAgents = useMemo(() => (activeHost ? agents.filter((a) => a.hostId === activeHost.id) : []), [agents, activeHost]);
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
    return sharedDocs.filter((d) => (activeDocsWorkspaceId === '__general__' || activeDocsWorkspaceId === 'ws_shared' ? !d.workspaceId || d.workspaceId === '__general__' || d.workspaceId === 'ws_shared' : d.workspaceId === activeDocsWorkspaceId)).length;
  }, [sharedDocs, activeDocsWorkspaceId]);

  const hostThreads = useMemo(
    () => (activeHost ? threads.filter((t) => t.hostId === activeHost.id) : []),
    [threads, activeHost],
  );
  const attentionSummary = useMemo(
    () => computeHostAttentionSummary(hostThreads, readState, workspaces),
    [hostThreads, readState, workspaces],
  );
  const attentionSummaryRef = useRef(attentionSummary);
  attentionSummaryRef.current = attentionSummary;
  const otherWorkspacesAttention = useMemo(
    () => computeOtherWorkspacesAttention(attentionSummary, selectedWorkspaceId),
    [attentionSummary, selectedWorkspaceId],
  );
  const activeThreadAttention = activeThread ? attentionSummary.byThreadId[activeThread.id] : undefined;
  const activeThreadUnreadCount = activeThreadAttention?.unreadCount ?? 0;
  const notifLang: 'zh' | 'en' = locale === 'zh-CN' ? 'zh' : 'en';

  useEffect(() => {
    if (!user || !activeHost) {
      resetDocumentTitle(notifLang);
      syncDocumentFavicon('none');
      syncAppBadge(attentionSummary, 'mute');
      return;
    }
    syncDocumentTitle(attentionSummary, notifyLevel, notifLang);
    syncDocumentFavicon(resolveFaviconMode(attentionSummary, notifyLevel));
    syncAppBadge(attentionSummary, notifyLevel);
  }, [user, activeHost, attentionSummary, notifyLevel, notifLang]);

  useEffect(() => {
    return () => {
      highlightCleanupRef.current?.();
      highlightCleanupRef.current = null;
      if (jumpBottomSyncTimerRef.current !== null) {
        window.clearTimeout(jumpBottomSyncTimerRef.current);
        jumpBottomSyncTimerRef.current = null;
      }
      resetDocumentTitle(notifLang);
      syncDocumentFavicon('none');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const syncVisibility = () => {
      const visible = typeof document === 'undefined' ? true : !document.hidden;
      setViewerReadingState(visible, autoFollowRef.current);
      if (visible && autoFollowRef.current && activeThreadId) {
        markThreadRead(activeThreadId);
      }
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
    };
  }, [activeThreadId, markThreadRead, setViewerReadingState]);

  // Lock the "New messages" divider only when user scrolled up or tab is hidden and a new unread message arrives
  useEffect(() => {
    if (!activeThread || !activeThreadAttention?.firstUnreadMessageId) return;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (autoFollowRef.current && !isHidden) return;
    setSessionDividerAnchor((prev) => {
      if (prev && prev.threadId === activeThread.id) return prev;
      return {
        threadId: activeThread.id,
        firstUnreadIndex: activeThreadAttention.firstUnreadMessageIndex,
        firstUnreadMsgId: activeThreadAttention.firstUnreadMessageId!,
      };
    });
  }, [
    activeThread?.id,
    activeThreadAttention?.firstUnreadMessageId,
    activeThreadAttention?.firstUnreadMessageIndex,
  ]);

  const scrollToBottom = (smooth = false) => {
    const el = feedRef.current;
    if (!el) return;
    autoFollowRef.current = true;
    setViewerReadingState(typeof document === 'undefined' ? true : !document.hidden, true);
    setShowScrollBottom(false);
    smoothScrollSuppressUntilRef.current = smooth ? Date.now() + 500 : 0;
    if (activeThreadId) {
      markThreadRead(activeThreadId);
    }
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  };

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 84;
    const visible = typeof document === 'undefined' ? true : !document.hidden;
    if (nearBottom) {
      smoothScrollSuppressUntilRef.current = 0;
    } else if (Date.now() < smoothScrollSuppressUntilRef.current) {
      return;
    }
    autoFollowRef.current = nearBottom;
    setViewerReadingState(visible, nearBottom);
    setShowScrollBottom(!nearBottom && el.scrollHeight > el.clientHeight + 120);
    if (nearBottom && visible && activeThreadId) {
      markThreadRead(activeThreadId);
    }
  };

  const handleAnswerPermission = (
    threadId: string,
    msgIndex: number,
    allow: boolean,
    trustTarget = false,
  ) => {
    setSessionDividerAnchor(null);
    answerPermission(threadId, msgIndex, allow, trustTarget);
  };

  const handleWorkflowAction = (
    threadId: string,
    action: 'approve' | 'accept_blocked' | 'retry' | 'cancel',
  ) => {
    setSessionDividerAnchor(null);
    sendWorkflowAction(threadId, action);
  };

  // Switch thread -> capture unread divider anchor, mark read if visible, and snap to bottom unless a targeted jump is pending
  useEffect(() => {
    const hasThread = Boolean(activeThread);
    const info = activeThreadId ? attentionSummaryRef.current.byThreadId[activeThreadId] : undefined;
    if (activeThreadId && info?.firstUnreadMessageId) {
      setSessionDividerAnchor({
        threadId: activeThreadId,
        firstUnreadIndex: info.firstUnreadMessageIndex,
        firstUnreadMsgId: info.firstUnreadMessageId,
      });
    } else {
      setSessionDividerAnchor(null);
    }

    const isTargetedJump = pendingScrollRef.current;
    autoFollowRef.current = hasThread && !isTargetedJump;
    setViewerReadingState(
      typeof document === 'undefined' ? true : !document.hidden,
      hasThread && !isTargetedJump,
    );
    setShowScrollBottom(false);

    if (activeThreadId && !isTargetedJump && typeof document !== 'undefined' && !document.hidden) {
      markThreadRead(activeThreadId);
    }

    if (!isTargetedJump) {
      requestAnimationFrame(() => {
        if (feedRef.current) {
          feedRef.current.scrollTop = hasThread ? feedRef.current.scrollHeight : 0;
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, Boolean(activeThread)]);

  // ChatGPT-style ResizeObserver: continuously follow streaming tokens, work logs, thoughts & loaded images
  // ONLY while viewing an active thread and the user hasn't scrolled up to read earlier messages
  useEffect(() => {
    if (!activeThread) return;
    const inner = feedInnerRef.current;
    const feed = feedRef.current;
    if (!inner || !feed) return;
    const ro = new ResizeObserver(() => {
      if (autoFollowRef.current) {
        feed.scrollTop = feed.scrollHeight;
      } else {
        const dist = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
        setShowScrollBottom(dist >= 84 && feed.scrollHeight > feed.clientHeight + 120);
      }
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [activeThreadId, Boolean(activeThread)]);

  // Also keep pinned if pending attachment bar grows the composer
  useEffect(() => {
    if (autoFollowRef.current && feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [pendingAttachments.length]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(220, Math.max(54, el.scrollHeight))}px`;
  }, [input, activeThreadId]);

  useEffect(() => {
    if (citeOpen && activeHost) {
      listArchive('all', 'all', citeQuery);
    }
  }, [citeOpen, citeQuery, activeHost, listArchive]);

  const addFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files).slice(0, Math.max(0, 4 - pendingAttachments.length));
    if (arr.length === 0) {
      flash('单条消息最多附带 4 个文件或截图');
      return;
    }
    const added: PendingAttachment[] = [];
    for (const f of arr) {
      if (f.size > 12_000_000) {
        flash(`${f.name} 超过 12MB，请压缩后再发送`);
        continue;
      }
      const item = await readFileAsPendingAttachment(f);
      if (item) added.push(item);
    }
    if (added.length > 0) {
      setPendingAttachments((prev) => [...prev, ...added].slice(0, 4));
    }
  };

  const agentById = (id?: string): Agent | undefined => (id ? agents.find((a) => a.id === id) : undefined);
  const dmOf = (agentId: string): Thread | undefined => threads.find((t) => t.type === 'dm' && t.agentId === agentId);

  const mentionCandidates = useMemo(() => {
    if (!activeThread || activeThread.type !== 'group') return [];
    const q = mentionQuery.trim().toLowerCase();
    return activeThread.members
      .map((id) => agents.find((a) => a.id === id))
      .filter((a): a is Agent => Boolean(a))
      .filter(
        (a) =>
          !q ||
          a.name.toLowerCase().includes(q) ||
          a.role.toLowerCase().includes(q) ||
          a.engine.toLowerCase().includes(q) ||
          getEngineDisplayName(activeHost, a.engine).toLowerCase().includes(q) ||
          (a.profile?.summary || '').toLowerCase().includes(q) ||
          (a.profile?.strengths || []).some((s) => s.toLowerCase().includes(q)),
      );
  }, [activeThread, agents, mentionQuery]);

  const insertMention = (agentName: string) => {
    const cursor = textareaRef.current?.selectionStart ?? input.length;
    const next = applyMentionInsertion(input, cursor, agentName);
    setInput(next.text);
    setMentionOpen(false);
    setMentionQuery('');
    setMentionIndex(0);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.cursorPos, next.cursorPos);
    });
  };

  const formatMessagePreview = (rawText: string) => {
    const parsed = extractUserMessageFileRefs(rawText || '');
    if (parsed.refs.length === 0) return rawText;
    const label =
      parsed.refs.length === 1
        ? `[${parsed.refs[0].name}]`
        : pick(
            `[${parsed.refs[0].name} 等 ${parsed.refs.length} 个文件]`,
            `[${parsed.refs[0].name} +${parsed.refs.length - 1}]`,
          );
    return parsed.body ? `${label} ${parsed.body}` : label;
  };

  const formatRelayReceiptPreview = (receipts: NonNullable<ChatMessage['relayReceipts']>) => {
    const last = receipts[receipts.length - 1];
    if (!last) return '';
    return last.mode === 'handoff'
      ? pick(`已转交 ${last.targetName}`, `Handed off to ${last.targetName}`)
      : pick(`已通知 ${last.targetName}`, `Notified ${last.targetName}`);
  };

  const formatAdminReceiptPreview = (receipts: NonNullable<ChatMessage['adminReceipts']>) => {
    const last = receipts[receipts.length - 1];
    if (!last) return '';
    return last.status === 'partial_failed'
      ? pick(`部分已完成 · ${last.summary}`, `Partially completed · ${last.summary}`)
      : pick(`已完成组建 · ${last.summary}`, `Created · ${last.summary}`);
  };

  const lastText = (t?: Thread) => {
    if (!t) return '';
    const m = [...t.messages]
      .reverse()
      .find(
        (x) =>
          x.from !== 'system' &&
          (x.text.trim() !== '' ||
            Boolean(x.relayMeta) ||
            Boolean(x.relayReceipts && x.relayReceipts.length > 0) ||
            Boolean(x.adminReceipts && x.adminReceipts.length > 0)),
      );
    if (!m) return pick('暂无消息', 'No messages yet');
    const preview =
      m.text.trim() !== ''
        ? formatMessagePreview(m.text)
        : m.adminReceipts && m.adminReceipts.length > 0
          ? formatAdminReceiptPreview(m.adminReceipts)
          : m.relayReceipts && m.relayReceipts.length > 0
            ? formatRelayReceiptPreview(m.relayReceipts)
            : '';
    if (m.relayMeta) {
      const fromName = m.relayMeta.fromAgentName || (isSimple ? pick('成员', 'Member') : 'Agent');
      if (m.relayMeta.mode === 'handoff') {
        return pick(`[转交] ${fromName}：${preview}`, `[Handoff] ${fromName}: ${preview}`);
      }
      return pick(`[转达] ${fromName}：${preview}`, `[Relayed] ${fromName}: ${preview}`);
    }
    const who = m.from === 'user' ? pick('我', 'You') : agentById(m.from)?.name || (isSimple ? pick('成员', 'Member') : 'Agent');
    return t.type === 'group' ? `${who}：${preview}` : preview;
  };

  const dmPreviewText = (t?: Thread) => {
    if (!t || isEmptyDmConversation(t)) return '';
    const m = [...t.messages]
      .reverse()
      .find(
        (x) =>
          x.from !== 'system' &&
          (x.text.trim() !== '' ||
            Boolean(x.relayMeta) ||
            Boolean(x.relayReceipts && x.relayReceipts.length > 0) ||
            Boolean(x.adminReceipts && x.adminReceipts.length > 0)),
      );
    if (!m) return '';
    const preview =
      m.text.trim() !== ''
        ? formatMessagePreview(m.text)
        : m.adminReceipts && m.adminReceipts.length > 0
          ? formatAdminReceiptPreview(m.adminReceipts)
          : m.relayReceipts && m.relayReceipts.length > 0
            ? formatRelayReceiptPreview(m.relayReceipts)
            : '';
    if (m.relayMeta) {
      const fromName = m.relayMeta.fromAgentName || (isSimple ? pick('成员', 'Member') : 'Agent');
      if (m.relayMeta.mode === 'handoff') {
        return pick(`[转交] ${fromName}：${preview}`, `[Handoff] ${fromName}: ${preview}`);
      }
      return pick(`[转达] ${fromName}：${preview}`, `[Relayed] ${fromName}: ${preview}`);
    }
    return m.from === 'user' ? `${pick('我', 'You')}：${preview}` : preview;
  };

  const formatShortTimeLabel = (ts: number) => formatShortTime(ts, pick);

  const simpleMixedChats = useMemo(() => {
    type ChatEntry =
      | { kind: 'group'; thread: Thread; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number }
      | { kind: 'dm'; thread: Thread; agent: Agent; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number };
    const list: ChatEntry[] = [];
    let order = 0;
    for (const g of hostGroups) {
      const info = attentionSummary.byThreadId[g.id];
      if (sidebarFilter === 'needs_me' && !isNeedsMeAttention(info)) continue;
      list.push({
        kind: 'group',
        thread: g,
        info,
        lastTs: info?.lastActivityTs || threadLastTs(g),
        busy: g.typing.length > 0,
        order: order++,
      });
    }
    for (const a of filteredAgents) {
      const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
      if (!dm) continue;
      const info = attentionSummary.byThreadId[dm.id];
      if (sidebarFilter === 'needs_me' && !isNeedsMeAttention(info)) continue;
      list.push({
        kind: 'dm',
        thread: dm,
        agent: a,
        info,
        lastTs: info?.lastActivityTs || threadLastTs(dm),
        busy: a.status === 'working' || a.status === 'waiting' || dm.typing.length > 0,
        order: order++,
      });
    }
    list.sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter));
    return list;
  }, [hostGroups, filteredAgents, threads, attentionSummary, sidebarFilter]);

  const sortedGeekGroups = useMemo(() => {
    return hostGroups
      .map((t, order) => ({ t, order, info: attentionSummary.byThreadId[t.id] }))
      .filter((item) => sidebarFilter === 'all' || isNeedsMeAttention(item.info))
      .sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter))
      .map((item) => item.t);
  }, [hostGroups, attentionSummary, sidebarFilter]);

  const sortedGeekAgents = useMemo(() => {
    return filteredAgents
      .map((a, order) => {
        const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
        const info = dm ? attentionSummary.byThreadId[dm.id] : undefined;
        return { a, dm, order, info };
      })
      .filter((item) => Boolean(item.dm))
      .filter((item) => sidebarFilter === 'all' || isNeedsMeAttention(item.info))
      .sort((a, b) => compareThreadsForSidebar(a.info, b.info, a.order, b.order, sidebarFilter));
  }, [filteredAgents, threads, attentionSummary, sidebarFilter]);

  const scopedNeedsMeStats = useMemo(() => {
    let count = 0;
    let hasTier1 = false;
    let unreadCount = 0;
    const unreadThreadIds: string[] = [];
    for (const g of hostGroups) {
      const info = attentionSummary.byThreadId[g.id];
      if (isNeedsMeAttention(info)) {
        count += 1;
        if (info?.tier === 1) hasTier1 = true;
      }
      if ((info?.unreadCount ?? 0) > 0) {
        unreadCount += info!.unreadCount;
        unreadThreadIds.push(g.id);
      }
    }
    for (const a of filteredAgents) {
      const dm = threads.find((th) => th.type === 'dm' && th.agentId === a.id);
      if (!dm) continue;
      const info = attentionSummary.byThreadId[dm.id];
      if (isNeedsMeAttention(info)) {
        count += 1;
        if (info?.tier === 1) hasTier1 = true;
      }
      if ((info?.unreadCount ?? 0) > 0) {
        unreadCount += info!.unreadCount;
        unreadThreadIds.push(dm.id);
      }
    }
    return { count, hasTier1, unreadCount, unreadThreadIds };
  }, [hostGroups, filteredAgents, threads, attentionSummary]);

  const hostBadgeLevel = resolveAttentionBadgeLevel(
    attentionSummary.tier1Total,
    attentionSummary.replyNeededCount,
    attentionSummary.unreadTotal,
  );

  const aggregateBadgeToneClass =
    hostBadgeLevel === 'urgent'
      ? 'bg-[#d92d20] text-white dark:bg-[#dc2626]'
      : hostBadgeLevel === 'reply'
        ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
        : 'bg-[#e5e7eb] text-[#374151] dark:bg-white/16 dark:text-[#e5e7eb]';

  const jumpToAttentionTarget = (target: { threadId: string; kind?: AttentionKind }) => {
    const targetThread = threads.find((th) => th.id === target.threadId);
    if (targetThread) {
      const targetWsId = resolveThreadWorkspaceId(targetThread, workspaces);
      if (selectedWorkspaceId !== 'all' && selectedWorkspaceId !== targetWsId) {
        selectWorkspace(targetWsId || 'all');
      }
    }
    if (isSimple && simpleTab !== 'chats') {
      setSimpleTab('chats');
    }
    setTalentStudioOpen(false);
    setSbOpen(false);
    pendingScrollRef.current = true;
    selectThread(target.threadId);
    setPendingScrollTarget({ threadId: target.threadId, nonce: Date.now() + Math.random() });
  };

  useEffect(() => {
    if (!pendingJump) return;
    jumpToAttentionTarget(pendingJump);
    clearPendingJump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJump?.nonce]);

  useEffect(() => {
    if (!pendingScrollTarget || activeThreadId !== pendingScrollTarget.threadId) return;
    let cancelled = false;
    let raf2: number | null = null;
    const targetTid = pendingScrollTarget.threadId;

    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const container = feedRef.current;
        pendingScrollRef.current = false;
        setPendingScrollTarget((cur) => (cur?.nonce === pendingScrollTarget.nonce ? null : cur));
        if (!container) return;

        const selectors = [
          '[data-pending-approval-card="true"]',
          '[data-testid="workflow-approval-card"]',
          '[data-testid="workflow-blocked-card"]',
          '[data-relay-paused-card="true"]',
          '[data-testid="new-messages-divider"]',
        ];
        let anchorEl: HTMLElement | null = null;
        for (const sel of selectors) {
          const matches = container.querySelectorAll<HTMLElement>(sel);
          if (matches.length > 0) {
            anchorEl = matches[matches.length - 1];
            break;
          }
        }

        if (anchorEl) {
          const containerRect = container.getBoundingClientRect();
          const anchorRect = anchorEl.getBoundingClientRect();
          const anchorBottomInContent = container.scrollTop + (anchorRect.bottom - containerRect.top);
          const contentBelowAnchor = container.scrollHeight - anchorBottomInContent;
          const anchorNearBottom =
            container.scrollHeight <= container.clientHeight + 84 || contentBelowAnchor <= 120;
          const visible = typeof document === 'undefined' ? true : !document.hidden;
          autoFollowRef.current = anchorNearBottom;
          setViewerReadingState(visible, anchorNearBottom);
          if (anchorNearBottom) {
            setShowScrollBottom(false);
          }
          anchorEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (jumpBottomSyncTimerRef.current !== null) {
            window.clearTimeout(jumpBottomSyncTimerRef.current);
          }
          jumpBottomSyncTimerRef.current = window.setTimeout(() => {
            jumpBottomSyncTimerRef.current = null;
            const liveContainer = feedRef.current;
            if (!liveContainer) return;
            const dist = liveContainer.scrollHeight - liveContainer.scrollTop - liveContainer.clientHeight;
            if (dist < 84) {
              autoFollowRef.current = true;
              setViewerReadingState(typeof document === 'undefined' ? true : !document.hidden, true);
              setShowScrollBottom(false);
            }
          }, 280);
          highlightCleanupRef.current?.();
          highlightCleanupRef.current = null;
          const highlightClasses = [
            'ring-2',
            'ring-[var(--accent)]/70',
            'ring-offset-2',
            'ring-offset-[var(--bg)]',
            'rounded-2xl',
            'transition-shadow',
          ];
          const targetEl = anchorEl;
          targetEl.classList.add(...highlightClasses);
          targetEl.setAttribute('data-attention-highlighted', 'true');
          const cleanup = () => {
            window.clearTimeout(timer);
            targetEl.classList.remove(...highlightClasses);
            targetEl.removeAttribute('data-attention-highlighted');
            if (highlightCleanupRef.current === cleanup) {
              highlightCleanupRef.current = null;
            }
          };
          const timer = window.setTimeout(cleanup, 1600);
          highlightCleanupRef.current = cleanup;
          if (typeof document !== 'undefined' && !document.hidden) {
            markThreadRead(targetTid);
          }
        } else {
          scrollToBottom(true);
        }
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, pendingScrollTarget?.nonce]);

  const activeDmAgent = activeThread?.type === 'dm' ? agentById(activeThread.agentId) : undefined;
  const activeDmOnline = Boolean(activeHost && activeHost.status === 'online' && wsStatus === 'connected');
  const activeDmBusy = Boolean(activeThread && isDmWelcomeBusy(activeThread));
  const canDirectSendExample = activeDmOnline && !activeDmBusy;
  const exampleDisabledReason: 'offline' | 'busy' | null = !activeDmOnline
    ? 'offline'
    : activeDmBusy
      ? 'busy'
      : null;

  const focusInputEnd = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = text.length;
      el.setSelectionRange(len, len);
    });
  };

  const handleExamplePrompt = (prompt: string, mode: 'send' | 'fill') => {
    const clean = prompt.trim();
    if (!clean) return;
    if (mode === 'fill') {
      focusInputEnd(clean);
      return;
    }
    if (canDirectSendExample) {
      autoFollowRef.current = true;
      setSessionDividerAnchor(null);
      setShowScrollBottom(false);
      sendMessage(clean);
      requestAnimationFrame(() => scrollToBottom(true));
      return;
    }
    focusInputEnd(clean);
    if (!activeDmOnline) {
      flash(
        isSimple
          ? pick('电脑当前离线，已将示例指令填入输入框。', 'Computer is offline — prompt filled into the input box.')
          : pick('主机当前离线，已将示例指令填入输入框', 'Host is offline — prompt filled into the input box.'),
      );
    } else {
      const busyName = activeDmAgent?.name || (isSimple ? pick('成员', 'Member') : 'Agent');
      flash(
        isSimple
          ? pick(`${busyName} 正在忙碌，已将示例指令填入输入框。`, `${busyName} is busy — prompt filled into the input box.`)
          : pick('Agent 正在忙碌，已将示例指令填入输入框', 'Agent is busy — prompt filled into the input box.'),
      );
    }
  };

  const openSettingsDrawer = (editProfile = false) => {
    setSettingsEditOnOpen(editProfile);
    setSettingsOpen(true);
  };

  const handleSend = () => {
    if (!input.trim() && pendingAttachments.length === 0 && referencedFiles.length === 0) return;
    autoFollowRef.current = true;
    setSessionDividerAnchor(null);
    setShowScrollBottom(false);
    sendMessage(input, {
      attachments: pendingAttachments,
      citedSessionIds: citedSessions.map((s) => s.id),
      referencedFiles,
    });
    setInput('');
    setPendingAttachments([]);
    setCitedSessions([]);
    setReferencedFiles([]);
    setMentionOpen(false);
    setCiteOpen(false);
    if (activeThread && workflowPromptMode[activeThread.id]) {
      setWorkflowPromptMode((prev) => {
        const next = { ...prev };
        delete next[activeThread.id];
        return next;
      });
    }
    requestAnimationFrame(() => scrollToBottom(true));
  };

  const handleJumpToWorkflowStep = (stepId: string, status: string) => {
    const container = feedRef.current;
    if (!container) return;
    if (status === 'blocked') {
      const el = container.querySelector('[data-testid="workflow-blocked-card"]');
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    const target = container.querySelector(`[data-workflow-deliverable-step="${CSS.escape(stepId)}"]`);
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedStepId(stepId);
      window.setTimeout(() => {
        setHighlightedStepId((cur) => (cur === stepId ? null : cur));
      }, 1600);
    }
  };

  const handleCiteFile = (incoming: ReferencedLocalFile | ReferencedLocalFile[]) => {
    if (!activeThread) {
      flash(pick('请先选择一个对话', 'Select a conversation first'));
      return;
    }
    const items = (Array.isArray(incoming) ? incoming : [incoming]).filter((f) => Boolean(f?.path));
    if (items.length === 0) return;

    const existingPaths = new Set(referencedFiles.map((x) => x.path));
    const uniqueNew = items.filter((f) => !existingPaths.has(f.path));

    const closeOverlaysAndFocus = () => {
      closeLocalFile();
      closeLocalImage();
      setMediaOpen(false);
      clearLocalImageCache();
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) el.focus();
      });
    };

    if (uniqueNew.length === 0) {
      closeOverlaysAndFocus();
      flash(pick('已在待引用列表中', 'Already cited in composer'));
      return;
    }

    const remainingSlots = MAX_REFERENCED_FILES - referencedFiles.length;
    if (remainingSlots <= 0) {
      flash(
        pick(
          `单条消息最多引用 ${MAX_REFERENCED_FILES} 个文件，请先移除部分引用`,
          `You can cite up to ${MAX_REFERENCED_FILES} files per message`,
        ),
      );
      return;
    }

    const toAdd = uniqueNew.slice(0, remainingSlots);
    setReferencedFiles((prev) => {
      const seen = new Set(prev.map((x) => x.path));
      const merged = [...prev];
      for (const item of toAdd) {
        if (!seen.has(item.path) && merged.length < MAX_REFERENCED_FILES) {
          seen.add(item.path);
          merged.push(item);
        }
      }
      return merged;
    });

    closeOverlaysAndFocus();
    if (uniqueNew.length > remainingSlots) {
      flash(
        pick(
          `已引用 ${toAdd.length} 个文件（单条消息上限 ${MAX_REFERENCED_FILES} 个）`,
          `Cited ${toAdd.length} file(s) (max ${MAX_REFERENCED_FILES} per message)`,
        ),
      );
    } else if (toAdd.length === 1) {
      flash(pick(`已引用「${toAdd[0].name}」`, `Cited "${toAdd[0].name}"`));
    } else {
      flash(pick(`已引用 ${toAdd.length} 个文件`, `Cited ${toAdd.length} files`));
    }
  };

  const handlePinConstraint = (rawText: string) => {
    if (!activeThread) return;
    const cleaned = rawText.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const trimmedSnippet = cleaned.length <= 180 ? cleaned : `${cleaned.slice(0, 179).trimEnd()}…`;
    const sent = hostWS.send('workspace.rules.upsert', '', '', { workspaceId: topbarWorkspace?.id || '__general__', content: trimmedSnippet, locked: true });
    flash(sent ? pick('🔒 已存入当前空间规矩档案（本空间全员自动遵守）', '🔒 Saved to workspace rules (applies to all chats in this workspace)') : pick('主机离线，无法保存空间规矩', 'Host offline, could not save workspace rule'));
  };

  const namedWorkspaces = useMemo(
    () =>
      workspaces.filter(
        (w) =>
          w.id !== 'ws_shared' &&
          w.rootPath &&
          !w.rootPath.includes('/.musedesk/general') &&
          w.name !== 'Codex 任务区' &&
          w.name !== 'Claude 临时工作区',
      ),
    [workspaces],
  );
  const memPct = Math.max(0, Math.min(100, Math.round(activeMemory?.health?.usedPercent ?? 0)));
  const memSoft =
    activeMemory?.health?.softThreshold && activeMemory.health.softThreshold > 0
      ? Math.round(activeMemory.health.softThreshold)
      : 70;
  const memHard = Math.max(
    activeMemory?.health?.hardThreshold && activeMemory.health.hardThreshold > 0
      ? Math.round(activeMemory.health.hardThreshold)
      : 78,
    memSoft + 1,
  );
  const memBadgeClass =
    memPct >= memHard
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
      : memPct >= memSoft
        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  const enabledSkillsCount = skills.filter((s) => s.enabled).length;
  const userInitial = (user?.displayName || user?.email || 'M').slice(0, 1).toUpperCase();
  const startCmd = '~/.musedesk/bin/musedesk-node start';


  return (
    <div
      className="relative grid h-[var(--app-vh,100dvh)] grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden bg-[var(--bg)] text-[var(--ink)] md:grid-cols-[300px_minmax(0,1fr)]"
      onClick={() => {
        setPlusOpen(false);
        setHostMenuOpen(false);
        setMobileMoreOpen(false);
        setMentionOpen(false);
        setCiteOpen(false);
      }}
    >
      {/* Ambient Light */}
      <div
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(38% 34% at 18% 12%, rgba(0,113,227,0.12), transparent 70%), radial-gradient(34% 30% at 86% 88%, rgba(175,82,222,0.10), transparent 70%)',
        }}
        aria-hidden="true"
      />

      {/* Mobile Scrim */}
      {sbOpen && <div onClick={() => setSbOpen(false)} className="fixed inset-0 z-30 bg-black/25 backdrop-blur-xs md:hidden" />}

      {/* Sidebar */}
      <WorkspaceSidebar
        sbOpen={sbOpen}
        user={user}
        hosts={hosts}
        activeHost={activeHost}
        activeHostId={activeHostId}
        activeThreadId={activeThreadId}
        isSimple={isSimple}
        uiMode={uiMode}
        simpleTab={simpleTab}
        sidebarFilter={sidebarFilter}
        hostMenuOpen={hostMenuOpen}
        plusOpen={plusOpen}
        search={search}
        workspaces={workspaces}
        namedWorkspaces={namedWorkspaces}
        selectedWorkspaceId={selectedWorkspaceId}
        archiveStats={archiveStats}
        attentionSummary={attentionSummary}
        otherWorkspacesAttention={otherWorkspacesAttention}
        scopedNeedsMeStats={scopedNeedsMeStats}
        hostBadgeLevel={hostBadgeLevel}
        aggregateBadgeToneClass={aggregateBadgeToneClass}
        simpleMixedChats={simpleMixedChats}
        hostGroups={hostGroups}
        filteredAgents={filteredAgents}
        sortedGeekGroups={sortedGeekGroups}
        sortedGeekAgents={sortedGeekAgents}
        enabledSkillsCount={enabledSkillsCount}
        userInitial={userInitial}
        agentById={agentById}
        dmOf={dmOf}
        lastText={lastText}
        dmPreviewText={dmPreviewText}
        formatShortTime={formatShortTimeLabel}
        onCloseSidebar={() => setSbOpen(false)}
        onToggleHostMenu={() => {
          setHostMenuOpen((v) => !v);
          setPlusOpen(false);
        }}
        onCloseHostMenu={() => setHostMenuOpen(false)}
        onTogglePlusMenu={() => {
          setPlusOpen((v) => !v);
          setHostMenuOpen(false);
        }}
        onClosePlusMenu={() => setPlusOpen(false)}
        onSelectHost={selectHost}
        onSelectThread={(tid) => {
          setTalentStudioOpen(false);
          selectThread(tid);
        }}
        onSelectWorkspace={selectWorkspace}
        onSetSearch={setSearch}
        onSetSimpleTab={setSimpleTab}
        onChangeFilter={setSidebarFilter}
        onChangeUIMode={handleChangeUIMode}
        onMarkThreadRead={markThreadRead}
        onMarkThreadsRead={markThreadsRead}
        onFlash={flash}
        onOpenWizard={() => setWizardModal(true)}
        onOpenHostDetail={() => setHostModal(true)}
        onOpenHireFlow={openHireFlow}
        onOpenGroupModal={() => setGroupModal(true)}
        onOpenArchiveModal={() => setArchiveModal(true)}
        onOpenSkillsModal={() => setSkillsModal(true)}
        onOpenMemorySync={() => setMemorySyncOpen(true)}
        onOpenSchedules={() => setSchedulesOpen(true)}
        onOpenChannels={() => setChannelsOpen(true)}
        onOpenAccountModal={() => setAccountModal(true)}
        onOpenAgentProfile={(dmThreadId) => {
          setTalentStudioOpen(false);
          selectThread(dmThreadId);
          setSbOpen(false);
          openSettingsDrawer(false);
        }}
        onOpenCommandPalette={() => setCmdPaletteOpen(true)}
      />

      {/* Main Column */}
      <main className="relative z-10 flex min-h-0 min-w-0 flex-col">
        <ChatHeaderBar
          user={user}
          activeHost={activeHost}
          activeThread={activeThread}
          agents={agents}
          threads={threads}
          workspaces={workspaces}
          topbarWorkspace={topbarWorkspace}
          activeMemory={activeMemory}
          activeHandoffLoading={Boolean(activeHandoffLoading)}
          activeGenesis={activeGenesis}
          showGenesisFloatingPill={showGenesisFloatingPill}
          flashText={flashText}
          wsStatus={wsStatus}
          probingEngines={probingEngines}
          uiMode={uiMode}
          isSimple={isSimple}
          notifyLevel={notifyLevel}
          attentionSummary={attentionSummary}
          hostBadgeLevel={hostBadgeLevel}
          aggregateBadgeToneClass={aggregateBadgeToneClass}
          visibleDocsCount={visibleDocsCount}
          showGitDiffEntry={showGitDiffEntry}
          memPct={memPct}
          memBadgeClass={memBadgeClass}
          mobileMoreOpen={mobileMoreOpen}
          setMobileMoreOpen={setMobileMoreOpen}
          agentById={agentById}
          onOpenSidebar={() => setSbOpen(true)}
          onOpenSettingsDrawer={() => openSettingsDrawer(false)}
          onOpenSettingsOrHost={() => {
            if (activeThread) {
              openSettingsDrawer(false);
            } else if (activeHost) {
              setHostModal(true);
            }
          }}
          onJumpToAttention={jumpToAttentionTarget}
          onOpenWizard={() => setWizardModal(true)}
          onOpenHostDetail={() => setHostModal(true)}
          onOpenEngines={() => setEnginesModal(true)}
          onRefreshQuota={refreshQuotas}
          onSelectThread={(tid) => {
            setTalentStudioOpen(false);
            selectThread(tid);
          }}
          onFlashOfflineSimple={() =>
            flash(
              pick(
                '当前电脑离线，请检查电脑上的 MuseDesk 连接状态。',
                'Computer is offline. Check the MuseDesk connection on your computer.',
              ),
            )
          }
          onChangeUIMode={handleChangeUIMode}
          onChangeNotifyLevel={setNotifyLevel}
          onMarkAllRead={markAllThreadsRead}
          onOpenGenesis={() => {
            if (activeHost) setGenesisMinimized(activeHost.id, false);
            setTalentStudioOpen(true);
          }}
          onUpdateWorkspace={updateWorkspaceConfig}
          onCreateWorkspace={createWorkspace}
          onCopyWorkspaceStyle={copyWorkspaceStyle}
          onOpenMemory={() => {
            if (activeThread) fetchThreadMemory(activeThread.id);
            setShowMemory(true);
          }}
          onQuickHandoff={() => {
            if (activeThread) triggerContextHandoff(activeThread.id);
          }}
          onOpenFiles={() => {
            setMediaOpen(true);
            listLocalDir('', activeThread?.workspace || '');
          }}
          onOpenDocs={() => setDocsOpen(true)}
          onOpenDiff={() => {
            if (activeThread) {
              requestDiff(activeThread.id);
              setDiffOpen(true);
            }
          }}
        />
        {user && activeHost && (
          <NodeUpgradeBanner
            uiMode={uiMode}
            target={activeUpgradeTarget}
            upgradeState={activeUpgradeState}
            dismissed={activeUpgradeDismissed}
            onTriggerUpgrade={() => triggerNodeUpgrade(activeHost.id)}
            onDismiss={() => {
              if (activeUpgradeTarget) {
                dismissNodeUpgrade(activeHost.id, activeUpgradeTarget.targetVersion);
              }
            }}
            onOpenManualUpdate={() => setWizardModal(true)}
            onClearState={() => clearNodeUpgradeState(activeHost.id)}
          />
        )}

        {showGenesisFloatingPill && activeGenesis && activeHost && (
          <GenesisFloatingPill
            session={activeGenesis}
            placement="mobile-bar"
            onOpen={() => {
              setGenesisMinimized(activeHost.id, false);
              setTalentStudioOpen(true);
            }}
          />
        )}

        {activeThread?.type === 'group' && activeThread.workflow && (
          <WorkflowPipelineBar
            workflow={activeThread.workflow}
            agents={agents}
            onJumpToStep={handleJumpToWorkflowStep}
            onToggleGateMode={(nextMode) => setWorkflowGateMode(activeThread.id, nextMode)}
          />
        )}

        {/* Feed / Onboarding / Empty Host / Chat Thread */}
        <div
          ref={feedRef}
          onScroll={handleFeedScroll}
          onWheel={() => {
            smoothScrollSuppressUntilRef.current = 0;
          }}
          onTouchStart={() => {
            smoothScrollSuppressUntilRef.current = 0;
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-6 pb-5 sm:px-6"
        >
          <div
            ref={feedInnerRef}
            className={`mx-auto flex w-full flex-col gap-3.5 ${isEmbeddedTalentStudio ? 'max-w-[840px]' : 'max-w-[780px]'}`}
          >
            {!user ? null : !activeHost ? (
              <OnboardingGuide
                user={user}
                uiMode={uiMode}
                onHostDetected={async () => {
                  await syncServer();
                  flash('主机配对成功，已自动进入工作台');
                }}
              />
            ) : !activeThread ? (
              activeHost.status !== 'online' ? (
                <OfflineHostState
                  activeHost={activeHost}
                  isSimple={isSimple}
                  startCmd={startCmd}
                  copiedStart={copiedStart}
                  onCopyStart={() => {
                    navigator.clipboard?.writeText(startCmd).catch(() => {});
                    setCopiedStart(true);
                    setTimeout(() => setCopiedStart(false), 1800);
                  }}
                  onRecheck={() => {
                    void syncServer();
                    flash(isSimple ? pick('正在重新检测连接状态…', 'Checking connection status…') : '正在检测主机状态…');
                  }}
                  onSwitchToGeek={() => handleChangeUIMode('geek')}
                  onOpenHostModal={() => setHostModal(true)}
                />
              ) : (
                <OnlineEmptyHostState
                  activeHost={activeHost}
                  hostAgents={hostAgents}
                  totalHostGroups={hostThreads.filter((th) => th.type === 'group').length}
                  creatingGroup={creatingGroup} createGroupError={createGroupError} onCreateGroup={createGroup} onClearCreateGroupError={clearCreateGroupError}
                  skills={skills}
                  wsStatus={wsStatus}
                  probingEngines={probingEngines}
                  uiMode={uiMode}
                  isSimple={isSimple}
                  activeWorkspace={activeWorkspace}
                  activeGenesis={activeGenesis}
                  archiveStats={archiveStats}
                  canOnlineUpgrade={Boolean(activeUpgradeTarget && wsStatus === 'connected')}
                  onSwitchToGeek={() => handleChangeUIMode('geek')}
                  onOpenManualCreate={() => setAgentModal(true)}
                  onOpenEngines={() => setEnginesModal(true)}
                  onOpenWizard={() => setWizardModal(true)}
                  onOpenSkills={() => setSkillsModal(true)}
                  onOpenArchive={() => setArchiveModal(true)}
                  onOpenDocs={() => setDocsOpen(true)}
                  onTriggerNodeUpgrade={() => triggerNodeUpgrade(activeHost.id)}
                  onCreateCurated={(n, r, e, wsPath, profile, greeting) =>
                    createAgent(n, r, e, wsPath, profile, greeting)
                  }
                  onStartGenesis={(payload) => startGenesis(activeHost.id, payload)}
                  onConfirmGenesis={(payload) => confirmGenesis(activeHost.id, payload)}
                  onCancelGenesis={(gid) => cancelGenesis(activeHost.id, gid)}
                  onMinimizeGenesis={() => setGenesisMinimized(activeHost.id, true)}
                  onResumeGenesisView={() => setGenesisMinimized(activeHost.id, false)}
                />
              )
            ) : isEmptyDmConversation(activeThread) && activeDmAgent ? (
              <EmptyDmWelcomeView
                activeHost={activeHost}
                activeThread={activeThread}
                activeDmAgent={activeDmAgent}
                skills={skills}
                uiMode={uiMode}
                canDirectSendExample={canDirectSendExample}
                exampleDisabledReason={exampleDisabledReason}
                onOpenMemory={() => {
                  fetchThreadMemory(activeThread.id);
                  setShowMemory(true);
                }}
                onRunPrompt={handleExamplePrompt}
                onEditProfile={() => openSettingsDrawer(true)}
                onShareProfile={() => setShareTargetAgent(activeDmAgent)}
              />
            ) : activeThread.type === 'group' &&
              activeThread.workflow &&
              activeThread.messages.length === 0 ? (
              <WorkflowEmptyWelcome
                threadName={activeThread.name}
                workflow={activeThread.workflow}
                agents={agents}
                isSimple={isSimple}
                onSendPrompt={(promptText) => {
                  sendMessage(promptText);
                }}
                onFillPrompt={(promptText) => {
                  setInput(promptText);
                  requestAnimationFrame(() => textareaRef.current?.focus());
                }}
              />
            ) : (
              <ChatMessageFeed
                activeHost={activeHost}
                activeThread={activeThread}
                agents={agents}
                hostAgents={hostAgents}
                threads={threads}
                uiMode={uiMode}
                isSimple={isSimple}
                sessionDividerAnchor={sessionDividerAnchor}
                highlightedStepId={highlightedStepId}
                expandedApprovals={expandedApprovals}
                setExpandedApprovals={setExpandedApprovals}
                attachmentCache={attachmentCache}
                attachmentTextCache={attachmentTextCache}
                attachmentLoading={attachmentLoading}
                agentById={agentById}
                isHiddenCompletedApproval={isHiddenCompletedApproval}
                onRequestAttachmentPreview={requestAttachmentPreview}
                onOpenLightbox={setLightboxUrl}
                onOpenInlineFilePreview={openInlineFilePreview}
                onOpenLocalImage={(p) => openLocalImage(p)}
                onOpenLocalFile={(p) => openLocalFile(p)}
                onDownloadLocalFile={(p, name) => downloadLocalFile(p, name)}
                onOpenMemory={() => {
                  fetchThreadMemory(activeThread.id);
                  setShowMemory(true);
                }}
                onPinConstraint={handlePinConstraint}
                onJumpThread={(tid) => {
                  setTalentStudioOpen(false);
                  selectThread(tid);
                }}
                onJumpToAttentionThread={(tid) => jumpToAttentionTarget({ threadId: tid })}
                onSwitchToGeek={() => handleChangeUIMode('geek')}
                onAnswerPermission={handleAnswerPermission}
                onWorkflowAction={handleWorkflowAction}
                onSetWorkflowPromptMode={(mode) => {
                  if (!mode) {
                    setWorkflowPromptMode((prev) => {
                      const next = { ...prev };
                      delete next[activeThread.id];
                      return next;
                    });
                    return;
                  }
                  setWorkflowPromptMode((prev) => ({ ...prev, [activeThread.id]: mode }));
                  requestAnimationFrame(() => textareaRef.current?.focus());
                }}
                onRelayCheckpointAction={(action) => sendRelayCheckpointAction(activeThread.id, action)}
              />
            )}
          </div>
        </div>

        {/* Docked Non-Occluding Composer */}
        {activeHost && activeThread && (
          <ChatComposer
            activeHost={activeHost}
            activeThread={activeThread}
            isSimple={isSimple}
            keyboardOpen={keyboardOpen}
            input={input}
            setInput={setInput}
            dragActive={dragActive}
            setDragActive={setDragActive}
            showScrollBottom={showScrollBottom}
            activeThreadUnreadCount={activeThreadUnreadCount}
            scrollToBottom={scrollToBottom}
            textareaRef={textareaRef}
            fileInputRef={fileInputRef}
            composerEngineMenuRef={composerEngineMenuRef}
            composerEngineMenuOpen={composerEngineMenuOpen}
            setComposerEngineMenuOpen={setComposerEngineMenuOpen}
            mentionOpen={mentionOpen}
            setMentionOpen={setMentionOpen}
            mentionQuery={mentionQuery}
            setMentionQuery={setMentionQuery}
            mentionIndex={mentionIndex}
            setMentionIndex={setMentionIndex}
            mentionCandidates={mentionCandidates}
            insertMention={insertMention}
            citeOpen={citeOpen}
            setCiteOpen={setCiteOpen}
            citeQuery={citeQuery}
            setCiteQuery={setCiteQuery}
            archiveSessions={archiveSessions}
            citedSessions={citedSessions}
            setCitedSessions={setCitedSessions}
            pendingAttachments={pendingAttachments}
            setPendingAttachments={setPendingAttachments}
            referencedFiles={referencedFiles}
            setReferencedFiles={setReferencedFiles}
            queuedItems={queuedMessages[activeThread.id] || []}
            workflowPromptMode={workflowPromptMode[activeThread.id]}
            agentById={agentById}
            onAddFiles={addFiles}
            onSend={handleSend}
            onInterrupt={() => interruptThread(activeThread.id)}
            onSteerNow={() => steerThreadNow(activeThread.id)}
            onClearQueue={() => clearThreadQueue(activeThread.id)}
            onRemoveQueued={(msgId) => removeQueuedMessage(activeThread.id, msgId)}
            onClearWorkflowPromptMode={() => {
              setWorkflowPromptMode((prev) => {
                const next = { ...prev };
                delete next[activeThread.id];
                return next;
              });
            }}
            onSetAgentPermission={setAgentPermission}
            onSwitchAgentEngine={switchAgentEngine}
            onOpenEnginesModal={() => setEnginesModal(true)}
            onOpenLightbox={setLightboxUrl}
          />
        )}
      </main>

      <ImageLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />

      {/* Modals & Drawers */}
      {booted && !user && (
        <AccessGateModal
          defaultMode={initialized ? 'login' : 'register'}
          onSuccess={async (u) => {
            setUser(u);
            await syncServer();
            flash(`欢迎，${u.displayName || u.email}`);
          }}
        />
      )}

      <CreateAgentModal
        open={agentModal}
        onClose={() => setAgentModal(false)}
        host={activeHost}
        existingCount={hostAgents.length}
        workspaces={workspaces}
        skills={skills}
        defaultWorkspacePath={activeWorkspace?.rootPath || ''}
        wsStatus={wsStatus}
        probingEngines={probingEngines}
        creating={creatingAgent}
        uiMode={uiMode}
        onSwitchToGeek={() => handleChangeUIMode('geek')}
        onOpenTalentStudio={() => {
          setAgentModal(false);
          if (activeHost) setGenesisMinimized(activeHost.id, false);
          setTalentStudioOpen(true);
        }}
        onOpenEngines={() => setEnginesModal(true)}
        onRefreshEngines={refreshQuotas}
        onCreate={(n, r, e, wsPath, profile) => createAgent(n, r, e, wsPath, profile)}
      />

      <TalentStudio
        variant="modal"
        open={talentStudioOpen}
        host={activeHost}
        agents={hostAgents}
        skills={skills}
        wsStatus={wsStatus}
        uiMode={uiMode}
        defaultWorkspacePath={activeWorkspace?.rootPath || ''}
        genesisSession={activeGenesis}
        onClose={() => setTalentStudioOpen(false)}
        onSwitchToGeek={() => {
          setTalentStudioOpen(false);
          handleChangeUIMode('geek');
        }}
        onOpenManualCreate={() => {
          setTalentStudioOpen(false);
          setAgentModal(true);
        }}
        onOpenEngines={() => setEnginesModal(true)}
        onOpenWizard={() => {
          setTalentStudioOpen(false);
          setWizardModal(true);
        }}
        onTriggerNodeUpgrade={activeHost ? () => triggerNodeUpgrade(activeHost.id) : undefined}
        canOnlineUpgrade={Boolean(activeUpgradeTarget && wsStatus === 'connected')}
        onCreateCurated={(n, r, e, wsPath, profile, greeting) =>
          createAgent(n, r, e, wsPath, profile, greeting)
        }
        onStartGenesis={(payload) =>
          activeHost ? startGenesis(activeHost.id, payload) : Promise.resolve(false)
        }
        onConfirmGenesis={(payload) =>
          activeHost ? confirmGenesis(activeHost.id, payload) : false
        }
        onCancelGenesis={(gid) => activeHost && cancelGenesis(activeHost.id, gid)}
        onMinimizeGenesis={() => {
          if (activeHost) setGenesisMinimized(activeHost.id, true);
          setTalentStudioOpen(false);
        }}
        onResumeGenesisView={() => activeHost && setGenesisMinimized(activeHost.id, false)}
      />

      <ArchiveModal
        open={archiveModal}
        onClose={() => setArchiveModal(false)}
        host={activeHost}
        workspaces={workspaces}
        stats={archiveStats}
        sessions={archiveSessions}
        loading={archiveLoading}
        preview={archivePreview}
        adoptingSessionId={adoptingSessionId}
        initialWorkspaceId={selectedWorkspaceId}
        onList={listArchive}
        onScan={scanArchive}
        onPreview={previewSession}
        onAdopt={adoptSession}
      />

      <DocsDrawer
        open={docsOpen}
        onClose={() => setDocsOpen(false)}
        workspaces={workspaces}
        activeWorkspaceId={activeDocsWorkspaceId}
        docs={sharedDocs}
        reader={docReader}
        onRead={readDoc}
        onClearReader={clearDocReader}
        onPin={pinDoc}
        onSave={saveDoc}
        onOpenLocalFile={(p) => openLocalFile(p)}
      />

      <MemoryDrawer
        open={showMemory}
        onClose={() => setShowMemory(false)}
        threadId={activeThread?.id ?? null}
        threadName={activeThreadTitle}
        workspaceName={activeWorkspace?.name}
        memory={activeMemory}
        handoffLoading={Boolean(activeHandoffLoading)}
        onRefresh={() => activeThread && fetchThreadMemory(activeThread.id)}
        onUpsert={(p) => activeThread && upsertMemoryItem(activeThread.id, p)}
        onDelete={(id) => activeThread && deleteMemoryItem(activeThread.id, id)}
        onToggleLock={(id, locked) => activeThread && toggleMemoryLock(activeThread.id, id, locked)}
        onSetStatus={(id, status) => activeThread && setMemoryItemStatus(activeThread.id, id, status)}
        onHandoff={() => activeThread && triggerContextHandoff(activeThread.id)}
        onToggleAutoHandoff={(en) => activeThread && setAutoHandoff(activeThread.id, en)}
      />

      <CreateGroupModal
        open={groupModal}
        onClose={() => {
          clearCreateGroupError();
          setGroupModal(false);
        }}
        agents={hostAgents}
        host={activeHost}
        wsStatus={wsStatus}
        creating={creatingGroup}
        createError={createGroupError}
        onClearCreateError={clearCreateGroupError}
        uiMode={uiMode}
        onOpenEngines={() => setEnginesModal(true)}
        onOpenTalentStudio={() => openHireFlow()}
        onCreate={(n, members, lead, workflow, autoHires) =>
          createGroup(n, members, lead, undefined, workflow, autoHires)
        }
      />

      <SkillsModal
        open={skillsModal}
        onClose={() => setSkillsModal(false)}
        skills={skills}
        uiMode={uiMode}
        onInstall={installSkill}
        onToggle={toggleSkill}
        onDelete={deleteSkill}
      />

      <AddHostWizardModal
        open={wizardModal}
        onClose={() => setWizardModal(false)}
        existingHostIds={hosts.map((h) => h.id)}
        uiMode={uiMode}
        onPaired={async (hostId) => {
          await syncServer(hostId);
        }}
        onCreateAgent={() => openHireFlow()}
      />

      <HostDetailModal
        open={hostModal}
        onClose={() => setHostModal(false)}
        host={activeHost}
        agentCount={hostAgents.length}
        enabledSkillCount={enabledSkillsCount}
        uiMode={uiMode}
        upgradeTarget={activeUpgradeTarget}
        upgradeState={activeUpgradeState}
        diagnosticsState={activeHost ? hostDiagnosticsByHostId[activeHost.id] : undefined}
        onTriggerUpgrade={activeHost ? () => triggerNodeUpgrade(activeHost.id) : undefined}
        onRequestDiagnostics={activeHost ? () => requestHostDiagnostics(activeHost.id) : undefined}
        onAddHost={() => setWizardModal(true)}
        onOpenEngines={() => setEnginesModal(true)}
        onRemoveHost={deleteHost}
      />

      <EnginesModal
        open={enginesModal}
        onClose={() => setEnginesModal(false)}
        host={activeHost}
        agents={agents}
        wsStatus={wsStatus}
        onFlash={flash}
      />

      <AccountModal
        open={accountModal}
        onClose={() => setAccountModal(false)}
        user={user}
        hostCount={hosts.length}
        agentCount={agents.length}
        skillCount={enabledSkillsCount}
        activeHost={activeHost}
        hasUpgradeAvailable={Boolean(activeUpgradeTarget)}
        uiMode={uiMode}
        onChangeUIMode={handleChangeUIMode}
        onOpenHost={() => (activeHost ? setHostModal(true) : setWizardModal(true))}
        onOpenSkills={() => setSkillsModal(true)}
        onLogout={logout}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsEditOnOpen(false);
        }}
        host={activeHost}
        thread={activeThread}
        agents={agents}
        threads={threads}
        workspaces={workspaces}
        skills={skills}
        initialEditProfile={settingsEditOnOpen}
        uiMode={uiMode}
        canDirectSendExample={canDirectSendExample}
        exampleDisabledReason={exampleDisabledReason}
        onRunExamplePrompt={handleExamplePrompt}
        onSwitchEngine={switchAgentEngine}
        onSetPermission={setAgentPermission}
        onSetWorkspace={setAgentWorkspace}
        onUpdateProfile={updateAgentProfile}
        onSetPlatformAdmin={(aid, enabled) => setAgentPlatformAdmin(aid, enabled, uiMode)}
        onClearThread={clearThread}
        onDeleteAgent={deleteAgent}
        onDeleteGroup={deleteGroup}
        onGotoThread={(tid) => selectThread(tid)}
        onUpdateGroup={updateGroup}
        onSetGroupRelayLimit={setGroupRelayLimit}
        onShareEmployee={(a) => setShareTargetAgent(a)}
      />

      <ShareEmployeeModal
        open={Boolean(shareTargetAgent)}
        onClose={() => setShareTargetAgent(null)}
        agent={shareTargetAgent}
        greeting={(() => {
          if (!shareTargetAgent) return '';
          const dm = threads.find((th) => th.type === 'dm' && th.agentId === shareTargetAgent.id);
          const first = dm?.messages.find((m) => m.from !== 'system' && m.from !== 'user');
          if (!first || isLegacyDefaultWelcomeText(first.text)) return '';
          return first.text;
        })()}
        officialSkills={skills}
      />

      <DiffDrawer
        open={diffOpen}
        onClose={() => setDiffOpen(false)}
        diff={diff}
        onCommit={() => activeThread && commitWorkspace(activeThread.id)}
      />

      <LocalMediaDrawer
        open={mediaOpen}
        onClose={() => {
          setMediaOpen(false);
          clearLocalImageCache();
        }}
        hostName={activeHost?.name || 'Host'}
        workspacePath={activeThread?.workspace || ''}
        path={localFS.path}
        parentPath={localFS.parentPath}
        shortcuts={localFS.shortcuts}
        entries={localFS.entries}
        loading={localFS.loading}
        error={localFS.error}
        imageCache={localImageCache}
        imageLoading={localImageLoading}
        uiMode={uiMode}
        isGitRepo={activeThread?.isGitRepo ?? localFS.isGitRepo}
        hostOnline={Boolean(activeHost?.status === 'online' && wsStatus === 'connected')}
        canCite={Boolean(activeThread)}
        hasTopOverlay={localFileViewer.open || localImageViewer.open}
        onCiteFile={handleCiteFile}
        onUploadFile={(dirPath, file, onProgress) =>
          uploadLocalFile(dirPath, file, {
            workspacePath: activeThread?.workspace || '',
            onProgress,
          })
        }
        onNavigate={(dir, hidden) => listLocalDir(dir || '', activeThread?.workspace || '', Boolean(hidden))}
        onOpenImage={(p, list) => openLocalImage(p, list)}
        onOpenFile={(p, meta) => openLocalFile(p, meta)}
      />

      <LocalFilePreviewModal
        viewer={localFileViewer}
        onClose={closeLocalFile}
        uiMode={uiMode}
        canCite={Boolean(activeThread)}
        onCiteFile={handleCiteFile}
        workspaceRoot={topbarWorkspace?.rootPath || activeWorkspace?.rootPath || activeThread?.workspace || ''}
        onOpenLocalFile={(p) => openLocalFile(p)}
      />

      <LocalImageLightbox
        open={localImageViewer.open}
        path={localImageViewer.path}
        list={localImageViewer.list}
        error={localImageViewer.error}
        imageCache={localImageCache}
        imageLoading={localImageLoading}
        uiMode={uiMode}
        canCite={Boolean(activeThread)}
        onCiteFile={handleCiteFile}
        onSelectPath={(nextPath) => openLocalImage(nextPath, localImageViewer.list)}
        onClose={closeLocalImage}
      />

      <ChannelsModal
        open={channelsOpen}
        onClose={() => setChannelsOpen(false)}
        threads={threads.filter((t) => t.hostId === activeHost?.id)}
        agents={hostAgents}
      />

      <SchedulesModal
        open={schedulesOpen}
        onClose={() => setSchedulesOpen(false)}
        threads={threads.filter((t) => t.hostId === activeHost?.id)}
        agents={hostAgents}
      />

      <MemorySyncModal
        open={memorySyncOpen}
        onClose={() => setMemorySyncOpen(false)}
        hostName={activeHost?.name}
      />

      <CommandPalette open={cmdPaletteOpen} onOpenChange={setCmdPaletteOpen} activeHost={activeHost} hostAgents={hostAgents} hostThreads={hostThreads} workspaces={workspaces} selectedWorkspaceId={selectedWorkspaceId} activeThreadId={activeThreadId} attentionByThreadId={attentionSummary.byThreadId} onSelectThread={(tid) => { setTalentStudioOpen(false); if (isSimple && simpleTab === 'team') setSimpleTab('chats'); selectThread(tid); setSbOpen(false); }} />
      <WorkspaceOverlaySlot identity={user} onRefreshIdentity={async () => { await syncServer(); }} />
    </div>
  );
}
