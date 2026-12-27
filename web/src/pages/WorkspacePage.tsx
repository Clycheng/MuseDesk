import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  Copy,
  Eye,
  FileCode2,
  FileDiff,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  Forward,
  Globe,
  Hash,
  History,
  Image as ImageIcon,
  ImagePlus,
  Info,
  Layers,
  Loader2,
  Lock,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  Plug,
  Plus,
  Presentation,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Terminal,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  APPLE_SPRING,
  BUILTIN_ENGINES,
  ENGINE_FULL,
  ENGINE_HEX,
  ENGINES,
  getCustomHostEngines,
  getEngineDisplayName,
  getEngineInfo,
  getHostEngineList,
  isBuiltinEngine,
  isEngineReady,
  isPluginCliEngine,
  toUIEngineKey,
} from '@/lib/constants';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { AgentAvatar, EnginePill, GroupAvatar, HostIcon } from '@/components/Avatar';
import { AIBadge } from '@/components/AIBadge';
import { AgentProfileCard } from '@/components/AgentProfileCard';
import { GenesisFloatingPill } from '@/components/GenesisFloatingPill';
import { NodeUpgradeBanner } from '@/components/NodeUpgradeBanner';
import { ShareEmployeeModal } from '@/components/ShareEmployeeModal';
import { PlatformAdminPlanCard, PlatformAdminReceiptCard } from '@/components/PlatformAdminCards';
import { WorkflowPipelineBar } from '@/components/WorkflowPipelineBar';
import {
  WorkflowApprovalCard,
  WorkflowBlockedCard,
  WorkflowDeliverableCard,
  WorkflowEmptyWelcome,
  WorkflowProcessFold,
} from '@/components/WorkflowCards';
import { TalentStudio } from '@/components/TalentStudio';
import { findUpgradeTarget } from '@/lib/nodeUpgrade';
import { DynamicIsland } from '@/components/DynamicIsland';
import { AccessGateModal, SidebarFooterSlot, WorkspaceOverlaySlot } from '@/plugins/edition';
import { OnboardingGuide } from '@/components/OnboardingGuide';
import { ArchiveModal } from '@/components/ArchiveModal';
import { ContextHealthPill, HandoffDividerCard, isHandoffDividerMessage } from '@/components/ContextHealthPill';
import { GroupRelayCheckpointCard, formatRelayPausedPillText, shouldHideTrailingRelayPausePill } from '@/components/GroupRelayCheckpointCard';
import { DocsDrawer } from '@/components/DocsDrawer';
import { MemoryDrawer } from '@/components/MemoryDrawer';
import { WorkspaceIsolationBar, resolveEffectiveWorkspace, resolveWorkspaceAccentColor } from '@/components/WorkspaceIsolationBar';
import {
  AccountModal,
  AddHostWizardModal,
  CreateAgentModal,
  CreateGroupModal,
  HostDetailModal,
  SkillsModal,
} from '@/components/Modals';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { MarkdownBody } from '@/components/MarkdownBody';
import { AppleSelect } from '@/components/AppleSelect';
import { AttachmentGallery } from '@/components/AttachmentGallery';
import { LocalFilePreviewModal, LocalImageLightbox, LocalMediaDrawer } from '@/components/LocalMediaDrawer';
import { ChannelsModal } from '@/components/ChannelsModal';
import { SchedulesModal } from '@/components/SchedulesModal';
import { MemorySyncModal } from '@/components/MemorySyncModal';
import { EnginesModal } from '@/components/EnginesModal';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { SimpleStatusPill } from '@/components/SimpleStatusPill';
import { NotificationBell } from '@/components/NotificationBell';
import {
  resetDocumentTitle,
  resolveFaviconMode,
  syncAppBadge,
  syncDocumentFavicon,
  syncDocumentTitle,
} from '@/lib/browserNotifications';
import { UIModeSwitcher } from '@/components/UIModeSwitcher';
import { WorkLogCard, parseLegacySteps } from '@/components/WorkLogCard';
import { LOCALES, useT } from '@/lib/i18n';
import {
  loadInitialUIMode,
  loadStoredUIMode,
  resolveDefaultUIMode,
  saveUIMode,
  type UIMode,
} from '@/lib/uiMode';
import {
  extractUserMessageFileRefs,
  getFileVisualKind,
  isLocalImageExt,
  MAX_REFERENCED_FILES,
} from '@/lib/workspaceFiles';
import {
  compareThreadsForSidebar,
  computeHostAttentionSummary,
  computeOtherWorkspacesAttention,
  formatBadgeCount,
  isDmWelcomeBusy,
  isNeedsMeAttention,
  isRelayPausedMessage,
  isThreadAutoWelcomeMessage,
  resolveAttentionBadgeLevel,
  resolveThreadWorkspaceId,
  shouldShowComposerStop,
  type AttentionKind,
  type SidebarFilterMode,
  type ThreadAttentionInfo,
} from '@musedesk/core';
import type { Agent, ArchivedSession, ChatMessage, PendingAttachment, ReferencedLocalFile, Thread } from '@/types/musedesk';

function isLegacyDefaultWelcomeText(text: string): boolean {
  const trimmed = text.trim();
  return (
    /^你好，我是.+（AI 引擎：.+）。/.test(trimmed) ||
    /^你好，我是\s*.+，当前由\s*.+\s*驱动。/.test(trimmed)
  );
}

export function isEmptyDmConversation(thread?: Thread | null): boolean {
  if (!thread || thread.type !== 'dm') return false;
  if (thread.typing.length > 0) return false;
  const nonSystemIndices: number[] = [];
  for (let i = 0; i < thread.messages.length; i += 1) {
    if (thread.messages[i].from !== 'system') {
      nonSystemIndices.push(i);
    }
  }
  if (nonSystemIndices.length === 0) return true;
  if (
    nonSystemIndices.length === 1 &&
    isThreadAutoWelcomeMessage(thread, thread.messages[nonSystemIndices[0]], nonSystemIndices[0])
  ) {
    return true;
  }
  return false;
}

async function readFileAsPendingAttachment(file: File): Promise<PendingAttachment | null> {
  const isImage = file.type.startsWith('image/');
  // Resize oversized retina screenshots (>1920px or >1.5MB) so remote upload stays instant
  if (isImage && file.size > 1_200_000) {
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1920;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        const b64 = dataUrl.split(',')[1] || '';
        bitmap.close();
        return {
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: (file.name || 'screenshot.jpg').replace(/\.png$/i, '.jpg'),
          mimeType: 'image/jpeg',
          dataBase64: b64,
          previewUrl: dataUrl,
          size: Math.round((b64.length * 3) / 4),
        };
      }
      bitmap.close();
    } catch {
      // Fall through to raw FileReader below
    }
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!b64) {
        resolve(null);
        return;
      }
      resolve({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || (isImage ? `screenshot-${Date.now()}.png` : 'file'),
        mimeType: file.type || 'application/octet-stream',
        dataBase64: b64,
        previewUrl: isImage ? dataUrl : '',
        size: file.size,
      });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export function WorkspacePage() {
  const { t, pick, locale, setLocale } = useT();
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
  const matchesWorkspace = (wsPath?: string, wsId?: string) => {
    if (!activeWorkspace) return true;
    if (wsId && wsId === activeWorkspace.id) return true;
    if (wsPath && activeWorkspace.rootPath && wsPath.startsWith(activeWorkspace.rootPath)) return true;
    return false;
  };
  const hostGroups = useMemo(
    () =>
      activeHost
        ? threads.filter(
            (t) =>
              t.type === 'group' &&
              t.hostId === activeHost.id &&
              matchesWorkspace(t.workspace, t.workspaceId) &&
              (!search.trim() || t.name.includes(search.trim())),
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [threads, activeHost, activeWorkspace, search],
  );
  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hostAgents.filter(
      (a) =>
        matchesWorkspace(a.workspace) &&
        (!q ||
          a.name.toLowerCase().includes(q) ||
          a.role.toLowerCase().includes(q) ||
          (a.profile?.summary || '').toLowerCase().includes(q) ||
          (a.profile?.strengths || []).some((s) => s.toLowerCase().includes(q))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostAgents, activeWorkspace, search]);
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

  const agentById = (id: string): Agent | undefined => agents.find((a) => a.id === id);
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
    setInput((prev) => {
      const m = prev.match(/(^|[\s\n])@([^\s@]*)$/);
      if (m) {
        return `${prev.slice(0, prev.length - m[2].length - 1)}@${agentName} `;
      }
      return `${prev}${prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : ''}@${agentName} `;
    });
    setMentionOpen(false);
    setMentionQuery('');
    setMentionIndex(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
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

  const isHiddenCompletedApproval = (m: ChatMessage) => {
    if (m.from === 'system' || m.from === 'user' || m.relayMeta) return false;
    if (!m.approval?.done || m.streaming) return false;
    if (m.approval.kind === 'platform_admin_plan') return false;
    if (m.text?.trim() || m.thought?.trim()) return false;
    if (m.workLog && m.workLog.length > 0) return false;
    if (parseLegacySteps(m.steps).length > 0) return false;
    if (m.attachments && m.attachments.length > 0) return false;
    if (m.citations && m.citations.length > 0) return false;
    if (m.relayReceipts && m.relayReceipts.length > 0) return false;
    if (m.adminReceipts && m.adminReceipts.length > 0) return false;
    return true;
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

  const threadLastTs = (t?: Thread): number => {
    if (!t || t.messages.length === 0) return 0;
    for (let i = t.messages.length - 1; i >= 0; i -= 1) {
      const ts = t.messages[i]?.ts;
      if (typeof ts === 'number' && ts > 0) return ts;
    }
    return 0;
  };

  const formatShortTime = (ts: number): string => {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      d.getFullYear() === yesterday.getFullYear() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getDate() === yesterday.getDate();
    if (isYesterday) return pick('昨天', 'Yesterday');
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  };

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

  const renderAttentionPrefix = (info: ThreadAttentionInfo | undefined, active: boolean) => {
    if (!info || info.kind === 'none' || info.kind === 'unread') return null;
    if (info.kind === 'reply_needed') {
      return (
        <span
          data-testid="thread-attention-badge"
          data-attention-kind="reply_needed"
          className={`shrink-0 text-[11px] font-semibold ${
            active ? 'text-white/95' : 'text-[var(--accent)] dark:text-[#60a5fa]'
          }`}
        >
          [{pick('等你回复', 'Reply')}]
        </span>
      );
    }
    const label =
      info.kind === 'approval'
        ? pick('待确认', 'Approve')
        : info.kind === 'workflow_gate'
          ? pick('等你拍板', 'Sign-off')
          : pick('已暂停', 'Paused');
    const cls = active
      ? info.urgentRed
        ? 'bg-white/95 text-[#991b1b]'
        : 'bg-white/95 text-[#92400e]'
      : info.urgentRed
        ? 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]'
        : 'bg-[#fef3c7] text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]';
    return (
      <span
        data-testid="thread-attention-badge"
        data-attention-kind={info.kind}
        className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] leading-tight font-semibold ${cls}`}
      >
        [{label}]
      </span>
    );
  };

  const renderUnreadBadge = (info: ThreadAttentionInfo | undefined, active: boolean) => {
    if (!info || info.unreadCount <= 0) return null;
    const toneClass = active
      ? info.tier === 1
        ? 'bg-white text-[#d92d20]'
        : info.tier === 2
          ? 'bg-white text-[var(--accent)] dark:text-[#0068d6]'
          : 'bg-white/25 text-white'
      : info.tier === 1
        ? 'bg-[#d92d20] text-white dark:bg-[#dc2626]'
        : info.tier === 2
          ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
          : 'bg-[#e5e7eb] text-[#374151] dark:bg-white/16 dark:text-[#e5e7eb]';
    const quickMarkSpacer = !active
      ? 'mr-7 transition-opacity md:mr-0 md:group-hover/row:opacity-0 md:group-focus-within/row:opacity-0'
      : '';
    return (
      <span
        data-testid="thread-unread-badge"
        data-attention-tier={String(info.tier)}
        className={`inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums ${toneClass} ${quickMarkSpacer}`}
      >
        {formatBadgeCount(info.unreadCount)}
      </span>
    );
  };

  const renderQuickMarkReadBtn = (
    threadId: string,
    info: ThreadAttentionInfo | undefined,
    active: boolean,
  ) => {
    if (active || !info || info.unreadCount <= 0) return null;
    return (
      <button
        type="button"
        data-testid="thread-mark-read-btn"
        data-thread-id-target={threadId}
        aria-label={pick('标为已读', 'Mark as read')}
        title={pick('标为已读', 'Mark as read')}
        onClick={(e) => {
          e.stopPropagation();
          markThreadRead(threadId);
        }}
        className="absolute right-2.5 bottom-2 z-20 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition active:bg-[var(--accent)] active:text-white md:pointer-events-none md:bg-[var(--surface-solid)] md:opacity-0 md:ring-1 md:ring-[var(--sep)] md:shadow-xs md:hover:bg-[var(--accent)] md:hover:text-white md:hover:ring-transparent md:group-hover/row:pointer-events-auto md:group-hover/row:opacity-100 md:group-focus-within/row:pointer-events-auto md:group-focus-within/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:md:hover:bg-[#0068d6]"
      >
        <Check size={12} strokeWidth={2.6} aria-hidden="true" />
      </button>
    );
  };

  const renderSidebarAttentionFilter = () => (
    <div
      data-testid="sidebar-attention-filter"
      className="mx-2 mb-1.5 flex items-center gap-1.5 pt-0.5"
    >
      <button
        type="button"
        data-testid="sidebar-filter-all"
        aria-pressed={sidebarFilter === 'all'}
        onClick={() => setSidebarFilter('all')}
        className={`inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-xs transition ${
          sidebarFilter === 'all'
            ? 'bg-[var(--fill-strong)] font-semibold text-[var(--ink)]'
            : 'font-medium text-[var(--ink-2)] hover:bg-[var(--fill-2)]'
        }`}
      >
        {pick('全部', 'All')}
      </button>
      <button
        type="button"
        data-testid="sidebar-filter-needs-me"
        aria-pressed={sidebarFilter === 'needs_me'}
        onClick={() => setSidebarFilter('needs_me')}
        className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs transition ${
          sidebarFilter === 'needs_me'
            ? 'bg-[var(--fill-strong)] font-semibold text-[var(--ink)]'
            : 'font-medium text-[var(--ink-2)] hover:bg-[var(--fill-2)]'
        }`}
      >
        <span>{pick('待我处理', 'Needs me')}</span>
        {scopedNeedsMeStats.count > 0 && (
          <span
            className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white tabular-nums ${
              scopedNeedsMeStats.hasTier1
                ? 'bg-[#d92d20] dark:bg-[#dc2626]'
                : 'bg-[var(--accent)] dark:bg-[#0068d6]'
            }`}
          >
            {formatBadgeCount(scopedNeedsMeStats.count)}
          </span>
        )}
      </button>
      {scopedNeedsMeStats.unreadCount > 0 && (
        <button
          type="button"
          data-testid="sidebar-mark-scoped-read"
          title={pick(
            '清除当前列表未读，保留待确认和拍板项',
            'Clear unread in this list; keeps approvals and sign-offs',
          )}
          onClick={() => {
            const hadTier1 = scopedNeedsMeStats.hasTier1;
            const cleared = markThreadsRead(scopedNeedsMeStats.unreadThreadIds);
            if (cleared > 0) {
              flash(
                hadTier1
                  ? pick(
                      '已清除未读，待确认和拍板项已保留',
                      'Unread cleared; pending approvals and sign-offs kept',
                    )
                  : pick('已清除当前列表未读', 'Cleared unread in this list'),
              );
            }
          }}
          className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <CheckCheck size={12} className="shrink-0" aria-hidden="true" />
          <span>{pick('一键已读', 'Mark read')}</span>
        </button>
      )}
    </div>
  );

  const renderNeedsMeEmpty = () => (
    <div
      data-testid="sidebar-needs-me-empty"
      className="flex flex-col items-center px-4 py-8 text-center"
    >
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#30d158]/15 text-[#15803d] dark:text-[#4ade80]">
        <CheckCircle2 size={18} />
      </span>
      <p className="mt-2.5 text-xs font-medium text-[var(--ink-2)]">
        {pick('当前没有待你处理的消息', "You're all caught up")}
      </p>
      {scopedNeedsMeStats.unreadCount > 0 && (
        <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-3)]">
          {pick(
            `另有 ${scopedNeedsMeStats.unreadCount} 条普通新消息，可在「全部」查看或一键已读`,
            `${scopedNeedsMeStats.unreadCount} routine updates waiting in All, or mark them read`,
          )}
        </p>
      )}
      <button
        type="button"
        data-testid="sidebar-filter-reset-all"
        onClick={() => setSidebarFilter('all')}
        className="mt-2.5 inline-flex h-7.5 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
      >
        {pick('查看全部会话', 'View all chats')}
      </button>
    </div>
  );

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

  const renderRefFileIcon = (file: ReferencedLocalFile, size = 12) => {
    if (file.isImage || isLocalImageExt(file.ext || file.name)) return <ImageIcon size={size} className="shrink-0" />;
    const kind = getFileVisualKind(file.ext || file.name);
    if (kind === 'spreadsheet') return <FileSpreadsheet size={size} className="shrink-0" />;
    if (kind === 'presentation') return <Presentation size={size} className="shrink-0" />;
    if (kind === 'html') return <Globe size={size} className="shrink-0" />;
    if (kind === 'code' || kind === 'other') return <FileCode2 size={size} className="shrink-0" />;
    return <FileText size={size} className="shrink-0" />;
  };

  const handlePinConstraint = (rawText: string) => {
    if (!activeThread) return;
    const cleaned = rawText.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const trimmedSnippet = cleaned.length <= 180 ? cleaned : `${cleaned.slice(0, 179).trimEnd()}…`;
    upsertMemoryItem(activeThread.id, {
      slot: 'constraint',
      content: trimmedSnippet,
      locked: true,
    });
    flash('🔒 已加入「必须遵守」记忆');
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

  const renderMessageText = (text: string) => {
    const names = hostAgents.map((a) => a.name).filter(Boolean);
    if (names.length === 0) return text;
    const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const parts = text.split(new RegExp(`(@(?:${escaped.join('|')}))`, 'g'));
    return parts.map((part, idx) =>
      part.startsWith('@') && names.includes(part.slice(1)) ? (
        <span key={idx} className="font-semibold underline decoration-current/40 underline-offset-2">
          {part}
        </span>
      ) : (
        <span key={idx}>{part}</span>
      ),
    );
  };

  return (
    <div
      className="relative grid h-[100dvh] grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden bg-[var(--bg)] text-[var(--ink)] md:grid-cols-[300px_minmax(0,1fr)]"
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
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-full min-h-0 w-[300px] flex-col overflow-x-hidden border-r border-[var(--sep)] bg-[var(--sidebar)] backdrop-blur-2xl transition-transform duration-300 md:static md:z-auto md:translate-none md:transform-none ${
          sbOpen ? 'translate-x-0 shadow-2xl' : 'max-md:-translate-x-full'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between px-4.5 pt-5 pb-3.5">
          <div>
            <Link to="/" className="inline-flex items-center gap-2.5 transition hover:opacity-85" title="返回 MuseDesk 官网">
              <img src="/logo.svg" alt="" width={34} height={34} className="rounded-[9px] shadow-sm" />
              <span className="text-[23px] font-bold tracking-tight">MuseDesk</span>
            </Link>

            <div className="relative mt-1" onClick={(e) => e.stopPropagation()}>
              {isSimple && activeHost && hosts.length <= 1 ? (
                <div className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      activeHost.status === 'online' ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                    }`}
                  />
                  <span className="max-w-[175px] truncate">{activeHost.name}</span>
                </div>
              ) : isSimple && !activeHost ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!user) return;
                    setWizardModal(true);
                  }}
                  className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)] hover:bg-[var(--fill-2)]"
                >
                  <span className="h-2 w-2 rounded-full bg-[var(--ink-3)]" />
                  <span className="max-w-[165px] truncate">
                    {user ? pick('尚未接入电脑', 'No computer connected') : pick('未登录', 'Not signed in')}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) return;
                      setHostMenuOpen((v) => !v);
                      setPlusOpen(false);
                    }}
                    className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)] hover:bg-[var(--fill-2)]"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        activeHost?.status === 'online' ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                      }`}
                    />
                    <span className="max-w-[165px] truncate">
                      {activeHost ? activeHost.name : user ? pick('尚未接入主机', 'No host paired') : pick('未登录', 'Not signed in')}
                    </span>
                    <ChevronDown size={12} className={`transition-transform ${hostMenuOpen ? 'rotate-180' : ''}`} />
                  </button>

                  <AnimatePresence>
                    {hostMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.92, y: -6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94, y: -4 }}
                        transition={APPLE_SPRING}
                        className="absolute top-full left-0 z-50 mt-2 w-[272px] rounded-2xl bg-[var(--surface-solid)] p-1.5 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.28)] ring-1 ring-black/8 dark:ring-white/10"
                      >
                        {hosts.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-[var(--ink-3)]">{pick('还没有已接入的主机', 'No paired hosts yet')}</div>
                        ) : (
                          hosts.map((h) => (
                            <button
                              key={h.id}
                              type="button"
                              onClick={() => {
                                setHostMenuOpen(false);
                                selectHost(h.id);
                              }}
                              className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left hover:bg-[var(--fill-2)]"
                            >
                              <HostIcon kind={h.kind} size={34} />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-semibold">{h.name}</div>
                                <div className="text-xs text-[var(--ink-2)]">
                                  {h.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}
                                  {!isSimple && ` · ${h.os}`}
                                </div>
                              </div>
                              {h.id === activeHostId && <Check size={15} className="text-[var(--accent)]" />}
                            </button>
                          ))
                        )}

                        {!isSimple && (
                          <>
                            <div className="my-1.5 h-px bg-[var(--sep)]" />

                            <button
                              type="button"
                              onClick={() => {
                                setHostMenuOpen(false);
                                setWizardModal(true);
                              }}
                              className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left text-sm font-semibold hover:bg-[var(--fill-2)]"
                            >
                              <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                                <Plus size={15} />
                              </span>
                              接入新主机
                            </button>

                            {activeHost && (
                              <button
                                type="button"
                                onClick={() => {
                                  setHostMenuOpen(false);
                                  setHostModal(true);
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left text-sm font-semibold hover:bg-[var(--fill-2)]"
                              >
                                <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                                  <Info size={15} />
                                </span>
                                主机详情
                              </button>
                            )}

                            <div className="my-1.5 h-px bg-[var(--sep)]" />
                            <Link
                              to="/demo"
                              className="flex w-full items-center gap-2.5 rounded-xl p-2 text-sm font-semibold hover:bg-[var(--fill-2)]"
                            >
                              <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                                <Sparkles size={15} />
                              </span>
                              体验交互演示
                            </Link>
                          </>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </div>
          </div>

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                if (!user) return;
                setPlusOpen((v) => !v);
                setHostMenuOpen(false);
              }}
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-[0_6px_14px_-6px_var(--accent)] transition hover:brightness-110 active:scale-90"
              aria-label="创建"
            >
              <Plus size={17} className={`transition-transform duration-300 ${plusOpen ? 'rotate-45' : ''}`} />
            </button>

            <AnimatePresence>
              {plusOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9, y: -6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.92, y: -4 }}
                  transition={APPLE_SPRING}
                  className="absolute top-full right-0 z-50 mt-2.5 w-[248px] rounded-2xl bg-[var(--surface-solid)] p-1.5 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.28)] ring-1 ring-black/8 dark:ring-white/10"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      if (!activeHost) {
                        flash(isSimple ? pick('请先接入你的电脑', 'Please connect your computer first') : '请先接入你的第一台主机');
                        setWizardModal(true);
                        return;
                      }
                      openHireFlow();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                  >
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <UserPlus size={18} />
                    </span>
                    <div>
                      <div className="text-sm font-semibold">
                        {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
                      </div>
                      <div className="text-xs text-[var(--ink-2)]">
                        {isSimple
                          ? pick('为团队添一位专注特定岗位的 AI 员工', 'Add a dedicated AI employee for a specific role')
                          : pick('一个 Agent 就是一个对话', 'Each Agent is a persistent conversation')}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      if (!activeHost) {
                        flash(
                          isSimple
                            ? pick('请先接入你的电脑', 'Please connect your computer first')
                            : pick('请先接入你的第一台主机', 'Please connect your first computer'),
                        );
                        setWizardModal(true);
                        return;
                      }
                      setGroupModal(true);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                  >
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Users size={18} />
                    </span>
                    <div>
                      <div className="text-sm font-semibold">{pick('发起群聊', 'New Group Chat')}</div>
                      <div className="text-xs text-[var(--ink-2)]">
                        {isSimple
                          ? pick('拉几位成员进群，分工协作完成一件事', 'Bring team members together to collaborate on a task')
                          : pick('让几个 Agent 一起干活', 'Have multiple Agents work together')}
                      </div>
                    </div>
                  </button>

                  {!isSimple && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlusOpen(false);
                        if (!activeHost) {
                          flash('请先接入你的第一台主机');
                          setWizardModal(true);
                          return;
                        }
                        setArchiveModal(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                    >
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                        <History size={18} />
                      </span>
                      <div>
                        <div className="text-sm font-semibold">接管历史会话</div>
                        <div className="text-xs text-[var(--ink-2)]">导入本机 CC / Codex / Antigravity记录</div>
                      </div>
                    </button>
                  )}

                  {(!isSimple || !activeHost) && (
                    <>
                      <div className="my-1.5 h-px bg-[var(--sep)]" />

                      <button
                        type="button"
                        onClick={() => {
                          setPlusOpen(false);
                          setWizardModal(true);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                      >
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                          <Server size={18} />
                        </span>
                        <div>
                          <div className="text-sm font-semibold">
                            {isSimple ? pick('接入电脑', 'Connect Computer') : pick('接入主机', 'Connect Host')}
                          </div>
                          <div className="text-xs text-[var(--ink-2)]">
                            {pick('生成配对码连接你的电脑', 'Generate a pair code for your computer')}
                          </div>
                        </div>
                      </button>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Search + Project Switcher + Archive Summary */}
        <div className="relative mx-4 mb-2 shrink-0">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isSimple ? pick('搜索消息、成员或群聊', 'Search chats, team, or groups') : t('wb.search')}
            className="h-8.5 w-full rounded-xl bg-[var(--fill)] pr-3 pl-8.5 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          />
        </div>

        {isSimple ? (
          user &&
          activeHost &&
          namedWorkspaces.length >= 2 && (
            <div className="mx-4 mb-2 shrink-0">
              <AppleSelect
                value={selectedWorkspaceId}
                onChange={selectWorkspace}
                ariaLabel={pick('按文件夹筛选', 'Filter by folder')}
                icon={<Folder size={13} />}
                triggerAttentionCount={otherWorkspacesAttention.count}
                triggerAttentionUrgent={otherWorkspacesAttention.urgent}
                triggerAttentionTitle={pick(
                  '其他工作区有待你处理的事项',
                  'Other workspaces have items needing you',
                )}
                optionAttentionTestIdPrefix="workspace-option-attention"
                options={[
                  { value: 'all', label: t('wb.allProjects') },
                  ...namedWorkspaces.map((w) => {
                    const wsAtt = attentionSummary.byWorkspaceId[w.id];
                    const attCount = wsAtt ? (wsAtt.unreadCount > 0 ? wsAtt.unreadCount : wsAtt.tier1Count) : 0;
                    return {
                      value: w.id,
                      label: w.name,
                      colorDot: resolveWorkspaceAccentColor(w),
                      attentionCount: attCount,
                      attentionUrgent: Boolean(wsAtt?.hasUrgent),
                    };
                  }),
                ]}
              />
            </div>
          )
        ) : (
          user &&
          activeHost &&
          (workspaces.length > 1 || archiveStats.sessionCount > 0) && (
            <div className="mx-4 mb-2 shrink-0 space-y-1.5">
              {workspaces.filter((w) => w.id !== 'ws_shared').length > 0 && (
                <AppleSelect
                  value={selectedWorkspaceId}
                  onChange={selectWorkspace}
                  ariaLabel="切换项目工作区"
                  icon={<FolderGit2 size={13} />}
                  triggerAttentionCount={otherWorkspacesAttention.count}
                  triggerAttentionUrgent={otherWorkspacesAttention.urgent}
                  triggerAttentionTitle={pick(
                    '其他工作区有待你处理的事项',
                    'Other workspaces have items needing you',
                  )}
                  optionAttentionTestIdPrefix="workspace-option-attention"
                  options={[
                    {
                      value: 'all',
                      label: t('wb.allProjects'),
                      badge: workspaces.filter((w) => w.id !== 'ws_shared').length,
                    },
                    ...workspaces
                      .filter((w) => w.id !== 'ws_shared')
                      .map((w) => {
                        const wsAtt = attentionSummary.byWorkspaceId[w.id];
                        const attCount = wsAtt ? (wsAtt.unreadCount > 0 ? wsAtt.unreadCount : wsAtt.tier1Count) : 0;
                        return {
                          value: w.id,
                          label: w.name,
                          colorDot: resolveWorkspaceAccentColor(w),
                          badge: w.sessionCount > 0 ? w.sessionCount : undefined,
                          attentionCount: attCount,
                          attentionUrgent: Boolean(wsAtt?.hasUrgent),
                        };
                      }),
                  ]}
                />
              )}

              <button
                type="button"
                onClick={() => {
                  setArchiveModal(true);
                  setSbOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-xl bg-[var(--accent-soft)]/75 px-2.5 py-2 text-left text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
              >
                <History size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {pick(
                    `历史汇总 · ${archiveStats.sessionCount} 会话 / ${archiveStats.docCount} 文档`,
                    `History · ${archiveStats.sessionCount} sessions / ${archiveStats.docCount} docs`,
                  )}
                </span>
                <span className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] text-white">
                  {t('wb.adopt')}
                </span>
              </button>
            </div>
          )
        )}

        {/* Simple Mode Apple-WeChat Dual-Tab Switcher (消息 / 团队) */}
        {isSimple && user && activeHost && (
          <div className="mx-4 mb-2 shrink-0">
            <div
              data-testid="simple-sidebar-tabs"
              role="tablist"
              className="grid grid-cols-2 rounded-xl bg-[var(--fill)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={simpleTab === 'chats'}
                data-simple-tab="chats"
                onClick={() => setSimpleTab('chats')}
                className={`inline-flex h-7.5 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition ${
                  simpleTab === 'chats'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <MessageSquare size={13} />
                <span>{pick('消息', 'Chats')}</span>
                {attentionSummary.aggregateBadgeCount > 0 && (
                  <span
                    data-testid="simple-chats-tab-badge"
                    data-badge-level={hostBadgeLevel}
                    className={`inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${aggregateBadgeToneClass}`}
                  >
                    {formatBadgeCount(attentionSummary.aggregateBadgeCount)}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={simpleTab === 'team'}
                data-simple-tab="team"
                onClick={() => setSimpleTab('team')}
                className={`inline-flex h-7.5 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition ${
                  simpleTab === 'team'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <Users size={13} />
                <span>{pick('团队', 'Team')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Sidebar list */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
          {!user ? (
            <div className="px-3 pt-4 text-[13px] text-[var(--ink-3)]">
              {isSimple
                ? pick('登录后即可查看消息、团队与群聊。', 'Sign in to view your chats, team, and groups.')
                : '登录后这里会显示你的主机、Agent 与群聊。'}
            </div>
          ) : !activeHost ? (
            <div className="mx-2 mt-3 rounded-2xl bg-[var(--fill-2)] p-4">
              <div className="text-sm font-semibold">
                {isSimple ? pick('还没有接入电脑', 'No computer connected') : '还没有接入主机'}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
                {isSimple
                  ? pick('连上电脑后，这里会显示你的消息与团队。', 'Connect your computer to see your chats and team here.')
                  : '按照右侧 3 步引导在电脑终端运行一行命令，连上后这里就会显示你的群聊与 Agent。'}
              </p>
              <button
                type="button"
                onClick={() => setWizardModal(true)}
                className="mt-3 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                {pick('接入我的电脑', 'Connect My Computer')}
              </button>
            </div>
          ) : isSimple ? (
            simpleTab === 'chats' ? (
              <div data-testid="simple-chats-list" className="space-y-0.5 pt-1">
                {renderSidebarAttentionFilter()}
                {simpleMixedChats.length === 0 ? (
                  sidebarFilter === 'needs_me' ? (
                    renderNeedsMeEmpty()
                  ) : (
                    <div className="px-3 py-6 text-center text-xs leading-relaxed text-[var(--ink-3)]">
                      {search.trim()
                        ? pick('没有找到匹配的消息或成员', 'No matching chats or team members')
                        : pick(
                            '还没有消息，点右上角 + 雇佣首位 AI 员工。',
                            'No chats yet. Click + above to hire your first AI employee.',
                          )}
                    </div>
                  )
                ) : (
                  simpleMixedChats.map((entry) => {
                    const active = entry.thread.id === activeThreadId;
                    const shortTime = formatShortTime(entry.lastTs);
                    const info = entry.info;
                    if (entry.kind === 'group') {
                      const g = entry.thread;
                      return (
                        <div key={g.id} className="group/row relative">
                          <button
                            type="button"
                            data-thread-id={g.id}
                            onClick={() => {
                              selectThread(g.id);
                              setSbOpen(false);
                            }}
                            className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition ${
                              active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="sidebar-active"
                                transition={APPLE_SPRING}
                                className="absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
                              />
                            )}
                            <span className="relative z-10 shrink-0">
                              <GroupAvatar
                                members={g.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                                fallbackName={g.name}
                                size={42}
                              />
                            </span>
                            <span className="relative z-10 min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span className="truncate text-[14px] font-semibold">{g.name}</span>
                                <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                                  {shortTime || pick(`${g.members.length} 人`, `${g.members.length}`)}
                                </span>
                              </span>
                              <span className="mt-0.5 flex items-center justify-between gap-2">
                                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                  {renderAttentionPrefix(info, active)}
                                  <span
                                    className={`min-w-0 flex-1 truncate text-xs ${
                                      active
                                        ? 'text-white/85'
                                        : g.workflow?.status === 'waiting_approval'
                                          ? 'font-medium text-amber-700 dark:text-amber-300'
                                          : g.workflow?.status === 'blocked'
                                            ? 'font-medium text-red-700 dark:text-red-300'
                                            : g.workflow?.status === 'running'
                                              ? 'font-medium text-[var(--accent)] dark:text-[#60a5fa]'
                                              : 'text-[var(--ink-2)]'
                                    }`}
                                  >
                                    {g.workflow
                                      ? (() => {
                                          const wf = g.workflow;
                                          const stepIdx = wf.currentStepIndex;
                                          const curStep = wf.steps[stepIdx];
                                          const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
                                          if (wf.status === 'waiting_approval') {
                                            return pick(
                                              `第 ${stepIdx + 1} 步已完成`,
                                              `Step ${stepIdx + 1} done`,
                                            );
                                          }
                                          if (wf.status === 'blocked') {
                                            return pick('质检超限，需要拍板', 'Review limit reached');
                                          }
                                          if (wf.status === 'running') {
                                            return pick(
                                              `第 ${stepIdx + 1}/${wf.steps.length} 步 · ${ownerName}处理中`,
                                              `Step ${stepIdx + 1}/${wf.steps.length} · ${ownerName} working`,
                                            );
                                          }
                                          return (
                                            lastText(g) ||
                                            pick(
                                              `自动化项目群 · ${wf.steps.length} 步流程`,
                                              `Automated Group · ${wf.steps.length} steps`,
                                            )
                                          );
                                        })()
                                      : g.typing.length > 0
                                        ? pick(
                                            `${agentById(g.typing[0])?.name || '成员'} 正在输入…`,
                                            `${agentById(g.typing[0])?.name || 'Member'} is typing…`,
                                          )
                                        : lastText(g)}
                                  </span>
                                </span>
                                {renderUnreadBadge(info, active)}
                              </span>
                            </span>
                          </button>
                          {renderQuickMarkReadBtn(g.id, info, active)}
                        </div>
                      );
                    }

                    const a = entry.agent;
                    const dm = entry.thread;
                    const previewLine = dmPreviewText(dm);
                    const subLine = previewLine || a.profile?.summary || a.role;
                    return (
                      <div key={dm.id} className="group/row relative">
                        <button
                          type="button"
                          data-thread-id={dm.id}
                          onClick={() => {
                            selectThread(dm.id);
                            setSbOpen(false);
                          }}
                          className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition ${
                            active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="sidebar-active"
                              transition={APPLE_SPRING}
                              className="absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
                            />
                          )}
                          <span className="relative z-10 shrink-0">
                            <AgentAvatar name={a.name} grad={a.grad} size={42} status={a.status} />
                          </span>
                          <span className="relative z-10 min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-1.5">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-[14px] font-semibold">{a.name}</span>
                                <AIBadge active={active} />
                              </span>
                              {shortTime && (
                                <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                                  {shortTime}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 flex items-center justify-between gap-2">
                              <span
                                className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs ${
                                  active ? 'text-white/85' : 'text-[var(--ink-2)]'
                                }`}
                              >
                                {renderAttentionPrefix(info, active)}
                                {info?.tier === 1 ? (
                                  <span className="min-w-0 flex-1 truncate">{subLine}</span>
                                ) : a.status === 'working' && dm.typing.length > 0 ? (
                                  <>
                                    <span
                                      className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${
                                        active ? 'bg-white' : 'bg-[var(--accent)]'
                                      }`}
                                    />
                                    <span className="min-w-0 flex-1 truncate">{pick('正在处理…', 'Working…')}</span>
                                  </>
                                ) : (
                                  <span className="min-w-0 flex-1 truncate">{subLine}</span>
                                )}
                              </span>
                              {renderUnreadBadge(info, active)}
                            </span>
                          </span>
                        </button>
                        {renderQuickMarkReadBtn(dm.id, info, active)}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div data-testid="simple-team-directory" className="space-y-3 pt-1">
                {/* Quick Actions Card */}
                <div className="mx-1 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                  <button
                    type="button"
                    onClick={() => {
                      openHireFlow();
                      setSbOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]"
                  >
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                      <UserPlus size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{pick('雇佣 AI 员工', 'Hire AI Employee')}</span>
                    <ChevronRight size={14} className="shrink-0 text-[var(--ink-3)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGroupModal(true);
                      setSbOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]"
                  >
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Users size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{pick('发起群聊', 'New Group Chat')}</span>
                    <ChevronRight size={14} className="shrink-0 text-[var(--ink-3)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSkillsModal(true);
                      setSbOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]"
                  >
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Layers size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{pick('专业技能库', 'Skills Library')}</span>
                    <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-2)]">
                      {enabledSkillsCount}
                    </span>
                  </button>
                </div>

                {/* My Groups */}
                <div>
                  <div className="px-3 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">
                    {pick('我的群聊', 'My Groups')}
                  </div>
                  {hostGroups.length === 0 ? (
                    <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
                      {search.trim()
                        ? pick('没有找到匹配的群聊', 'No matching groups')
                        : pick('还没有群聊', 'No groups yet')}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {hostGroups.map((g) => {
                        const active = g.id === activeThreadId;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              selectThread(g.id);
                              setSimpleTab('chats');
                              setSbOpen(false);
                            }}
                            className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition ${
                              active ? 'bg-[var(--accent)] text-white shadow-[0_8px_18px_-10px_var(--accent)]' : 'hover:bg-[var(--fill-2)]'
                            }`}
                          >
                            <GroupAvatar
                              members={g.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                              fallbackName={g.name}
                              size={36}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] font-semibold">{g.name}</span>
                              <span className={`block truncate text-[11.5px] ${active ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                                {pick(`${g.members.length} 位成员`, `${g.members.length} members`)}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Team Members */}
                <div>
                  <div className="px-3 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">
                    {pick('团队成员', 'Team Members')} ({filteredAgents.length})
                  </div>
                  {filteredAgents.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-[var(--ink-3)]">
                      {search.trim()
                        ? pick('没有找到匹配的消息或成员', 'No matching chats or team members')
                        : pick('还没有团队成员，点右上角 + 雇佣一位。', 'No team members yet. Click + above to hire one.')}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {filteredAgents.map((a) => {
                        const dm = dmOf(a.id);
                        if (!dm) return null;
                        const active = dm.id === activeThreadId;
                        const roleLine = a.profile?.summary || a.role;
                        return (
                          <div
                            key={a.id}
                            className={`flex items-center gap-1 rounded-2xl pr-1.5 transition ${
                              active
                                ? 'bg-[var(--accent)] text-white shadow-[0_8px_18px_-10px_var(--accent)]'
                                : 'hover:bg-[var(--fill-2)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                selectThread(dm.id);
                                setSimpleTab('chats');
                                setSbOpen(false);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
                            >
                              <span className="shrink-0">
                                <AgentAvatar name={a.name} grad={a.grad} size={36} status={a.status} />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate text-[13.5px] font-semibold">{a.name}</span>
                                  <AIBadge active={active} />
                                </span>
                                <span
                                  title={roleLine}
                                  className={`block truncate text-[11.5px] ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}
                                >
                                  {roleLine}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label={pick(`查看 ${a.name} 的简历`, `View ${a.name}'s profile`)}
                              title={pick('员工简历', 'Employee Profile')}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectThread(dm.id);
                                openSettingsDrawer(false);
                                setSbOpen(false);
                              }}
                              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                                active
                                  ? 'text-white/85 hover:bg-white/15 hover:text-white'
                                  : 'text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                              }`}
                            >
                              <Info size={14} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )
          ) : (
            <div className="pt-1">
              {renderSidebarAttentionFilter()}
              {sidebarFilter === 'needs_me' &&
              sortedGeekGroups.length === 0 &&
              sortedGeekAgents.length === 0 ? (
                renderNeedsMeEmpty()
              ) : (
                <>
                  {(sidebarFilter === 'all' || sortedGeekGroups.length > 0) && (
                    <>
                      <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
                      {sortedGeekGroups.length === 0 ? (
                        <div className="px-3 py-1 text-xs text-[var(--ink-3)]">{t('wb.noGroups')}</div>
                      ) : (
                        sortedGeekGroups.map((g) => {
                          const active = g.id === activeThreadId;
                          const info = attentionSummary.byThreadId[g.id];
                          return (
                            <div key={g.id} className="group/row relative">
                              <button
                                type="button"
                                data-thread-id={g.id}
                                onClick={() => {
                                  selectThread(g.id);
                                  setSbOpen(false);
                                }}
                                className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition ${
                                  active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                                }`}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="sidebar-active"
                                    transition={APPLE_SPRING}
                                    className="absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
                                  />
                                )}
                                <span className="relative z-10">
                                  <GroupAvatar
                                    members={g.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                                    fallbackName={g.name}
                                    size={42}
                                  />
                                </span>
                                <span className="relative z-10 min-w-0 flex-1">
                                  <span className="flex items-baseline justify-between gap-2">
                                    <span className="truncate text-[14.5px] font-semibold">{g.name}</span>
                                    <span className={`shrink-0 text-xs ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                                      {g.members.length} 人
                                    </span>
                                  </span>
                                  <span className="mt-0.5 flex items-center justify-between gap-2">
                                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                      {renderAttentionPrefix(info, active)}
                                      <span className={`min-w-0 flex-1 truncate text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                                        {g.typing.length > 0 ? `${agentById(g.typing[0])?.name || 'Agent'} 正在输入…` : lastText(g)}
                                      </span>
                                    </span>
                                    {renderUnreadBadge(info, active)}
                                  </span>
                                </span>
                              </button>
                              {renderQuickMarkReadBtn(g.id, info, active)}
                            </div>
                          );
                        })
                      )}
                    </>
                  )}

                  {(sidebarFilter === 'all' || sortedGeekAgents.length > 0) && (
                    <>
                      <div className="px-3 pt-4 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.agents')}</div>
                      {sortedGeekAgents.length === 0 ? (
                        <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
                          {search.trim() ? '—' : t('wb.noAgents')}
                        </div>
                      ) : (
                        sortedGeekAgents.map(({ a, dm, info }) => {
                          if (!dm) return null;
                          const active = dm.id === activeThreadId;
                          const roleLine = a.profile?.summary || a.role;
                          const previewLine = dmPreviewText(dm);
                          const hasAttention = Boolean(info && info.kind !== 'none');
                          const showStatusOrPreview =
                            hasAttention ||
                            (a.status === 'working' && dm.typing.length > 0) ||
                            Boolean(previewLine);
                          return (
                            <div key={a.id} className="group/row relative">
                              <button
                                type="button"
                                data-thread-id={dm.id}
                                onClick={() => {
                                  selectThread(dm.id);
                                  setSbOpen(false);
                                }}
                                className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition ${
                                  active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                                }`}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="sidebar-active"
                                    transition={APPLE_SPRING}
                                    className="absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
                                  />
                                )}
                                <span className="relative z-10 shrink-0">
                                  <AgentAvatar name={a.name} grad={a.grad} size={42} status={a.status} />
                                </span>
                                <span className="relative z-10 min-w-0 flex-1">
                                  <span className="flex items-baseline justify-between gap-2">
                                    <span className="truncate text-[14px] font-semibold">{a.name}</span>
                                    {!isSimple && (
                                      <span className={`max-w-[84px] shrink-0 truncate text-[11px] ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                                        {getEngineDisplayName(activeHost, a.engine)}
                                      </span>
                                    )}
                                  </span>
                                  <span
                                    title={roleLine}
                                    className={`block truncate text-[11.5px] ${active ? 'text-white/90' : 'text-[var(--ink-2)]'}`}
                                  >
                                    {roleLine}
                                  </span>
                                  {showStatusOrPreview && (
                                    <span className="mt-0.5 flex items-center justify-between gap-2">
                                      <span
                                        className={`flex min-w-0 flex-1 items-center gap-1.5 text-[11px] ${
                                          active ? 'text-white/80' : 'text-[var(--ink-3)]'
                                        }`}
                                      >
                                        {renderAttentionPrefix(info, active)}
                                        {info?.tier === 1 ? (
                                          <span className="min-w-0 flex-1 truncate">{previewLine || roleLine}</span>
                                        ) : a.status === 'working' && dm.typing.length > 0 ? (
                                          <>
                                            <span
                                              className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${
                                                active ? 'bg-white' : 'bg-[var(--accent)]'
                                              }`}
                                            />
                                            <span className="min-w-0 flex-1 truncate">{pick('正在工作…', 'Working…')}</span>
                                          </>
                                        ) : (
                                          <span className="min-w-0 flex-1 truncate">{previewLine}</span>
                                        )}
                                      </span>
                                      {renderUnreadBadge(info, active)}
                                    </span>
                                  )}
                                </span>
                              </button>
                              {renderQuickMarkReadBtn(dm.id, info, active)}
                            </div>
                          );
                        })
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Sidebar Bottom Utility Dock (Edition card + Capabilities Row + Account Row) */}
        <div className="shrink-0 border-t border-[var(--sep)] bg-[var(--sidebar)]">
          {/* Optional edition sidebar footer extension (empty in OSS) */}
          <SidebarFooterSlot identity={user} />

          {/* Row 1 · Capabilities */}
          <div className="flex items-center gap-1.5 px-3 pt-2.5">
            <button
              type="button"
              onClick={() => user && setSkillsModal(true)}
              className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-[var(--fill-2)] px-2.5 text-[13px] font-medium whitespace-nowrap transition hover:bg-[var(--fill)]"
            >
              <Layers size={15} className="shrink-0 text-[var(--accent)]" />
              <span className="min-w-0 truncate">{isSimple ? pick('专业技能', 'Skills') : t('wb.skills')}</span>
              <span className="ml-auto shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]">
                {enabledSkillsCount}
              </span>
            </button>
            {activeHost && !isSimple && (
              <>
                <button
                  type="button"
                  onClick={() => setMemorySyncOpen(true)}
                  title={pick('跨电脑工作记忆加密同步 (E2EE)', 'Cross-Host E2EE Memory Sync')}
                  aria-label={pick('跨电脑记忆同步', 'Cross-Host Memory Sync')}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 transition hover:bg-sky-500/20 dark:text-sky-400"
                >
                  <Cloud size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setSchedulesOpen(true)}
                  title={pick('定时任务 (Cron)', 'Scheduled Tasks (Cron)')}
                  aria-label={pick('定时任务', 'Scheduled Tasks')}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/12 text-indigo-600 transition hover:bg-indigo-500/20 dark:text-indigo-400"
                >
                  <CalendarClock size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setChannelsOpen(true)}
                  title={pick('微信 ClawBot & 飞书长连接通道', 'WeChat ClawBot & Feishu Channels')}
                  aria-label={pick('微信与飞书通道', 'Mobile IM Channels')}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 transition hover:bg-emerald-500/20 dark:text-emerald-400"
                >
                  <Smartphone size={16} />
                </button>
              </>
            )}
          </div>

          {/* Row 2 · View Mode Switcher (fixed position across Simple & Geek) */}
          <div className="px-3 pt-2">
            <UIModeSwitcher fullWidth value={uiMode} onChange={handleChangeUIMode} />
          </div>

          {/* Row 3 · Account Bar */}
          <div className="px-3 pt-1.5 pb-2.5">
            <button
              type="button"
              onClick={() => user && setAccountModal(true)}
              aria-label="账号与设置"
              className="flex h-9 w-full min-w-0 items-center gap-2.5 rounded-xl px-2 text-left transition hover:bg-[var(--fill-2)]"
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-xs font-semibold text-white">
                {userInitial}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]">
                {user?.displayName || user?.email || pick('账号与设置', 'Account & Settings')}
              </span>
              <Settings size={14} className="shrink-0 text-[var(--ink-3)]" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <main className="relative z-10 flex min-h-0 min-w-0 flex-col">
        <header className="safe-pt relative z-30 flex min-h-16 shrink-0 items-center gap-2 border-b border-[var(--sep)] bg-[var(--surface)] px-3 backdrop-blur-2xl sm:gap-3 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSbOpen(true)}
              className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] md:hidden"
              aria-label={pick('打开列表', 'Open sidebar')}
            >
              <Menu size={16} />
              {user && activeHost && attentionSummary.aggregateBadgeCount > 0 && (
                <span
                  data-testid="mobile-sidebar-badge"
                  data-badge-level={hostBadgeLevel}
                  className={`absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-bold tabular-nums ring-2 ring-[var(--surface-solid)] ${aggregateBadgeToneClass}`}
                >
                  {formatBadgeCount(attentionSummary.aggregateBadgeCount)}
                </span>
              )}
            </button>

            {!user || !activeHost ? (
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <img src="/logo.svg" alt="" width={34} height={34} className="shrink-0 rounded-[10px] shadow-xs" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold">
                    {user ? '开始使用 MuseDesk' : 'MuseDesk'}
                  </div>
                  <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                    {user ? '3 步接入你的第一台电脑' : '远程 AI 协同工作台'}
                  </div>
                </div>
              </div>
            ) : !activeThread ? (
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="shrink-0">
                  <HostIcon kind={activeHost.kind} size={34} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold">{activeHost.name}</div>
                  <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                    {isSimple
                      ? activeHost.status === 'online'
                        ? pick('在线 · 工作台已就绪', 'Online · Workbench ready')
                        : pick('电脑离线', 'Computer offline')
                      : `${activeHost.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')} · ${pick(
                          `已识别 ${getHostEngineList(activeHost).filter((e) => isEngineReady(activeHost, e.engine)).length} 个就绪引擎`,
                          `${getHostEngineList(activeHost).filter((e) => isEngineReady(activeHost, e.engine)).length} engines ready`,
                        )}`}
                  </div>
                </div>
              </div>
            ) : activeThread.type === 'group' ? (
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="shrink-0">
                  <GroupAvatar
                    members={activeThread.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                    fallbackName={activeThread.name}
                    size={34}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold">{activeThread.name}</div>
                  <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                    {isSimple
                      ? pick(`${activeThread.members.length} 位成员`, `${activeThread.members.length} members`)
                      : pick(
                          `${activeThread.members.length} 位成员 · 共用工作目录`,
                          `${activeThread.members.length} members · Shared workspace`,
                        )}
                  </div>
                </div>
              </div>
            ) : (
              (() => {
                const a = agentById(activeThread.agentId);
                const summary = a?.profile?.summary?.trim();
                const desktopSub = summary || (a ? (isSimple ? a.role : `${a.role} · ${getEngineDisplayName(activeHost, a.engine)}`) : '');
                const mobileSub = summary || a?.role || '';
                return (
                  <button
                    type="button"
                    onClick={() => openSettingsDrawer(false)}
                    title={summary || (a ? `${a.name} · ${a.role}` : '')}
                    className="group -ml-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition hover:bg-[var(--fill-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <span className="shrink-0">
                      <AgentAvatar name={a?.name || 'A'} grad={a?.grad || 0} size={34} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[14.5px] font-semibold sm:text-[15px]">
                          {a?.name || (isSimple ? pick('成员', 'Member') : 'Agent')}
                        </span>
                        {isSimple && a && <AIBadge />}
                        {a?.isPlatformAdmin && (
                          <span
                            data-testid="header-platform-admin-badge"
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eef2ff] px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-[#3730a3] ring-1 ring-indigo-500/20 dark:bg-indigo-500/20 dark:text-[#c7d2fe] dark:ring-indigo-400/25 sm:px-2 sm:text-[11px]"
                          >
                            <ShieldCheck size={11} className="hidden shrink-0 sm:inline-block" aria-hidden="true" />
                            <span className="sm:hidden">
                              {isSimple ? pick('总管', 'Mgr') : 'Admin'}
                            </span>
                            <span className="hidden sm:inline">
                              {isSimple
                                ? pick('平台总管', 'Manager')
                                : pick('平台秘书 · Admin', 'Secretary · Admin')}
                            </span>
                          </span>
                        )}
                        {a?.role && (
                          <span className="hidden shrink-0 rounded-full bg-[var(--fill-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] sm:inline-flex">
                            {a.role}
                          </span>
                        )}
                        <ChevronRight
                          size={13}
                          className="hidden shrink-0 text-[var(--ink-3)] transition group-hover:translate-x-0.5 group-hover:text-[var(--ink-2)] sm:inline-flex"
                        />
                      </div>
                      {mobileSub && (
                        <div className="block truncate text-[11.5px] text-[var(--ink-2)] sm:hidden">
                          {mobileSub}
                        </div>
                      )}
                      {desktopSub && (
                        <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
                          {desktopSub}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })()
            )}
          </div>

          {isSimple ? (
            <SimpleStatusPill
              authenticated={Boolean(user)}
              host={activeHost}
              agents={agents}
              threads={threads}
              flashText={flashText}
              wsStatus={wsStatus}
              tier1Items={attentionSummary.tier1Items}
              onJumpToAttention={jumpToAttentionTarget}
              onOpenWizard={() => setWizardModal(true)}
              onSelectThread={(tid) => selectThread(tid)}
              onOfflineClick={() =>
                flash(
                  pick(
                    '电脑当前离线，可切至极客模式查看连接指引',
                    'Computer offline — switch to Geek mode for setup guide',
                  ),
                )
              }
              onSwitchToGeek={() => handleChangeUIMode('geek')}
            />
          ) : (
            <div className="flex shrink-0 items-center gap-1.5">
              {user && activeHost && attentionSummary.tier1Total > 0 && (() => {
                const top = attentionSummary.tier1Items[0];
                const isRed = Boolean(top?.urgentRed);
                return (
                  <button
                    type="button"
                    data-testid="geek-attention-pill"
                    data-attention-kind={top?.kind}
                    onClick={() => top && jumpToAttentionTarget(top)}
                    title={pick(`${attentionSummary.tier1Total} 项待处理`, `${attentionSummary.tier1Total} needs you`)}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap transition hover:brightness-95 sm:px-2.5 ${
                      isRed
                        ? 'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/35 dark:bg-[#3a1618] dark:text-[#fca5a5]'
                        : 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full motion-safe:animate-pulse ${
                        isRed ? 'bg-[#d92d20] dark:bg-[#fca5a5]' : 'bg-amber-600 dark:bg-[#fcd34d]'
                      }`}
                    />
                    <span className="tabular-nums sm:hidden">{attentionSummary.tier1Total}</span>
                    <span className="hidden sm:inline">
                      {pick(`${attentionSummary.tier1Total} 项待处理`, `${attentionSummary.tier1Total} needs you`)}
                    </span>
                  </button>
                );
              })()}
              <DynamicIsland
                authenticated={Boolean(user)}
                host={activeHost}
                agents={agents}
                flashText={flashText}
                wsStatus={wsStatus}
                probingEngines={probingEngines}
                onOpenWizard={() => setWizardModal(true)}
                onOpenHostDetail={() => setHostModal(true)}
                onOpenEngines={() => setEnginesModal(true)}
                onRefreshQuota={refreshQuotas}
              />
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1.5">
            {user && activeHost && (
              <NotificationBell
                notifyLevel={notifyLevel}
                onChangeLevel={setNotifyLevel}
                unreadTotal={attentionSummary.unreadTotal}
                tier1Total={attentionSummary.tier1Total}
                replyNeededCount={attentionSummary.replyNeededCount}
                onMarkAllRead={markAllThreadsRead}
              />
            )}
            {showGenesisFloatingPill && activeGenesis && activeHost && (
              <GenesisFloatingPill
                session={activeGenesis}
                placement="header"
                onOpen={() => {
                  setGenesisMinimized(activeHost.id, false);
                  setTalentStudioOpen(true);
                }}
              />
            )}

            <div className={activeHost ? 'hidden shrink-0 lg:block' : 'shrink-0'}>
              <LanguageSwitcher iconOnly />
            </div>

            {(!user || !activeHost) && (
              <Link
                to="/demo"
                className="inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap hover:bg-[var(--fill-strong)]"
              >
                {pick('体验演示', 'Live Demo')}
              </Link>
            )}

            {activeHost && (
              <WorkspaceIsolationBar
                activeWorkspace={topbarWorkspace}
                workspaces={workspaces}
                engines={Object.entries(activeHost.engines).map(([id, e]) => ({
                  id,
                  label: e.displayName || id,
                }))}
                onUpdateWorkspace={updateWorkspaceConfig}
                onCreateWorkspace={createWorkspace}
                onCopyWorkspaceStyle={copyWorkspaceStyle}
              />
            )}

            {!isSimple && activeHost && activeThread && (
              <div className="hidden shrink-0 sm:block">
                <ContextHealthPill
                  health={activeMemory?.health}
                  onClick={() => {
                    fetchThreadMemory(activeThread.id);
                    setShowMemory(true);
                  }}
                  onQuickHandoff={() => triggerContextHandoff(activeThread.id)}
                  handoffLoading={Boolean(activeHandoffLoading)}
                />
              </div>
            )}

            {activeHost && (
              <button
                type="button"
                data-testid="topbar-workspace-files-btn"
                onClick={() => {
                  setMediaOpen(true);
                  listLocalDir('', activeThread?.workspace || '', false);
                }}
                title={pick(
                  '工作区文件：浏览、上传并引用电脑上的文件（云端不落盘）',
                  'Workspace Files: browse, upload, and cite local files (zero cloud storage)',
                )}
                aria-label={pick('工作区文件', 'Workspace Files')}
                className="hidden h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-0 text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex xl:w-auto xl:px-2.5"
              >
                <FolderOpen size={14} className="shrink-0 text-sky-500" />
                <span className="hidden xl:inline">{pick('文件', 'Files')}</span>
              </button>
            )}

            {activeHost && (
              <button
                type="button"
                onClick={() => setDocsOpen(true)}
                title={t('wb.docs')}
                aria-label={t('wb.docs')}
                className={`hidden h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex ${
                  visibleDocsCount > 0 ? 'px-2 xl:px-2.5' : 'w-8 px-0 xl:w-auto xl:px-2.5'
                }`}
              >
                <BookOpen size={14} className="shrink-0 text-[var(--accent)]" />
                <span className="hidden xl:inline">{t('wb.docs')}</span>
                {visibleDocsCount > 0 && (
                  <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] px-1 text-[10.5px] font-semibold text-[var(--accent)]">
                    {visibleDocsCount}
                  </span>
                )}
              </button>
            )}

            {showGitDiffEntry && activeThread && (
              <button
                type="button"
                data-testid="topbar-diff-btn"
                onClick={() => {
                  requestDiff(activeThread.id);
                  setDiffOpen(true);
                }}
                title={pick('查看代码改动', 'View code changes')}
                aria-label={pick('改动', 'Changes')}
                className={`hidden h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex ${
                  activeThread.changes > 0 ? 'px-2 xl:px-2.5' : 'w-8 px-0 xl:w-auto xl:px-2.5'
                }`}
              >
                <FileDiff size={14} className="shrink-0 text-[#34c759]" />
                <span className="hidden xl:inline">{pick('改动', 'Diff')}</span>
                {activeThread.changes > 0 && (
                  <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold text-white">
                    {activeThread.changes}
                  </span>
                )}
              </button>
            )}

            {activeHost && (
              <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                {/* Desktop (>= lg): direct settings/host detail */}
                <button
                  type="button"
                  onClick={() =>
                    activeThread ? openSettingsDrawer(false) : isSimple ? setAccountModal(true) : setHostModal(true)
                  }
                  aria-label="详情和设置"
                  title="详情和设置"
                  className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex"
                >
                  <MoreHorizontal size={16} />
                </button>

                {/* Mobile & Tablet (< lg): overflow actions sheet */}
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen((v) => !v)}
                  aria-label="更多操作"
                  aria-expanded={mobileMoreOpen}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:hidden"
                >
                  <MoreHorizontal size={16} />
                </button>

                <AnimatePresence>
                  {mobileMoreOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.96 }}
                      transition={APPLE_SPRING}
                      className="absolute top-[calc(100%+6px)] right-0 z-50 w-52 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl lg:hidden"
                    >
                      <button
                        type="button"
                        data-testid="mobile-more-files-btn"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          setMediaOpen(true);
                          listLocalDir('', activeThread?.workspace || '', false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)]"
                      >
                        <FolderOpen size={14} className="shrink-0 text-sky-500" />
                        <span>{pick('工作区文件', 'Workspace Files')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          setDocsOpen(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)]"
                      >
                        <BookOpen size={14} className="shrink-0 text-[var(--accent)]" />
                        <span className="flex-1">{t('wb.docs')}</span>
                        {visibleDocsCount > 0 && (
                          <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
                            {visibleDocsCount}
                          </span>
                        )}
                      </button>

                      {!isSimple && activeThread && (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMoreOpen(false);
                            fetchThreadMemory(activeThread.id);
                            setShowMemory(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)] sm:hidden"
                        >
                          <Activity size={14} className="shrink-0 text-[var(--accent)]" />
                          <span className="flex-1">{pick('上下文与记忆', 'Context & Memory')}</span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${memBadgeClass}`}>
                            {activeMemory?.health?.estimated ? '~' : ''}
                            {memPct}%
                          </span>
                        </button>
                      )}

                      {showGitDiffEntry && activeThread && (
                        <button
                          type="button"
                          data-testid="mobile-more-diff-btn"
                          onClick={() => {
                            setMobileMoreOpen(false);
                            requestDiff(activeThread.id);
                            setDiffOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)]"
                        >
                          <FileDiff size={14} className="shrink-0 text-[#34c759]" />
                          <span className="flex-1">{pick('代码改动', 'Changes')}</span>
                          {activeThread.changes > 0 && (
                            <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10.5px] font-semibold text-white">
                              {activeThread.changes}
                            </span>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          if (activeThread) openSettingsDrawer(false);
                          else if (isSimple) setAccountModal(true);
                          else setHostModal(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)]"
                      >
                        <Settings size={14} className="shrink-0 text-[var(--ink-2)]" />
                        <span>{pick('详情和设置', 'Details & Settings')}</span>
                      </button>

                      <div className="my-1 h-px bg-[var(--sep)]" />

                      <div className="px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                        <span className="inline-flex items-center gap-1">
                          <Eye size={11} /> {pick('工作台视角', 'View Mode')}
                        </span>
                      </div>
                      <div className="px-1 pb-1">
                        <UIModeSwitcher
                          size="sm"
                          compactLabels
                          fullWidth
                          value={uiMode}
                          onChange={(m) => {
                            handleChangeUIMode(m);
                            setMobileMoreOpen(false);
                          }}
                        />
                      </div>

                      <div className="my-1 h-px bg-[var(--sep)]" />

                      <div className="px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                        <span className="inline-flex items-center gap-1">
                          <Globe size={11} /> {pick('语言', 'Language')}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1 px-1 pb-1">
                        {LOCALES.map((item) => {
                          const active = item.code === locale;
                          return (
                            <button
                              key={item.code}
                              type="button"
                              onClick={() => {
                                setLocale(item.code);
                                setMobileMoreOpen(false);
                              }}
                              className={`rounded-lg px-2 py-1 text-center text-[11px] font-medium transition ${
                                active
                                  ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                                  : 'text-[var(--ink)] hover:bg-[var(--fill-2)]'
                              }`}
                            >
                              {item.short}
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </header>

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
                isSimple ? (
                  <div className="mx-auto flex max-w-[520px] flex-col items-center pt-14 text-center">
                    <HostIcon kind={activeHost.kind} size={64} />
                    <h2 className="mt-4 text-[22px] font-bold">
                      {pick(`${activeHost.name} 当前离线`, `${activeHost.name} is offline`)}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
                      {pick(
                        '你的电脑当前未连接，请先在电脑端启动 MuseDesk 连接，上线后这里会自动恢复。',
                        'Your computer is currently offline. Start MuseDesk on that machine to reconnect automatically.',
                      )}
                    </p>
                    <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          void syncServer();
                          flash(pick('正在检测连接状态…', 'Checking connection…'));
                        }}
                        className="h-10.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white"
                      >
                        {pick('重新检测状态', 'Re-check Status')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangeUIMode('geek')}
                        className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold"
                      >
                        {pick('切换到极客模式查看配置指引', 'Switch to Geek mode for setup guide')}
                      </button>
                    </div>
                  </div>
                ) : (
                <div className="mx-auto flex max-w-[540px] flex-col items-center pt-12 text-center">
                  <HostIcon kind={activeHost.kind} size={64} />
                  <h2 className="mt-4 text-[22px] font-bold">{activeHost.name} 当前离线</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
                    请在你的电脑终端启动 musedesk-node 守护进程，启动后页面会自动重连并同步 Agent 和真实额度。
                  </p>
                  <div className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-[#14161f] p-3.5 text-left font-mono text-xs text-zinc-100 shadow-md">
                    <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                      <span className="text-zinc-500">$ </span>
                      {startCmd}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(startCmd).catch(() => {});
                        setCopiedStart(true);
                        window.setTimeout(() => setCopiedStart(false), 1600);
                      }}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-sans text-xs font-semibold ${
                        copiedStart ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white'
                      }`}
                    >
                      {copiedStart ? <Check size={12} /> : <Copy size={12} />}
                      {copiedStart ? '已复制' : '复制'}
                    </button>
                  </div>
                  <div className="mt-5 flex flex-wrap justify-center gap-2">
                    {(() => {
                      const all = getHostEngineList(activeHost);
                      const visible = all.slice(0, 6);
                      const extra = all.length - visible.length;
                      return (
                        <>
                          {visible.map((info) => {
                            const ok = isEngineReady(activeHost, info.engine);
                            const label = getEngineDisplayName(activeHost, info.engine, isBuiltinEngine(info.engine));
                            return (
                              <span
                                key={info.engine}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold"
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                                {label} · {ok ? (isBuiltinEngine(info.engine) ? pick('已登录', 'Signed in') : pick('就绪', 'Ready')) : pick('未就绪', 'Unavailable')}
                              </span>
                            );
                          })}
                          {extra > 0 && (
                            <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-2)]">
                              +{extra}
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <div className="mt-6 flex gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        void syncServer();
                        flash('正在检测主机状态…');
                      }}
                      className="h-10.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white"
                    >
                      重新检测状态
                    </button>
                    <button
                      type="button"
                      onClick={() => setHostModal(true)}
                      className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold"
                    >
                      主机详情
                    </button>
                  </div>
                </div>
                )
              ) : isSimple ? (
                <TalentStudio
                  variant="embedded"
                  open
                  host={activeHost}
                  agents={hostAgents}
                  skills={skills}
                  wsStatus={wsStatus}
                  uiMode={uiMode}
                  defaultWorkspacePath={activeWorkspace?.rootPath || ''}
                  genesisSession={activeGenesis}
                  onClose={() => {}}
                  onSwitchToGeek={() => handleChangeUIMode('geek')}
                  onOpenManualCreate={() => setAgentModal(true)}
                  onOpenEngines={() => setEnginesModal(true)}
                  onOpenWizard={() => setWizardModal(true)}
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
                  onMinimizeGenesis={() => activeHost && setGenesisMinimized(activeHost.id, true)}
                  onResumeGenesisView={() => activeHost && setGenesisMinimized(activeHost.id, false)}
                />
              ) : (
                <div className="mx-auto flex max-w-[540px] flex-col items-center pt-14 text-center">
                  <span className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    <UserPlus size={30} />
                  </span>
                  <h2 className="mt-4 text-[22px] font-bold">{activeHost.name} 已在线，准备就绪</h2>
                  <p className="mt-1.5 text-sm text-[var(--ink-2)]">
                    这台主机还没有 Agent。创建你的第一个 Agent，它会直接使用本机已登录的 AI 引擎和代码目录为你干活。
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {(() => {
                      const all = getHostEngineList(activeHost);
                      const visible = all.slice(0, 6);
                      const extra = all.length - visible.length;
                      return (
                        <>
                          {visible.map((info) => {
                            const ok = isEngineReady(activeHost, info.engine);
                            const label = getEngineDisplayName(activeHost, info.engine, isBuiltinEngine(info.engine));
                            return (
                              <span
                                key={info.engine}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold"
                              >
                                {probingEngines ? (
                                  <Loader2 size={11} className="animate-spin text-[var(--accent)]" />
                                ) : (
                                  <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                                )}
                                {label} ·{' '}
                                {probingEngines
                                  ? pick('检测中…', 'Probing…')
                                  : ok
                                    ? isBuiltinEngine(info.engine)
                                      ? pick('已登录', 'Signed in')
                                      : pick('就绪', 'Ready')
                                    : isBuiltinEngine(info.engine)
                                      ? pick('未登录', 'Signed out')
                                      : info.enabled === false
                                        ? pick('已停用', 'Disabled')
                                        : pick('未就绪', 'Unavailable')}
                              </span>
                            );
                          })}
                          {extra > 0 && (
                            <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-2)]">
                              +{extra}
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  {archiveStats.sessionCount > 0 && (
                    <div className="mt-5 w-full rounded-2xl bg-[var(--surface-solid)] p-4 text-left shadow-sm ring-1 ring-black/6 dark:ring-white/10">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-bold">
                          <History size={16} className="text-[var(--accent)]" />
                          已为你汇总本机历史记录
                        </div>
                        <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
                          {archiveStats.sessionCount} 条会话 · {archiveStats.docCount} 份文档
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-2)]">
                        已按项目只读索引 {archiveStats.workspaceCount} 个工作区（Claude {archiveStats.byEngine?.claude || 0} / Codex{' '}
                        {archiveStats.byEngine?.codex || 0} / Antigravity {archiveStats.byEngine?.antigravity || 0}）。点开即可预览并一键原引擎续聊或跨引擎接手。
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setArchiveModal(true)}
                          className="h-9 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-[0_6px_14px_-6px_var(--accent)]"
                        >
                          浏览并接管历史会话
                        </button>
                        <button
                          type="button"
                          onClick={() => setDocsOpen(true)}
                          className="h-9 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold"
                        >
                          查看共享文档 ({archiveStats.docCount})
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                    <button
                      type="button"
                      disabled={wsStatus !== 'connected' || probingEngines}
                      onClick={() => setAgentModal(true)}
                      className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {(wsStatus !== 'connected' || probingEngines) && <Loader2 size={15} className="animate-spin" />}
                      {wsStatus !== 'connected' ? '连接主机中…' : probingEngines ? '检测终端中…' : '创建新 Agent'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSkillsModal(true)}
                      className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold"
                    >
                      {pick('配置全局技能', 'Global Skills')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnginesModal(true)}
                      className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-sm font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                    >
                      <Plug size={14} className="text-[var(--accent)]" />
                      <span>{pick('管理模型与引擎', 'Manage Models & Engines')}</span>
                    </button>
                  </div>
                </div>
              )
            ) : isEmptyDmConversation(activeThread) && activeDmAgent ? (
              <>
                {activeThread.messages
                  .filter((m) => m.from === 'system')
                  .map((m) =>
                    isHandoffDividerMessage(m.text) ? (
                      <HandoffDividerCard
                        key={m.id}
                        text={m.text}
                        uiMode={uiMode}
                        onOpenMemory={() => {
                          fetchThreadMemory(activeThread.id);
                          setShowMemory(true);
                        }}
                      />
                    ) : (
                      <div key={m.id} className="self-center rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs text-[var(--ink-2)]">
                        {m.text}
                      </div>
                    ),
                  )}
                <AgentProfileCard
                  agent={activeDmAgent}
                  variant="welcome"
                  uiMode={uiMode}
                  engineInfo={getEngineInfo(activeHost, activeDmAgent.engine)}
                  skills={skills}
                  canDirectSend={canDirectSendExample}
                  disabledReason={exampleDisabledReason}
                  onRunPrompt={handleExamplePrompt}
                  onEditProfile={() => openSettingsDrawer(true)}
                  onShareProfile={() => setShareTargetAgent(activeDmAgent)}
                />
                {(() => {
                  const firstNonSystem = activeThread.messages.find((m) => m.from !== 'system');
                  if (!firstNonSystem || isLegacyDefaultWelcomeText(firstNonSystem.text)) return null;
                  return (
                    <div
                      data-testid="employee-onboarding-greeting"
                      className="flex items-start gap-2.5 self-start pt-1"
                    >
                      <span className="mt-0.5 shrink-0">
                        <AgentAvatar name={activeDmAgent.name} grad={activeDmAgent.grad} size={32} />
                      </span>
                      <div className="max-w-[min(560px,84%)] rounded-[20px] rounded-tl-[6px] border border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3 text-[14px] leading-relaxed text-[var(--ink)] shadow-xs">
                        {firstNonSystem.text}
                      </div>
                    </div>
                  );
                })()}
              </>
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
              <>
                {(() => {
                  const activeWf = activeThread.type === 'group' ? activeThread.workflow : undefined;
                  const visibleMessages = activeThread.messages
                    .map((m, origIdx) => ({ m, origIdx }))
                    .filter(({ m }) => !isHiddenCompletedApproval(m));

                  const deliverableById = new Map<string, { deliverable: NonNullable<typeof activeWf>['steps'][number]['deliverables'][number]; step: NonNullable<typeof activeWf>['steps'][number]; stepIndex: number }>();
                  if (activeWf) {
                    activeWf.steps.forEach((st, sIdx) => {
                      st.deliverables.forEach((d) => {
                        deliverableById.set(d.id, { deliverable: d, step: st, stepIndex: sIdx });
                      });
                    });
                  }

                  const renderedDeliverableIds = new Set<string>();
                  let renderedApproval = false;
                  const nodes: ReactNode[] = [];
                  let vIdx = 0;

                  while (vIdx < visibleMessages.length) {
                    const { m, origIdx } = visibleMessages[vIdx];
                    const dividerMatchesMsg = (msg: ChatMessage) =>
                      Boolean(
                        sessionDividerAnchor &&
                          sessionDividerAnchor.threadId === activeThread.id &&
                          sessionDividerAnchor.firstUnreadMsgId === msg.id,
                      );
                    const pushNewMessagesDivider = (keySuffix: string) => {
                      nodes.push(
                        <div
                          key={`new_div_${keySuffix}`}
                          data-testid="new-messages-divider"
                          className="my-3 flex items-center gap-3"
                        >
                          <div className="h-px flex-1 bg-[var(--accent)]/25" />
                          <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                            {pick('以下为新消息', 'New messages')}
                          </span>
                          <div className="h-px flex-1 bg-[var(--accent)]/25" />
                        </div>,
                      );
                    };

                    // Simple-mode automatic folding of consecutive workflow revision/process messages
                    if (
                      activeWf &&
                      isSimple &&
                      m.workflowMeta &&
                      (m.workflowMeta.kind === 'process' || m.workflowMeta.kind === 'review_reject')
                    ) {
                      const batch: ChatMessage[] = [];
                      while (
                        vIdx < visibleMessages.length &&
                        visibleMessages[vIdx].m.workflowMeta &&
                        (visibleMessages[vIdx].m.workflowMeta!.kind === 'process' ||
                          visibleMessages[vIdx].m.workflowMeta!.kind === 'review_reject')
                      ) {
                        batch.push(visibleMessages[vIdx].m);
                        vIdx++;
                      }
                      if (batch.some(dividerMatchesMsg)) {
                        pushNewMessagesDivider(batch[0].id);
                      }
                      nodes.push(
                        <WorkflowProcessFold
                          key={`wfold_${batch[0].id}`}
                          messages={batch}
                          agents={agents}
                        />,
                      );
                      continue;
                    }

                    if (dividerMatchesMsg(m)) {
                      pushNewMessagesDivider(m.id);
                    }

                    // Stage deliverable card rendering
                    if (
                      activeWf &&
                      m.workflowMeta?.kind === 'deliverable' &&
                      m.workflowMeta.deliverableId &&
                      deliverableById.has(m.workflowMeta.deliverableId)
                    ) {
                      const entry = deliverableById.get(m.workflowMeta.deliverableId)!;
                      renderedDeliverableIds.add(entry.deliverable.id);
                      const isAwaitingHere =
                        activeWf.status === 'waiting_approval' &&
                        activeWf.currentStepIndex === entry.stepIndex &&
                        entry.step.deliverables[entry.step.deliverables.length - 1]?.id === entry.deliverable.id;
                      if (isAwaitingHere) renderedApproval = true;
                      nodes.push(
                        <div key={`wdeliv_${m.id}`} className="w-full">
                          <WorkflowDeliverableCard
                            deliverable={entry.deliverable}
                            step={entry.step}
                            stepIndex={entry.stepIndex}
                            totalSteps={activeWf.steps.length}
                            agent={agentById(entry.deliverable.agentId)}
                            isSimple={isSimple}
                            highlighted={highlightedStepId === entry.deliverable.stepId}
                            onPreviewFile={(fp) => openLocalFile(fp)}
                            onDownloadFile={(fp, fn) => downloadLocalFile(fp, fn)}
                          />
                          {isAwaitingHere && (
                            <WorkflowApprovalCard
                              workflow={activeWf}
                              agents={agents}
                              onApprove={() => {
                                setWorkflowPromptMode((prev) => {
                                  if (!prev[activeThread.id]) return prev;
                                  const next = { ...prev };
                                  delete next[activeThread.id];
                                  return next;
                                });
                                handleWorkflowAction(activeThread.id, 'approve');
                              }}
                              onRequestRevise={() => {
                                setWorkflowPromptMode((prev) => ({ ...prev, [activeThread.id]: 'revise' }));
                                requestAnimationFrame(() => textareaRef.current?.focus());
                              }}
                            />
                          )}
                        </div>,
                      );
                      vIdx++;
                      continue;
                    }

                    const curIdx = vIdx;
                    vIdx++;
                    nodes.push((() => {
                  const vIdx = curIdx;
                  if (m.from === 'system') {
                    if (isHandoffDividerMessage(m.text)) {
                      return (
                        <HandoffDividerCard
                          key={m.id}
                          text={m.text}
                          uiMode={uiMode}
                          onOpenMemory={() => {
                            fetchThreadMemory(activeThread.id);
                            setShowMemory(true);
                          }}
                        />
                      );
                    }
                    const isToolsDegradedNotice =
                      /不支持工具调用|does not support tool calling/i.test(m.text || '');
                    if (isToolsDegradedNotice) {
                      return (
                        <div
                          key={m.id}
                          data-testid="tools-degraded-notice"
                          className="mx-auto flex max-w-[min(520px,92%)] items-start gap-2 rounded-2xl border border-amber-500/20 bg-amber-500/[0.08] px-3.5 py-2 text-left text-xs leading-relaxed text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/12 dark:text-amber-200"
                        >
                          <Info size={14} className="mt-0.5 shrink-0" />
                          <span>{m.text}</span>
                        </div>
                      );
                    }
                    const isRelayPaused = isRelayPausedMessage(m);
                    const isLastRelayPause = isRelayPaused && !activeThread.messages.slice(activeThread.messages.lastIndexOf(m) + 1).some(isRelayPausedMessage);
                    if (shouldHideTrailingRelayPausePill(m, isLastRelayPause, activeThread.relayCheckpoint)) return null;
                    const showActiveRed = isRelayPaused && activeThread.relayCheckpoint === undefined && isLastRelayPause && !activeThread.messages.slice(activeThread.messages.lastIndexOf(m) + 1).some((x) => x.from === 'user');
                    return (
                      <div
                        key={m.id}
                        data-relay-paused-card={showActiveRed ? 'true' : undefined}
                        className={`self-center rounded-full px-3 py-1 text-xs ${
                          showActiveRed
                            ? 'bg-[#fee2e2] font-medium text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]'
                            : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
                        }`}
                      >
                        {isRelayPaused ? formatRelayPausedPillText(m.text, locale) : m.text}
                      </div>
                    );
                  }
                  if (m.relayMeta) {
                    const meta = m.relayMeta;
                    const isHandoff = meta.mode === 'handoff';
                    const sourceExists = Boolean(
                      meta.fromThreadId && threads.some((th) => th.id === meta.fromThreadId),
                    );
                    const artifacts = meta.artifactPaths ?? [];
                    const basenameOf = (p: string) => {
                      const norm = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
                      const idx = norm.lastIndexOf('/');
                      return idx >= 0 ? norm.slice(idx + 1) : norm;
                    };
                    return (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="flex w-full min-w-0 justify-start hover:z-10"
                      >
                        <div className="w-full max-w-[min(620px,92%)] overflow-hidden rounded-[20px] rounded-tl-md border border-[var(--sep)] bg-[var(--surface-solid)] shadow-xs">
                          <div
                            data-testid="relay-source-banner"
                            data-relay-mode={meta.mode}
                            className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-xs ${
                              isHandoff
                                ? 'border-indigo-500/20 bg-indigo-500/[0.08] text-indigo-800 dark:border-indigo-400/22 dark:bg-indigo-500/16 dark:text-indigo-200'
                                : 'border-sky-500/18 bg-sky-500/[0.08] text-sky-800 dark:border-sky-400/20 dark:bg-sky-500/14 dark:text-sky-200'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 leading-snug">
                              {isHandoff ? (
                                <Forward size={13} className="mr-0.5 shrink-0" />
                              ) : (
                                <Send size={12.5} className="mr-0.5 shrink-0" />
                              )}
                              <span>{isHandoff ? pick('来自「', 'Task handoff from "') : pick('来自「', 'Sync notice from "')}</span>
                              {sourceExists ? (
                                <button
                                  type="button"
                                  data-testid="relay-source-link"
                                  onClick={() => {
                                    selectThread(meta.fromThreadId);
                                    requestAnimationFrame(() => scrollToBottom(false));
                                  }}
                                  className="inline-flex items-center gap-0.5 font-semibold underline decoration-current/40 underline-offset-2 transition hover:decoration-current"
                                >
                                  <span>{meta.fromAgentName}</span>
                                  <ArrowUpRight size={11.5} className="shrink-0" />
                                </button>
                              ) : (
                                <span
                                  data-testid="relay-source-link"
                                  title={pick('来源会话已移除', 'Source thread removed')}
                                  className="font-semibold"
                                >
                                  {meta.fromAgentName}
                                </span>
                              )}
                              <span>
                                {isHandoff
                                  ? pick('」的正式转交 · 受用户委托派活', '" · Delegated on your behalf')
                                  : pick('」的同步通知 · 受用户委托转达', '" · Relayed on your behalf')}
                              </span>
                            </div>
                            {!isSimple && (
                              <span
                                data-testid="relay-banner-hop"
                                className="shrink-0 rounded-full bg-[var(--surface-solid)]/90 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10"
                              >
                                Hop {meta.hopCount}/2
                              </span>
                            )}
                          </div>
                          <div className="px-4 py-3">
                            <MarkdownBody
                              text={m.text}
                              agentNames={hostAgents.map((a) => a.name).filter(Boolean)}
                              onOpenLocalImage={(p) => openLocalImage(p)}
                              onOpenLocalFile={(p) => openLocalFile(p)}
                            />
                          </div>
                          {artifacts.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/45 px-3.5 py-2.5">
                              {artifacts.map((artPath, artIdx) => {
                                const fileName = basenameOf(artPath);
                                const isImg = isLocalImageExt(fileName);
                                return (
                                  <button
                                    key={`${artPath}-${artIdx}`}
                                    type="button"
                                    data-testid="relay-artifact-pill"
                                    title={isSimple ? fileName : artPath}
                                    onClick={() => (isImg ? openLocalImage(artPath) : openLocalFile(artPath))}
                                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] px-2.5 py-1 text-xs font-medium text-emerald-800 transition hover:bg-emerald-500/14 dark:border-emerald-400/25 dark:bg-emerald-500/14 dark:text-emerald-200"
                                  >
                                    {renderRefFileIcon({ path: artPath, name: fileName, isImage: isImg }, 12)}
                                    <span className="max-w-[200px] truncate">{fileName}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    );
                  }
                  if (m.from === 'user') {
                    const hasAtts = Boolean(m.attachments && m.attachments.length > 0);
                    const parsedRefs = extractUserMessageFileRefs(m.text || '');
                    const hasFileRefs = parsedRefs.refs.length > 0;
                    const displayBody = hasFileRefs ? parsedRefs.body : m.text;
                    return (
                      <motion.div
                        key={m.id}
                        data-testid="chat-user-message"
                        data-client-msg-id={m.clientMsgId || undefined}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="flex justify-end hover:z-10"
                      >
                        <div className="group/bubble relative max-w-[min(560px,82%)]">
                          <div
                            className={`overflow-hidden rounded-[20px] rounded-br-md bg-[var(--accent)] text-white shadow-[0_6px_16px_-10px_var(--accent)] ${
                              hasAtts ? 'p-2' : 'px-3.5 py-2.5'
                            }`}
                          >
                            {hasAtts && (
                              <AttachmentGallery
                                attachments={m.attachments!}
                                variant="user"
                                cache={attachmentCache}
                                textCache={attachmentTextCache}
                                loadingIds={attachmentLoading}
                                onRequestPreview={requestAttachmentPreview}
                                onOpenLightbox={(url) => setLightboxUrl(url)}
                                onOpenFile={openInlineFilePreview}
                              />
                            )}
                            {hasFileRefs && (
                              <div className={`flex flex-wrap gap-1.5 ${hasAtts ? 'px-1.5 pt-1' : ''} ${displayBody ? 'mb-1.5' : ''}`}>
                                {parsedRefs.refs.map((ref) => (
                                  <button
                                    key={ref.path}
                                    type="button"
                                    data-testid="message-file-ref-pill"
                                    title={isSimple ? ref.name : ref.path}
                                    onClick={() =>
                                      ref.isImage || isLocalImageExt(ref.ext || ref.name)
                                        ? openLocalImage(ref.path)
                                        : openLocalFile(ref.path)
                                    }
                                    className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/18 px-2.5 py-1 text-xs font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/28"
                                  >
                                    {renderRefFileIcon(ref, 12)}
                                    <span className="max-w-[200px] truncate">{ref.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                            {displayBody && (
                              <div
                                className={`text-[15px] leading-relaxed whitespace-pre-wrap ${
                                  hasAtts ? 'px-1.5 pt-0.5 pb-1' : ''
                                }`}
                              >
                                {renderMessageText(displayBody)}
                              </div>
                            )}
                          </div>
                          {!isSimple && (displayBody || m.text) && (displayBody || m.text).trim() && (
                            <div className="absolute right-2 -bottom-3 z-10 opacity-75 transition-opacity duration-150 md:pointer-events-none md:opacity-0 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={() => handlePinConstraint(displayBody || m.text)}
                                title="固定为「必须遵守」记忆（新开一轮时永久保留）"
                                className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                              >
                                <Pin size={10.5} />
                                <span>固定记忆</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    );
                  }
                  const sender = agentById(m.from);
                  const prev = vIdx > 0 ? visibleMessages[vIdx - 1].m : undefined;
                  const cont = Boolean(prev && prev.from === m.from && !prev.relayMeta);
                  const eng = m.engine || sender?.engine || 'Antigravity';
                  return (
                    <motion.div
                      key={m.id}
                      data-testid="agent-message-item"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`flex w-full min-w-0 flex-col items-start gap-1.5 hover:z-10 ${cont ? '-mt-2' : ''}`}
                    >
                      {!cont && (
                        <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-2)]">
                          <AgentAvatar name={sender?.name || 'A'} grad={sender?.grad || 0} size={24} />
                          <span className="font-semibold text-[var(--ink)]">
                            {sender?.name || (isSimple ? pick('成员', 'Member') : 'Agent')}
                          </span>
                          {isSimple && sender && <AIBadge />}
                          {!isSimple && <EnginePill engine={eng} info={getEngineInfo(activeHost, eng)} />}
                          {activeThread.type === 'group' && activeThread.lead === sender?.id && (
                            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold">
                              {pick('组长', 'Lead')}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex w-full min-w-0 flex-col items-start gap-1.5">
                        {m.citations && m.citations.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {m.citations.map((c, cIdx) => (
                              <motion.span
                                key={`${c.kind}-${c.id}-${cIdx}`}
                                initial={{ opacity: 0, scale: 0.88, y: 4 }}
                                animate={{ opacity: 1, scale: 1, y: 0 }}
                                transition={{ ...APPLE_SPRING, delay: cIdx * 0.05 }}
                                title={c.summary || c.title}
                                className={`pill-sheen inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                                  c.kind === 'skill'
                                    ? 'bg-violet-500/12 text-violet-600 dark:text-violet-300'
                                    : 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
                                }`}
                              >
                                {c.kind === 'skill' ? <Sparkles size={11} /> : <History size={11} />}
                                {c.title}
                              </motion.span>
                            ))}
                          </div>
                        )}
                        {(() => {
                          const entries = m.workLog && m.workLog.length > 0 ? m.workLog : parseLegacySteps(m.steps);
                          if (entries.length === 0 && !m.thought) return null;
                          return (
                            <WorkLogCard
                              entries={entries}
                              thought={m.thought}
                              streaming={Boolean(m.streaming)}
                              hasFinalText={Boolean(m.text && m.text.trim())}
                              uiMode={uiMode}
                              onSwitchToGeek={() => handleChangeUIMode('geek')}
                            />
                          );
                        })()}
                        {m.attachments && m.attachments.length > 0 && (
                          <AttachmentGallery
                            attachments={m.attachments}
                            variant="agent"
                            cache={attachmentCache}
                            textCache={attachmentTextCache}
                            loadingIds={attachmentLoading}
                            onRequestPreview={requestAttachmentPreview}
                            onOpenLightbox={(url) => setLightboxUrl(url)}
                            onOpenFile={openInlineFilePreview}
                          />
                        )}
                        {m.text && (
                          <div className="group/bubble relative max-w-full">
                            <div className="max-w-full overflow-hidden rounded-[20px] rounded-tl-md bg-[var(--bubble-in)] px-4 py-3 shadow-xs ring-1 ring-black/5 dark:ring-white/8">
                              <MarkdownBody
                                text={m.text}
                                agentNames={hostAgents.map((a) => a.name).filter(Boolean)}
                                onOpenLocalImage={(p) => openLocalImage(p)}
                                onOpenLocalFile={(p) => openLocalFile(p)}
                              />
                            </div>
                            {!m.streaming && m.text.trim() && (
                              <div className="absolute -bottom-3 left-2 z-10 opacity-75 transition-opacity duration-150 md:pointer-events-none md:opacity-0 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100">
                                <button
                                  type="button"
                                  data-testid="save-message-memory-btn"
                                  onClick={() => handlePinConstraint(m.text)}
                                  title="存为当前空间长期规则（永久保留且严格隔离在当前空间）"
                                  className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                                >
                                  <Pin size={10.5} />
                                  <span>存为空间规则</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                        {m.relayReceipts && m.relayReceipts.length > 0 && (
                          <div className="mt-1 flex w-full max-w-[min(560px,92%)] flex-col gap-1.5">
                            {m.relayReceipts.map((rcpt) => {
                              const isHandoff = rcpt.mode === 'handoff';
                              const targetExists = threads.some((th) => th.id === rcpt.targetThreadId);
                              return (
                                <div
                                  key={rcpt.id}
                                  data-testid="relay-receipt-card"
                                  data-relay-mode={rcpt.mode}
                                  className={`rounded-2xl border px-3.5 py-2.5 ${
                                    isHandoff
                                      ? 'border-indigo-500/24 bg-indigo-500/[0.06] dark:border-indigo-400/25 dark:bg-indigo-500/12'
                                      : 'border-sky-500/22 bg-sky-500/[0.06] dark:border-sky-400/22 dark:bg-sky-500/10'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div
                                      className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold ${
                                        isHandoff
                                          ? 'text-indigo-800 dark:text-indigo-200'
                                          : 'text-sky-800 dark:text-sky-200'
                                      }`}
                                    >
                                      {isHandoff ? (
                                        <Forward size={13} className="shrink-0" />
                                      ) : (
                                        <Send size={12.5} className="shrink-0" />
                                      )}
                                      <span className="min-w-0 truncate">
                                        {isHandoff
                                          ? pick(`已转交 ${rcpt.targetName}`, `Handed off to ${rcpt.targetName}`)
                                          : pick(`已通知 ${rcpt.targetName}`, `Notified ${rcpt.targetName}`)}
                                      </span>
                                      {rcpt.targetType === 'group' && (
                                        <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                                          {pick('群聊', 'Group')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {!isSimple && (
                                        <span
                                          data-testid="relay-receipt-hop"
                                          className="rounded-full bg-[var(--surface-solid)]/90 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10"
                                        >
                                          Hop {rcpt.hopCount}/2
                                        </span>
                                      )}
                                      {targetExists ? (
                                        <button
                                          type="button"
                                          data-testid="relay-receipt-jump"
                                          onClick={() => {
                                            selectThread(rcpt.targetThreadId);
                                            requestAnimationFrame(() => scrollToBottom(false));
                                          }}
                                          className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[#005ec2] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                                        >
                                          <span>{pick('前往查看', 'View thread')}</span>
                                          <ArrowUpRight size={12} />
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled
                                          data-testid="relay-receipt-jump"
                                          className="inline-flex h-7.5 shrink-0 cursor-not-allowed items-center rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-3)]"
                                        >
                                          {pick('会话已不存在', 'Thread removed')}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  {rcpt.summary && (
                                    <p className="mt-1.5 line-clamp-2 break-words text-xs leading-relaxed text-[var(--ink-2)]">
                                      {rcpt.summary}
                                    </p>
                                  )}
                                  {((rcpt.artifactCount ?? 0) > 0 || (rcpt.mentionNames && rcpt.mentionNames.length > 0)) && (
                                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-3)]">
                                      {(rcpt.artifactCount ?? 0) > 0 && (
                                        <span className="inline-flex items-center gap-1">
                                          <Paperclip size={11} />
                                          {pick(
                                            `附 ${rcpt.artifactCount} 个文件`,
                                            rcpt.artifactCount === 1 ? '1 file' : `${rcpt.artifactCount} files`,
                                          )}
                                        </span>
                                      )}
                                      {rcpt.mentionNames && rcpt.mentionNames.length > 0 && (
                                        <span>
                                          {pick(
                                            `已 @ ${rcpt.mentionNames.join('、')}`,
                                            `Mentioned ${rcpt.mentionNames.join(', ')}`,
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {m.adminReceipts && m.adminReceipts.length > 0 && (
                          <div className="mt-1 flex w-full max-w-[min(580px,94%)] flex-col gap-1.5">
                            {m.adminReceipts.map((rcpt) => (
                              <PlatformAdminReceiptCard
                                key={rcpt.id}
                                receipt={rcpt}
                                threads={threads}
                                onJumpToThread={(targetTid) => jumpToAttentionTarget({ threadId: targetTid })}
                              />
                            ))}
                          </div>
                        )}
                        {m.approval?.kind === 'platform_admin_plan' && (
                          <PlatformAdminPlanCard
                            approval={m.approval}
                            uiMode={uiMode}
                            onAnswer={(allow) => handleAnswerPermission(activeThread.id, origIdx, allow, false)}
                          />
                        )}
                        {m.approval && !m.approval.done && m.approval.kind !== 'platform_admin_plan' && (() => {
                          if (m.approval.kind === 'relay_handoff') {
                            const preview = m.approval.relayPreview;
                            const targetName = preview?.targetName || m.approval.cmd;
                            const isReadonlySender = Boolean(preview?.senderReadonly);
                            const isGroupTarget = preview?.targetType === 'group';
                            const fullText = preview?.fullContent || preview?.summary || '';
                            const canExpand = Boolean(
                              fullText &&
                                (isSimple || (preview?.fullContent && preview.fullContent.length > (preview?.summary?.length ?? 0))),
                            );
                            const isOpen = Boolean(expandedApprovals[m.id]);
                            const titleText = isReadonlySender
                              ? isSimple
                                ? pick('需要你确认 · 只读成员发起正式转交', 'Approval needed · Read-only member handoff')
                                : pick('需要你确认 · 只读助手发起正式转交', 'Approval needed · Read-only handoff')
                              : isSimple
                                ? pick('需要你确认后再转交任务', 'Confirm before handing off this task')
                                : pick('需要你确认 · 正式转交任务', 'Approval needed · Task handoff');
                            return (
                              <div
                                data-testid="approval-card-relay"
                                data-pending-approval-card="true"
                                className="w-full max-w-[min(620px,92%)] space-y-2.5 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
                              >
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                                  {isReadonlySender ? (
                                    <ShieldAlert size={13.5} className="shrink-0" />
                                  ) : (
                                    <Forward size={13.5} className="shrink-0" />
                                  )}
                                  <span>{titleText}</span>
                                </div>
                                {isReadonlySender ? (
                                  <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-xs leading-relaxed text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                                    <Info size={13} className="mt-0.5 shrink-0" />
                                    <span>
                                      {isSimple
                                        ? pick(
                                            '当前成员处于只读模式，为防止绕过只读限制，每次正式转交都需要你单独确认。',
                                            'This member is in read-only mode. Each task handoff requires your confirmation so read-only limits stay enforced.',
                                          )
                                        : pick(
                                            '当前助手处于只读模式，为防止绕过只读限制，每次正式转交都需要你单独确认。',
                                            'This assistant is in read-only mode. Each task handoff requires your confirmation so read-only limits stay enforced.',
                                          )}
                                    </span>
                                  </div>
                                ) : isSimple ? (
                                  <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                                    {pick(
                                      `当前成员想把一项任务正式转交给「${targetName}」，确认后才会发送。`,
                                      `This member wants to hand off a task to "${targetName}". Confirm before sending.`,
                                    )}
                                  </p>
                                ) : null}
                                <div className="space-y-1.5 rounded-xl bg-[var(--fill-2)] px-3 py-2.5 text-xs">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[var(--ink-3)]">{pick('转交目标：', 'Target:')}</span>
                                    <span className="font-semibold text-[var(--ink)]">{targetName}</span>
                                    <span className="rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                                      {isGroupTarget ? pick('群聊', 'Group') : pick('单聊', 'DM')}
                                    </span>
                                    {preview?.crossWorkspace && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/14 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/18 dark:text-amber-300">
                                        {isSimple ? (
                                          <>
                                            <FolderOpen size={11} />
                                            <span>{pick('跨项目协作', 'Different project')}</span>
                                          </>
                                        ) : (
                                          <>
                                            <FolderGit2 size={11} />
                                            <span>
                                              {pick(
                                                `跨工作区 → ${preview.targetWorkspaceName || '其他目录'}`,
                                                `Cross-workspace → ${preview.targetWorkspaceName || 'other folder'}`,
                                              )}
                                            </span>
                                          </>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  {preview?.summary && (
                                    <p
                                      className={`break-words leading-relaxed text-[var(--ink-2)] ${
                                        isOpen ? 'whitespace-pre-wrap' : 'line-clamp-2'
                                      }`}
                                    >
                                      {isOpen && fullText ? fullText : preview.summary}
                                    </p>
                                  )}
                                  {((preview?.artifactCount ?? 0) > 0 || canExpand) && (
                                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11.5px] text-[var(--ink-3)]">
                                      {(preview?.artifactCount ?? 0) > 0 && (
                                        <span className="inline-flex items-center gap-1">
                                          <Paperclip size={11.5} />
                                          {pick(
                                            `附带 ${preview?.artifactCount} 个参考文件`,
                                            preview?.artifactCount === 1
                                              ? '1 reference file'
                                              : `${preview?.artifactCount} reference files`,
                                          )}
                                        </span>
                                      )}
                                      {canExpand && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedApprovals((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                                          }
                                          className="inline-flex items-center gap-0.5 font-semibold text-[#005ec2] hover:underline dark:text-[#60a5fa]"
                                        >
                                          <span>
                                            {isOpen
                                              ? pick('收起内容', 'Hide details')
                                              : pick('查看完整转交内容', 'Show full message')}
                                          </span>
                                          <ChevronDown
                                            size={12}
                                            className={`transition-transform ${isOpen ? 'rotate-180' : ''}`}
                                          />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                                <div className="flex flex-wrap justify-end gap-2">
                                  <button
                                    type="button"
                                    data-testid="relay-approve-decline"
                                    onClick={() => handleAnswerPermission(activeThread.id, origIdx, false, false)}
                                    className="h-9 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                                  >
                                    {pick('暂不转交', 'Decline')}
                                  </button>
                                  {!isReadonlySender && (
                                    <button
                                      type="button"
                                      data-testid="relay-approve-trust"
                                      onClick={() => handleAnswerPermission(activeThread.id, origIdx, true, true)}
                                      className="h-9 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[#005ec2] transition hover:brightness-95 dark:border-[#60a5fa]/35 dark:text-[#93c5fd]"
                                    >
                                      {pick('允许并加入常用搭档', 'Approve & trust partner')}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    data-testid="relay-approve-once"
                                    onClick={() => handleAnswerPermission(activeThread.id, origIdx, true, false)}
                                    className="h-9 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110"
                                  >
                                    {pick('确认转交', 'Approve once')}
                                  </button>
                                </div>
                              </div>
                            );
                          }
                          const rawCmd = String(m.approval.cmd || '').trim();
                          const isFileWrite = /^(fs_write|write_file)\b/i.test(rawCmd);
                          const isRunCmd = !isFileWrite && (/^run_command\b/i.test(rawCmd) || rawCmd.length > 0);
                          const geekTitle = isFileWrite
                            ? pick('需要你确认 · 写入工作区文件', 'Approval needed · Write file')
                            : isRunCmd
                              ? pick('需要你确认 · 执行本机命令', 'Approval needed · Run command')
                              : pick('需要你确认', 'Approval needed');
                          const simpleDesc = isFileWrite
                            ? pick(
                                '成员请求在工作区创建或修改一份文件，确认后才会写入。',
                                'The team member wants to create or update a workspace file. Confirm to proceed.',
                              )
                            : isRunCmd
                              ? pick(
                                  '成员请求在你的电脑上运行一项命令，确认后才会执行。',
                                  'The team member wants to run a local command on your computer. Confirm to proceed.',
                                )
                              : pick(
                                  '成员请求执行一项本机操作，确认后才会继续。',
                                  'The team member requested a local action and needs your confirmation to proceed.',
                                );

                          return isSimple ? (
                            <div
                              data-testid="approval-card-simple"
                              data-pending-approval-card="true"
                              className="w-full space-y-2.5 rounded-2xl border border-amber-500/35 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                                    {pick('需要你的确认才能继续', 'Confirmation needed to continue')}
                                  </div>
                                  <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{simpleDesc}</p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedApprovals((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                                    }
                                    className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                                  >
                                    <span>
                                      {expandedApprovals[m.id]
                                        ? pick('收起内容', 'Hide details')
                                        : pick('查看操作内容', 'Show details')}
                                    </span>
                                    <ChevronDown
                                      size={12}
                                      className={`transition-transform ${expandedApprovals[m.id] ? 'rotate-180' : ''}`}
                                    />
                                  </button>
                                </div>
                                <div className="flex shrink-0 gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleAnswerPermission(activeThread.id, origIdx, false)}
                                    className="h-9 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
                                  >
                                    {pick('暂不执行', 'Decline')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleAnswerPermission(activeThread.id, origIdx, true)}
                                    className="h-9 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white"
                                  >
                                    {pick('确认继续', 'Approve')}
                                  </button>
                                </div>
                              </div>
                              {expandedApprovals[m.id] && (
                                <div className="rounded-xl bg-[var(--fill-2)] px-3 py-2 font-mono text-[11.5px] break-all text-[var(--ink-2)]">
                                  {rawCmd}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div
                              data-testid="approval-card-geek"
                              data-pending-approval-card="true"
                              className="w-full space-y-2.5 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3 shadow-md"
                            >
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                {isFileWrite ? <Pencil size={12.5} className="shrink-0" /> : <Terminal size={12.5} className="shrink-0" />}
                                <span>{geekTitle}</span>
                              </div>
                              <div className="rounded-xl bg-[var(--fill-2)] px-2.5 py-1.5 font-mono text-xs break-all text-[var(--ink)]">
                                {rawCmd}
                              </div>
                              <div className="flex flex-wrap justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleAnswerPermission(activeThread.id, origIdx, false)}
                                  className="h-8.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
                                >
                                  {pick('拒绝', 'Decline')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAnswerPermission(activeThread.id, origIdx, true)}
                                  className="h-8.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:brightness-110"
                                >
                                  {pick('允许', 'Approve')}
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </motion.div>
                  );
                    })());
                  }

                  // Fallback render for any completed / waiting_approval step whose latest deliverable was not
                  // attached to an inline message (e.g. accept_blocked final promotion or tool-only turn without text).
                  if (activeWf) {
                    activeWf.steps.forEach((st, stepIdx) => {
                      if (st.status !== 'done' && st.status !== 'waiting_approval') return;
                      const latestDeliv = st.deliverables[st.deliverables.length - 1];
                      if (!latestDeliv || renderedDeliverableIds.has(latestDeliv.id)) return;
                      renderedDeliverableIds.add(latestDeliv.id);
                      const isAwaitingHere =
                        activeWf.status === 'waiting_approval' &&
                        activeWf.currentStepIndex === stepIdx &&
                        !renderedApproval;
                      if (isAwaitingHere) renderedApproval = true;
                      nodes.push(
                        <div key={`wf_deliv_tail_${st.stepId}_${latestDeliv.id}`} className="w-full">
                          <WorkflowDeliverableCard
                            deliverable={latestDeliv}
                            step={st}
                            stepIndex={stepIdx}
                            totalSteps={activeWf.steps.length}
                            agent={agentById(latestDeliv.agentId)}
                            isSimple={isSimple}
                            highlighted={highlightedStepId === (latestDeliv.stepId || st.stepId)}
                            onPreviewFile={(fp) => openLocalFile(fp)}
                            onDownloadFile={(fp, fn) => downloadLocalFile(fp, fn)}
                          />
                          {isAwaitingHere && (
                            <WorkflowApprovalCard
                              workflow={activeWf}
                              agents={agents}
                              onApprove={() => {
                                setWorkflowPromptMode((prev) => {
                                  if (!prev[activeThread.id]) return prev;
                                  const next = { ...prev };
                                  delete next[activeThread.id];
                                  return next;
                                });
                                handleWorkflowAction(activeThread.id, 'approve');
                              }}
                              onRequestRevise={() => {
                                setWorkflowPromptMode((prev) => ({ ...prev, [activeThread.id]: 'revise' }));
                                requestAnimationFrame(() => textareaRef.current?.focus());
                              }}
                            />
                          )}
                        </div>,
                      );
                    });
                  }
                  if (activeWf && activeWf.status === 'waiting_approval' && !renderedApproval) {
                    nodes.push(
                      <div key="wf_approval_tail" className="w-full">
                        <WorkflowApprovalCard
                          workflow={activeWf}
                          agents={agents}
                          onApprove={() => {
                            setWorkflowPromptMode((prev) => {
                              if (!prev[activeThread.id]) return prev;
                              const next = { ...prev };
                              delete next[activeThread.id];
                              return next;
                            });
                            handleWorkflowAction(activeThread.id, 'approve');
                          }}
                          onRequestRevise={() => {
                            setWorkflowPromptMode((prev) => ({ ...prev, [activeThread.id]: 'revise' }));
                            requestAnimationFrame(() => textareaRef.current?.focus());
                          }}
                        />
                      </div>,
                    );
                  }
                  if (activeWf && activeWf.status === 'blocked') {
                    nodes.push(
                      <WorkflowBlockedCard
                        key="wf_blocked_tail"
                        workflow={activeWf}
                        agents={agents}
                        onAcceptBlocked={() => {
                          setWorkflowPromptMode((prev) => {
                            if (!prev[activeThread.id]) return prev;
                            const next = { ...prev };
                            delete next[activeThread.id];
                            return next;
                          });
                          handleWorkflowAction(activeThread.id, 'accept_blocked');
                        }}
                        onRetryStep={() => {
                          setWorkflowPromptMode((prev) => {
                            if (!prev[activeThread.id]) return prev;
                            const next = { ...prev };
                            delete next[activeThread.id];
                            return next;
                          });
                          handleWorkflowAction(activeThread.id, 'retry');
                        }}
                        onSupplement={() => {
                          setWorkflowPromptMode((prev) => ({ ...prev, [activeThread.id]: 'supplement' }));
                          requestAnimationFrame(() => textareaRef.current?.focus());
                        }}
                        onCancelTask={() => {
                          setWorkflowPromptMode((prev) => {
                            if (!prev[activeThread.id]) return prev;
                            const next = { ...prev };
                            delete next[activeThread.id];
                            return next;
                          });
                          handleWorkflowAction(activeThread.id, 'cancel');
                        }}
                      />,
                    );
                  }
                  return nodes;
                })()}

                {activeThread.type === 'group' && !activeThread.workflow && activeThread.relayCheckpoint?.status === 'paused' && (
                  <GroupRelayCheckpointCard
                    threadId={activeThread.id}
                    checkpoint={activeThread.relayCheckpoint}
                    hostOffline={activeHost?.status !== 'online'}
                    onAction={(action) => sendRelayCheckpointAction(activeThread.id, action)}
                  />
                )}

                {activeThread.typing.map((aid) => {
                  const a = agentById(aid);
                  if (!a) return null;
                  return (
                    <div key={aid} className="flex items-start gap-2.5">
                      <div className="w-7.5 pt-5">
                        <AgentAvatar name={a.name} grad={a.grad} size={30} />
                      </div>
                      <div>
                        <div className="mb-1 pl-1 text-xs text-[var(--ink-2)]">{a.name}</div>
                        <div className="inline-flex gap-1 rounded-[20px] rounded-bl-md bg-[var(--bubble-in)] px-4 py-3.5 shadow-xs">
                          <i className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--ink-3)]" />
                          <i className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--ink-3)] [animation-delay:0.15s]" />
                          <i className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--ink-3)] [animation-delay:0.3s]" />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* Docked Non-Occluding Composer (Tall Auto-Grow + Screenshot Paste + Mid-Chat Engine Switch + #Cite Session) */}
        {activeHost && activeThread && (
          <div className="safe-pb relative z-20 shrink-0 px-4 pt-2 pb-2 sm:px-6 sm:pb-3">
          <div
            className="relative mx-auto w-full max-w-[780px]"
            onClick={(e) => e.stopPropagation()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
            }}
          >
            <AnimatePresence>
              {(showScrollBottom || activeThreadUnreadCount > 0) && (
                <motion.button
                  type="button"
                  data-testid="scroll-bottom-btn"
                  data-unread-count={activeThreadUnreadCount}
                  initial={{ opacity: 0, y: 10, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.9 }}
                  transition={APPLE_SPRING}
                  onClick={() => scrollToBottom(true)}
                  aria-label={
                    activeThreadUnreadCount > 0
                      ? pick(
                          `${activeThreadUnreadCount} 条新消息`,
                          activeThreadUnreadCount === 1
                            ? '1 new message'
                            : `${activeThreadUnreadCount} new messages`,
                        )
                      : t('wb.scrollBottom')
                  }
                  className={`absolute -top-11 left-1/2 z-30 inline-flex h-8.5 -translate-x-1/2 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold shadow-lg transition-transform ${
                    activeThreadUnreadCount > 0
                      ? 'border-transparent bg-[#0068d6] text-white hover:brightness-105'
                      : 'border-[var(--sep)] bg-[var(--elevated)] text-[var(--ink)] backdrop-blur-2xl hover:bg-[var(--surface-solid)]'
                  }`}
                >
                  <ArrowDown size={13} strokeWidth={2.4} />
                  <span>
                    {activeThreadUnreadCount > 0
                      ? pick(
                          `${activeThreadUnreadCount} 条新消息`,
                          activeThreadUnreadCount === 1
                            ? '1 new message'
                            : `${activeThreadUnreadCount} new messages`,
                        )
                      : t('wb.scrollBottom')}
                  </span>
                </motion.button>
              )}
            </AnimatePresence>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,.md,.txt,.json,.csv,.zip,.docx,.xlsx,.pptx,.go,.ts,.tsx,.js,.py,.yaml,.yml,.sql,.log"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void addFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <AnimatePresence>
              {mentionOpen && activeThread.type === 'group' && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.96 }}
                  transition={APPLE_SPRING}
                  className="absolute bottom-full left-0 z-30 mb-2 w-[min(320px,100%)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--sep)]/70 px-3 py-2">
                    <span className="text-[11.5px] font-semibold text-[var(--ink-2)]">
                      {mentionQuery
                        ? pick(`匹配 “@${mentionQuery}”`, `Matching "@${mentionQuery}"`)
                        : pick('选择要 @ 的成员', 'Mention a member')}
                    </span>
                    <span className="text-[10.5px] text-[var(--ink-3)]">
                      {pick('↑↓ 选择 · Enter 确认', '↑↓ navigate · Enter select')}
                    </span>
                  </div>
                  <div className="max-h-60 divide-y divide-[var(--sep)]/40 overflow-y-auto p-1.5">
                    {mentionCandidates.length === 0 ? (
                      <div className="py-4 text-center text-xs text-[var(--ink-3)]">没有匹配的群成员</div>
                    ) : (
                      mentionCandidates.map((a, idx) => {
                        const highlighted = idx === Math.min(mentionIndex, mentionCandidates.length - 1);
                        const isLead = activeThread.lead === a.id;
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onMouseEnter={() => setMentionIndex(idx)}
                            onClick={() => insertMention(a.name)}
                            className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                              highlighted ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--fill-2)]'
                            }`}
                          >
                            <AgentAvatar name={a.name} grad={a.grad} size={32} status={a.status} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`truncate text-[13.5px] font-semibold ${
                                    highlighted ? 'text-[var(--accent)]' : 'text-[var(--ink)]'
                                  }`}
                                >
                                  {a.name}
                                </span>
                                {isSimple && <AIBadge />}
                                {isLead && (
                                  <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
                                    组长
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[11.5px] text-[var(--ink-2)]">
                                {a.profile?.summary ? `${a.role} · ${a.profile.summary}` : a.role}
                              </div>
                            </div>
                            {!isSimple && <EnginePill engine={a.engine} info={getEngineInfo(activeHost, a.engine)} />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </motion.div>
              )}

              {citeOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.96 }}
                  className="absolute right-0 bottom-full left-0 mb-2 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-2xl"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink-2)]">
                      手动引用跨端历史会话（不选也会由引擎通过本地 MCP 自动按需检索）
                    </span>
                    <button
                      type="button"
                      onClick={() => setCiteOpen(false)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <input
                    value={citeQuery}
                    onChange={(e) => setCiteQuery(e.target.value)}
                    placeholder="按关键词筛选 CC / Codex / Antigravity 历史会话…"
                    className="mb-2 h-8.5 w-full rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                  <div className="max-h-44 space-y-1 overflow-y-auto">
                    {archiveSessions.slice(0, 12).map((s) => {
                      const picked = citedSessions.some((x) => x.id === s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setCitedSessions((prev) =>
                              picked ? prev.filter((x) => x.id !== s.id) : [...prev, s].slice(0, 3),
                            );
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                            picked ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'hover:bg-[var(--fill-2)]'
                          }`}
                        >
                          <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                          <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                            {s.sourceEngine === 'claude' ? 'Claude' : s.sourceEngine === 'codex' ? 'Codex' : 'Antigravity'}
                          </span>
                        </button>
                      );
                    })}
                    {archiveSessions.length === 0 && (
                      <div className="py-3 text-center text-xs text-[var(--ink-3)]">暂无匹配的历史会话</div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Workflow revise / supplement prompt banner */}
            {activeThread.type === 'group' &&
              activeThread.workflow &&
              workflowPromptMode[activeThread.id] && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-[#fffbeb] px-3.5 py-2 text-xs text-[#92400e] dark:border-amber-500/25 dark:bg-[#2a2112] dark:text-[#fcd34d]">
                  <span className="min-w-0 flex-1 font-medium">
                    {workflowPromptMode[activeThread.id] === 'revise'
                      ? (() => {
                          const curStep = activeThread.workflow!.steps[activeThread.workflow!.currentStepIndex];
                          const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
                          return pick(
                            `正在给 ${ownerName} 提修改意见，发送后重做「${curStep?.title || ''}」`,
                            `Sending revision notes to ${ownerName} to redo "${curStep?.title || ''}"`,
                          );
                        })()
                      : (() => {
                          const curIdx = activeThread.workflow!.currentStepIndex;
                          const curStep = activeThread.workflow!.steps[curIdx];
                          const targetIdx =
                            curStep?.rejectTargetStepIndex !== undefined
                              ? curStep.rejectTargetStepIndex
                              : Math.max(0, curIdx - 1);
                          const targetStep = activeThread.workflow!.steps[targetIdx];
                          const reworkName = targetStep
                            ? agentById(targetStep.agentId)?.name || pick('成员', 'Member')
                            : '';
                          return pick(
                            `发送补充要求后，将由 ${reworkName} 重新修改（打回次数清零）`,
                            `Your instructions will be sent to ${reworkName} to revise (review counter resets)`,
                          );
                        })()}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setWorkflowPromptMode((prev) => {
                        const next = { ...prev };
                        delete next[activeThread.id];
                        return next;
                      })
                    }
                    className="shrink-0 cursor-pointer rounded-full bg-black/8 px-2.5 py-0.5 text-[11px] font-semibold hover:bg-black/14 dark:bg-white/12"
                  >
                    {pick('取消', 'Cancel')}
                  </button>
                </div>
              )}

            {/* Strict FIFO Pending Queue Bar (only visible when messages are queued while AI is working) */}
            <AnimatePresence>
              {(queuedMessages[activeThread.id]?.length ?? 0) > 0 && (
                <motion.div
                  data-testid="thread-queue-bar"
                  initial={{ opacity: 0, y: 8, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto' }}
                  exit={{ opacity: 0, y: 6, height: 0 }}
                  transition={APPLE_SPRING}
                  className="mb-2 overflow-hidden rounded-2xl border border-[var(--accent)]/25 bg-[var(--elevated)] px-3 py-2.5 shadow-md backdrop-blur-xl"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
                      <Loader2 size={12} className="animate-spin shrink-0" />
                      <span>
                        {pick(
                          `排队中 · ${queuedMessages[activeThread.id].length} 条（本轮结束后自动合并执行）`,
                          `Queued · ${queuedMessages[activeThread.id].length} (auto-coalesced after current turn)`,
                        )}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => steerThreadNow(activeThread.id)}
                        title={pick('中断当前轮并立即合并执行排队消息', 'Interrupt current turn and run queued messages now')}
                        className="inline-flex h-6.5 items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
                      >
                        <Zap size={11} />
                        <span>{pick('立即插队', 'Steer Now')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => clearThreadQueue(activeThread.id)}
                        className="inline-flex h-6.5 items-center rounded-full bg-[var(--fill)] px-2 text-[11px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                      >
                        {pick('清空', 'Clear')}
                      </button>
                    </div>
                  </div>
                  <div className="max-h-[120px] space-y-1 overflow-y-auto pr-0.5">
                    {queuedMessages[activeThread.id].map((qm, idx) => {
                      const parsedQm = extractUserMessageFileRefs(qm.text || '');
                      const hasQmRefs = parsedQm.refs.length > 0;
                      const qmBody = hasQmRefs ? parsedQm.body : qm.text;
                      return (
                        <div
                          key={qm.id}
                          data-testid="queued-message-item"
                          className="flex items-center justify-between gap-2 rounded-xl bg-[var(--fill-2)]/85 px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span className="shrink-0 font-mono text-[10.5px] font-bold text-[var(--ink-3)]">{idx + 1}.</span>
                            {hasQmRefs && (
                              <div className="flex shrink-0 items-center gap-1">
                                {parsedQm.refs.slice(0, 2).map((ref) => (
                                  <span
                                    key={ref.path}
                                    data-testid="queued-file-ref-badge"
                                    title={isSimple ? ref.name : ref.path}
                                    className="inline-flex max-w-[120px] items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-200"
                                  >
                                    {renderRefFileIcon(ref, 10)}
                                    <span className="truncate">{ref.name}</span>
                                  </span>
                                ))}
                                {parsedQm.refs.length > 2 && (
                                  <span className="shrink-0 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-200">
                                    +{parsedQm.refs.length - 2}
                                  </span>
                                )}
                              </div>
                            )}
                            <span className="truncate text-[var(--ink)]">{qmBody}</span>
                            {qm.attachmentCount ? (
                              <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                                📎 {qm.attachmentCount}
                              </span>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => removeQueuedMessage(activeThread.id, qm.id)}
                            title={pick('撤回此排队消息', 'Cancel queued message')}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-[var(--fill-strong)] hover:text-red-500"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div
              className={`rounded-[24px] border bg-[var(--elevated)] p-2.5 shadow-[0_24px_60px_-18px_rgba(0,0,0,0.28)] backdrop-blur-2xl transition focus-within:ring-4 focus-within:ring-[var(--accent-soft)] ${
                dragActive ? 'border-[var(--accent)] ring-4 ring-[var(--accent-soft)]' : 'border-[var(--sep)]'
              }`}
            >
              {/* Pending screenshots / files + manually cited sessions + referenced local workspace files */}
              <AnimatePresence>
                {(pendingAttachments.length > 0 || citedSessions.length > 0 || referencedFiles.length > 0) && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={APPLE_SPRING}
                    className="mb-2 flex flex-wrap items-center gap-2 overflow-hidden px-1"
                  >
                    <AnimatePresence mode="popLayout">
                      {referencedFiles.map((rf) => (
                        <motion.span
                          layout
                          key={rf.path}
                          data-testid="composer-file-ref-chip"
                          initial={{ opacity: 0, scale: 0.85 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.8 }}
                          transition={APPLE_SPRING}
                          title={isSimple ? rf.name : rf.path}
                          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-200"
                        >
                          {renderRefFileIcon(rf, 12)}
                          <span className="max-w-[168px] truncate">{rf.name}</span>
                          <button
                            type="button"
                            onClick={() => setReferencedFiles((prev) => prev.filter((x) => x.path !== rf.path))}
                            aria-label={pick('移除引用文件', 'Remove cited file')}
                            className="ml-0.5 rounded-full hover:opacity-70"
                          >
                            <X size={11} />
                          </button>
                        </motion.span>
                      ))}
                      {pendingAttachments.map((att) => (
                        <motion.div
                          layout
                          key={att.id}
                          initial={{ opacity: 0, scale: 0.85, y: 6 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.8 }}
                          transition={APPLE_SPRING}
                          className="relative flex items-center gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-1.5 pr-7 shadow-xs"
                        >
                          {att.previewUrl ? (
                            <img
                              src={att.previewUrl}
                              alt={att.name}
                              onClick={() => setLightboxUrl(att.previewUrl)}
                              className="h-11 w-11 cursor-pointer rounded-lg object-cover transition hover:scale-105"
                            />
                          ) : (
                            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--fill)]">
                              <Paperclip size={14} />
                            </span>
                          )}
                          <div className="max-w-[140px]">
                            <div className="truncate text-xs font-medium">{att.name}</div>
                            <div className="text-[11px] text-[var(--ink-3)]">{Math.max(1, Math.round(att.size / 1024))} KB</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                            className="absolute top-1 right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/75"
                            aria-label="移除附件"
                          >
                            <X size={11} />
                          </button>
                        </motion.div>
                      ))}
                      {citedSessions.map((s) => (
                        <motion.span
                          layout
                          key={s.id}
                          initial={{ opacity: 0, scale: 0.85 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.8 }}
                          transition={APPLE_SPRING}
                          className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/12 px-2.5 py-1 text-xs font-medium text-sky-600 dark:text-sky-300"
                        >
                          <History size={12} />
                          <span className="max-w-[160px] truncate">{s.title}</span>
                          <button
                            type="button"
                            onClick={() => setCitedSessions((prev) => prev.filter((x) => x.id !== s.id))}
                            className="ml-0.5 hover:opacity-70"
                          >
                            <X size={11} />
                          </button>
                        </motion.span>
                      ))}
                    </AnimatePresence>
                  </motion.div>
                )}
              </AnimatePresence>

              <textarea
                ref={textareaRef}
                rows={2}
                value={input}
                onChange={(e) => {
                  const val = e.target.value;
                  setInput(val);
                  if (activeThread.type === 'group') {
                    const m = val.match(/(^|[\s\n])@([^\s@]*)$/);
                    if (m) {
                      setMentionOpen(true);
                      setMentionQuery(m[2] || '');
                      setMentionIndex(0);
                    } else if (mentionOpen) {
                      setMentionOpen(false);
                      setMentionQuery('');
                    }
                  }
                }}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items || []);
                  const imgFiles: File[] = [];
                  for (const item of items) {
                    if (item.kind === 'file' && item.type.startsWith('image/')) {
                      const f = item.getAsFile();
                      if (f) imgFiles.push(f);
                    }
                  }
                  if (imgFiles.length > 0) {
                    e.preventDefault();
                    void addFiles(imgFiles);
                  }
                }}
                onKeyDown={(e) => {
                  if (mentionOpen && activeThread.type === 'group' && mentionCandidates.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setMentionIndex((i) => (i + 1) % mentionCandidates.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                      return;
                    }
                    if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      const picked = mentionCandidates[Math.min(mentionIndex, mentionCandidates.length - 1)];
                      if (picked) insertMention(picked.name);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setMentionOpen(false);
                      setMentionQuery('');
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={
                  activeThread.type === 'group' && activeThread.workflow?.status === 'running'
                    ? pick(
                        '流水线进行中，随时发一句话插话纠偏…',
                        'Workflow running—send a message anytime to steer…',
                      )
                    : activeThread.type === 'group'
                      ? t('wb.placeholderGroup')
                      : t('wb.placeholderDm', {
                          name: agentById(activeThread.agentId)?.name || (isSimple ? pick('成员', 'Member') : 'Agent'),
                        })
                }
                className="max-h-[220px] min-h-[54px] w-full resize-none bg-transparent px-2 py-1 text-[15px] leading-relaxed outline-none placeholder:text-[var(--ink-3)]"
              />

              {/* Bottom Composer Toolbar */}
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)]/70 pt-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="上传截图或文件（也支持直接 Cmd+V 粘贴或拖入）"
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-xs font-medium text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                  >
                    <ImagePlus size={14} />
                    <span className="hidden sm:inline">{t('wb.attach')}</span>
                  </button>

                  {!isSimple && (
                    <button
                      type="button"
                      onClick={() => {
                        setCiteOpen((v) => !v);
                        setMentionOpen(false);
                      }}
                      title="引用跨端历史会话"
                      className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition ${
                        citeOpen || citedSessions.length > 0
                          ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
                      }`}
                    >
                      <Hash size={13} />
                      <span className="hidden sm:inline">{t('wb.cite')}</span>
                    </button>
                  )}

                  {activeThread.type === 'group' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMentionOpen((v) => {
                          if (!v) {
                            setMentionQuery('');
                            setMentionIndex(0);
                          }
                          return !v;
                        });
                        setCiteOpen(false);
                      }}
                      className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                        mentionOpen
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
                      }`}
                    >
                      @ {pick('成员', 'Member')}
                    </button>
                  ) : !isSimple ? (
                    (() => {
                      const a = agentById(activeThread.agentId);
                      if (!a) return null;
                      const permMode = a.permissionMode ?? 'auto';
                      const nextPerm: 'auto' | 'ask' | 'readonly' =
                        permMode === 'auto' ? 'ask' : permMode === 'ask' ? 'readonly' : 'auto';
                      const permTitle =
                        permMode === 'auto'
                          ? pick('当前：自动执行（免审批），点击切为手动审批', 'Current: Auto Execute — click to switch to Ask Approval')
                          : permMode === 'ask'
                            ? pick('当前：手动审批，点击切为只读模式', 'Current: Ask Approval — click to switch to Read-only')
                            : pick('当前：只读（禁止改文件与跑命令），点击切为自动执行', 'Current: Read-only (blocks writes & commands) — click to switch to Auto Execute');
                      return (
                        <>
                          <button
                            type="button"
                            data-testid="composer-permission-pill"
                            onClick={() => setAgentPermission(a.id, nextPerm)}
                            title={permTitle}
                            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                              permMode === 'auto'
                                ? 'bg-amber-500/14 text-amber-800 hover:bg-amber-500/22 dark:bg-amber-500/18 dark:text-amber-300'
                                : permMode === 'readonly'
                                  ? 'bg-emerald-500/12 text-[#065f46] hover:bg-emerald-500/20 dark:bg-emerald-500/18 dark:text-[#6ee7b7]'
                                  : 'bg-[var(--accent-soft)] text-[var(--accent)] hover:brightness-95 dark:text-[#60a5fa]'
                            }`}
                          >
                            {permMode === 'auto' ? (
                              <Zap size={13} />
                            ) : permMode === 'readonly' ? (
                              <Lock size={13} />
                            ) : (
                              <Shield size={13} />
                            )}
                            <span>
                              {permMode === 'auto'
                                ? pick('自动', 'Auto')
                                : permMode === 'readonly'
                                  ? pick('只读', 'Read-only')
                                  : pick('审批', 'Ask')}
                            </span>
                          </button>

                          {/* Mid-chat 1-click engine switcher: <=3 keeps classic 3-segment pill; >=4 upgrades to grouped popover */}
                          {(() => {
                            const hostEngineList = getHostEngineList(activeHost);
                            const customList = getCustomHostEngines(activeHost);
                            if (hostEngineList.length <= 3) {
                              return (
                                <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5">
                                  {ENGINES.map((eng) => {
                                    const active = a.engine === eng;
                                    const logged = Boolean(activeHost.engines[eng]?.logged);
                                    return (
                                      <button
                                        key={eng}
                                        type="button"
                                        disabled={!logged && !active}
                                        onClick={() => switchAgentEngine(activeThread.id, a.id, eng)}
                                        title={logged ? `切换到 ${ENGINE_FULL[eng]} 接力续聊` : `${ENGINE_FULL[eng]} 尚未登录`}
                                        className={`relative rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                                          active
                                            ? 'text-[var(--ink)]'
                                            : logged
                                              ? 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                                              : 'cursor-not-allowed text-[var(--ink-3)] opacity-50'
                                        }`}
                                      >
                                        {active && (
                                          <motion.span
                                            layoutId="composer-engine-pill"
                                            transition={APPLE_SPRING}
                                            className="absolute inset-0 rounded-full bg-[var(--surface-solid)] shadow-xs"
                                          />
                                        )}
                                        <span className="relative z-10">{eng}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            }

                            const curInfo = getEngineInfo(activeHost, a.engine);
                            const curLabel = getEngineDisplayName(activeHost, a.engine);
                            const dotColor =
                              curInfo?.accentColor ||
                              ENGINE_HEX[curInfo?.provider || ''] ||
                              ENGINE_HEX[a.engine] ||
                              '#0284c7';

                            return (
                              <div ref={composerEngineMenuRef} className="relative">
                                <button
                                  type="button"
                                  data-testid="composer-engine-trigger"
                                  aria-expanded={composerEngineMenuOpen}
                                  onClick={() => setComposerEngineMenuOpen((v) => !v)}
                                  className="inline-flex h-8 max-w-[128px] items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] sm:max-w-[144px]"
                                >
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: dotColor }}
                                  />
                                  <span className="truncate">{curLabel}</span>
                                  <ChevronUp
                                    size={13}
                                    className={`shrink-0 text-[var(--ink-3)] transition-transform ${
                                      composerEngineMenuOpen ? 'rotate-180' : ''
                                    }`}
                                  />
                                </button>

                                <AnimatePresence>
                                  {composerEngineMenuOpen && (
                                    <motion.div
                                      data-testid="composer-engine-popover"
                                      initial={{ opacity: 0, y: 6, scale: 0.96 }}
                                      animate={{ opacity: 1, y: 0, scale: 1 }}
                                      exit={{ opacity: 0, y: 6, scale: 0.96 }}
                                      transition={APPLE_SPRING}
                                      className="absolute right-0 bottom-full z-50 mb-2 w-[248px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl sm:right-auto sm:left-0"
                                    >
                                      <div className="border-b border-[var(--sep)] px-3 py-2 text-[11px] font-semibold text-[var(--ink-2)]">
                                        {pick('切换当前助手引擎（保留全部上下文）', 'Switch assistant engine (keeps full context)')}
                                      </div>
                                      <div className="max-h-[280px] overflow-y-auto p-1.5">
                                        <div className="px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                                          {pick('本地终端', 'Local CLIs')}
                                        </div>
                                        {BUILTIN_ENGINES.map((eng) => {
                                          const active = a.engine === eng;
                                          const ready = isEngineReady(activeHost, eng);
                                          return (
                                            <button
                                              key={eng}
                                              type="button"
                                              disabled={!ready && !active}
                                              onClick={() => {
                                                switchAgentEngine(activeThread.id, a.id, eng);
                                                setComposerEngineMenuOpen(false);
                                              }}
                                              className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                                                active
                                                  ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                                                  : ready
                                                    ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                                                    : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                                              }`}
                                            >
                                              <span
                                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                                  ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                                                }`}
                                              />
                                              <span className="min-w-0 flex-1 truncate">
                                                {eng}
                                                {!ready && (
                                                  <span className="ml-1 text-[10.5px] font-normal">
                                                    （{pick('未登录', 'Signed out')}）
                                                  </span>
                                                )}
                                              </span>
                                              {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                                            </button>
                                          );
                                        })}

                                        {(() => {
                                          const apiList = customList.filter((ce) => !isPluginCliEngine(ce));
                                          const pluginCliList = customList.filter((ce) => isPluginCliEngine(ce));
                                          return (
                                            <>
                                              {apiList.length > 0 && (
                                                <>
                                                  <div className="mt-1.5 px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                                                    {pick('兼容 API', 'Compatible APIs')}
                                                  </div>
                                                  {apiList.map((ce) => {
                                                    const uiKey = toUIEngineKey(ce.engine);
                                                    const active = a.engine === uiKey;
                                                    const ready = isEngineReady(activeHost, ce.engine);
                                                    return (
                                                      <button
                                                        key={ce.engine}
                                                        type="button"
                                                        disabled={!ready && !active}
                                                        onClick={() => {
                                                          switchAgentEngine(activeThread.id, a.id, uiKey);
                                                          setComposerEngineMenuOpen(false);
                                                        }}
                                                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                                                          active
                                                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                                                            : ready
                                                              ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                                                              : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                                                        }`}
                                                      >
                                                        <span
                                                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                                            ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                                                          }`}
                                                        />
                                                        <span className="truncate font-medium">
                                                          {ce.displayName || uiKey}
                                                        </span>
                                                        {ce.model && (
                                                          <span className="ml-auto max-w-[96px] truncate font-mono text-[10px] text-[var(--ink-2)]">
                                                            {ce.model}
                                                          </span>
                                                        )}
                                                        {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                                                      </button>
                                                    );
                                                  })}
                                                </>
                                              )}

                                              {pluginCliList.length > 0 && (
                                                <div data-testid="composer-engine-plugin-cli-group">
                                                  <div className="mt-1.5 px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                                                    {pick('本机插件 CLI', 'Plugin CLIs')}
                                                  </div>
                                                  {pluginCliList.map((ce) => {
                                                    const uiKey = toUIEngineKey(ce.engine);
                                                    const active = a.engine === uiKey;
                                                    const ready = isEngineReady(activeHost, ce.engine);
                                                    return (
                                                      <button
                                                        key={ce.engine}
                                                        type="button"
                                                        disabled={!ready && !active}
                                                        onClick={() => {
                                                          switchAgentEngine(activeThread.id, a.id, uiKey);
                                                          setComposerEngineMenuOpen(false);
                                                        }}
                                                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                                                          active
                                                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                                                            : ready
                                                              ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                                                              : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                                                        }`}
                                                      >
                                                        <span
                                                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                                            ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                                                          }`}
                                                        />
                                                        <span className="truncate font-medium">
                                                          {ce.displayName || uiKey}
                                                        </span>
                                                        <span className="ml-auto max-w-[96px] truncate font-mono text-[10px] text-[#0f766e] dark:text-[#5eead4]">
                                                          {ce.command || 'CLI'}
                                                        </span>
                                                        {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                                                      </button>
                                                    );
                                                  })}
                                                </div>
                                              )}
                                            </>
                                          );
                                        })()}
                                      </div>
                                      <div className="border-t border-[var(--sep)] p-1.5">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setComposerEngineMenuOpen(false);
                                            setEnginesModal(true);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--fill)] dark:text-[#60a5fa]"
                                        >
                                          <Settings size={13} />
                                          <span>{pick('管理模型与引擎…', 'Manage models & engines…')}</span>
                                        </button>
                                      </div>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </div>
                            );
                          })()}
                        </>
                      );
                    })()
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5">
                  {(() => {
                    const isBusy = shouldShowComposerStop(activeThread);
                    if (!isBusy) return null;
                    return (
                      <motion.button
                        data-testid="composer-stop-btn"
                        whileHover={{ scale: 1.04 }}
                        whileTap={{ scale: 0.92 }}
                        transition={APPLE_SPRING}
                        type="button"
                        onClick={() => interruptThread(activeThread.id)}
                        title={pick('中断当前执行', 'Stop current turn')}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-red-500/12 px-3 text-xs font-semibold text-red-500 transition hover:bg-red-500/20"
                      >
                        <Square size={11} className="fill-current" />
                        <span>{t('wb.stop')}</span>
                      </motion.button>
                    );
                  })()}

                  <motion.button
                    data-testid="composer-send-btn"
                    whileHover={{ scale: input.trim() || pendingAttachments.length > 0 || referencedFiles.length > 0 ? 1.04 : 1 }}
                    whileTap={{ scale: 0.92 }}
                    transition={APPLE_SPRING}
                    type="button"
                    onClick={handleSend}
                    disabled={!input.trim() && pendingAttachments.length === 0 && referencedFiles.length === 0}
                    aria-label={t('wb.send')}
                    className={`inline-flex h-8.5 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition ${
                      input.trim() || pendingAttachments.length > 0 || referencedFiles.length > 0
                        ? 'bg-[var(--accent)] text-white shadow-sm hover:brightness-110'
                        : 'bg-[var(--fill)] text-[var(--ink-3)]'
                    }`}
                  >
                    <span>{t('wb.send')}</span>
                    <ArrowUp size={14} strokeWidth={2.6} />
                  </motion.button>
                </div>
              </div>
            </div>
          </div>
          </div>
        )}

        {/* Image Lightbox */}
      </main>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {lightboxUrl && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setLightboxUrl(null)}
                className="fixed inset-0 z-[999] flex cursor-zoom-out items-center justify-center bg-black/78 p-4 backdrop-blur-md sm:p-6"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxUrl(null);
                  }}
                  aria-label="关闭预览"
                  className="fixed top-4 right-4 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/16 text-white backdrop-blur-md transition hover:bg-white/28"
                >
                  <X size={18} />
                </button>
                <motion.img
                  initial={{ opacity: 0, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={APPLE_SPRING}
                  src={lightboxUrl}
                  alt="预览"
                  onClick={(e) => e.stopPropagation()}
                  className="max-h-[88vh] max-w-[92vw] cursor-default rounded-2xl shadow-2xl"
                />
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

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

      <WorkspaceOverlaySlot identity={user} onRefreshIdentity={async () => { await syncServer(); }} />
    </div>
  );
}
