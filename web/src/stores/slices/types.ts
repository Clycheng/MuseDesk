import type { GenesisPendingFile } from '@/lib/genesisDraft';
import type { NodeUpgradeState } from '@/lib/nodeUpgrade';
import type { WsConnectionStatus } from '@/lib/ws';
import type { AttentionKind, NotifyLevel, ReadStateMap } from '@musedesk/core';
import type { EngineModelsListRequest, EngineModelsListResult } from '@/stores/slices/engineModelsAction';
import type {
  LocalFSState,
  LocalFileViewerState,
  LocalImageCacheItem,
  LocalImageViewerState,
  QueuedMessageItem,
  UploadLocalFileResult,
} from '@/stores/slices/localFsTypes';
import type {
  Agent,
  AgentProfile,
  ArchivedSession,
  ArchivePreviewState,
  ArchiveStats,
  AutopilotConstitutionDoc,
  DiffState,
  DocReaderState,
  DownloadsManifest,
  DraftPlanItem,
  EngineKey,
  GenesisAct,
  GenesisBasePresetInput,
  GenesisCustomSkill,
  GenesisDraft,
  GenesisFileReport,
  GenesisIdentity,
  GenesisMode,
  GenesisRehearsal,
  GroupWorkflowCreateInput,
  Host,
  HostDiagnosticsState,
  HostMaintenanceState,
  MaintenanceConfigPatch,
  MemorySlot,
  MemoryStatus,
  PendingAttachment,
  ReferencedLocalFile,
  RuntimeRecoveryCard,
  SharedDoc,
  Skill,
  Thread,
  ThreadAutopilotConfig,
  ThreadMemoryState,
  ThreadRunMode,
  User,
  WorkflowAutoHirePreset,
  WorkflowGateMode,
  WorkspaceInfo,
  WsEnvelope,
} from '@/types/musedesk';

export {
  emptyArchiveStats,
  emptyLocalFileViewer,
  emptyLocalFS,
  emptyLocalImageViewer,
  type LocalFSEntry,
  type LocalFSShortcut,
  type LocalFSState,
  type LocalFileViewerState,
  type LocalImageCacheItem,
  type LocalImageViewerState,
  type QueuedMessageItem,
  type UploadLocalFileResult,
} from '@/stores/slices/localFsTypes';

export interface GenesisSessionView {
  genesisId: string;
  hostId: string;
  mode: GenesisMode;
  status: 'uploading' | 'running' | 'ready' | 'confirming' | 'error';
  act: GenesisAct;
  progress: number;
  startedAt: number;
  elapsedMs: number;
  minimized: boolean;
  prompt: string;
  basePresetName?: string;
  message?: string;
  errorCode?: string;
  degraded?: boolean;
  degradedReason?: string;
  identity?: GenesisIdentity;
  files?: GenesisFileReport[];
  matchedOfficialSkillIds?: string[];
  customSkill?: GenesisCustomSkill;
  rehearsal?: GenesisRehearsal;
  draft?: GenesisDraft;
  act1Done?: boolean;
  act2Done?: boolean;
  act2Skipped?: boolean;
  act3Done?: boolean;
  act3Skipped?: boolean;
}

export interface CreateWorkspaceInput {
  name: string;
  rootPath?: string;
  allowedRoots?: string[];
  defaultEngine?: string;
  gitAuthorName?: string;
  gitAuthorEmail?: string;
  accentColor?: string;
  copyStyleFromWorkspaceId?: string;
  requestId?: string;
  switchActive?: boolean;
}

export interface CreateWorkspaceResult {
  ok: boolean;
  workspace?: WorkspaceInfo;
  error?: string;
}

export interface WorkspaceStore {
  initialized: boolean;
  booted: boolean;
  user: User | null;
  hosts: Host[];
  activeHostId: string;
  agents: Agent[];
  threads: Thread[];
  activeThreadId: string | null;
  pendingSelectThreadId: string | null;
  skills: Skill[];
  downloadsManifest: DownloadsManifest | null;
  nodeUpgrades: Record<string, NodeUpgradeState>;
  dismissedUpgrades: Record<string, string>;
  genesisByHost: Record<string, GenesisSessionView>;
  flashText: string | null;
  diff: DiffState;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  creatingAgent: boolean;
  creatingGroup: boolean;
  createGroupError: string | null;

  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  archiveStats: ArchiveStats;
  archiveSessions: ArchivedSession[];
  archiveLoading: boolean;
  archivePreview: ArchivePreviewState;
  adoptingSessionId: string | null;
  sharedDocs: SharedDoc[];
  docReader: DocReaderState;
  attachmentCache: Record<string, string>;
  attachmentTextCache: Record<string, string>;
  attachmentLoading: Record<string, boolean>;
  localFS: LocalFSState;
  localImageCache: Record<string, LocalImageCacheItem>;
  localImageLoading: Record<string, boolean>;
  localImageViewer: LocalImageViewerState;
  localFileViewer: LocalFileViewerState;
  queuedMessages: Record<string, QueuedMessageItem[]>;
  threadMemories: Record<string, ThreadMemoryState>;
  handoffLoading: Record<string, boolean>;
  readState: ReadStateMap;
  readStateHydratedHostKey: string | null;
  notifyLevel: NotifyLevel;
  pendingJump: { threadId: string; kind?: AttentionKind; nonce: number } | null;
  hostDiagnosticsByHostId: Record<string, HostDiagnosticsState>;
  hostMaintenanceByHostId: Record<string, HostMaintenanceState>;
  pendingDraftsByHost: Record<string, DraftPlanItem[]>;
  draftActionBusyById: Record<string, 'approving' | 'rejecting'>;
  loadingOlderByThread: Record<string, boolean>;
  loadingStepsByMsg: Record<string, boolean>;
  loadingBodyByMsg: Record<string, boolean>;

  boot: () => Promise<void>;
  syncServer: (preferredHostId?: string) => Promise<void>;
  setUser: (user: User | null) => void;
  logout: () => Promise<void>;
  selectHost: (hostId: string) => void;
  reconnectActiveHost: () => void;
  selectThread: (threadId: string | null) => void;
  selectWorkspace: (wsId: string) => void;
  setNotifyLevel: (level: NotifyLevel) => void;
  markThreadRead: (threadId: string) => void;
  markThreadsRead: (threadIds: string[]) => number;
  markAllThreadsRead: () => void;
  setViewerReadingState: (visible: boolean, atBottom: boolean) => void;
  requestJumpToThread: (threadId: string, kind?: AttentionKind) => void;
  clearPendingJump: () => void;
  flash: (text: string) => void;

  sendMessage: (
    text: string,
    options?: {
      attachments?: PendingAttachment[];
      citedSessionIds?: string[];
      referencedFiles?: ReferencedLocalFile[];
      voiceOrigin?: boolean;
    },
  ) => void;
  removeQueuedMessage: (threadId: string, messageId: string) => void;
  clearThreadQueue: (threadId: string) => void;
  steerThreadNow: (threadId: string) => void;
  answerPermission: (threadId: string, msgIndex: number, allow: boolean, trustTarget?: boolean) => void;
  createAgent: (
    name: string,
    role: string,
    engine: EngineKey,
    workspacePath?: string,
    profile?: AgentProfile,
    greeting?: string,
    model?: string,
  ) => boolean;
  switchAgentEngine: (threadId: string, agentId: string, engine: EngineKey, model?: string) => void;
  fetchEngineModels: (req: EngineModelsListRequest) => Promise<EngineModelsListResult>;
  setAgentPermission: (agentId: string, mode: 'auto' | 'ask' | 'readonly') => void;
  setAgentWorkspace: (agentId: string, workspacePath: string) => void;
  setAgentPlatformAdmin: (agentId: string, enabled: boolean, uiMode?: 'simple' | 'geek') => void;
  updateAgentProfile: (
    agentId: string,
    name: string,
    role: string,
    profile?: AgentProfile | null,
    includeProfile?: boolean,
    trustedRelayTargets?: string[],
    includeTrustedRelayTargets?: boolean,
    model?: string,
    includeModel?: boolean,
  ) => void;
  deleteAgent: (agentId: string) => void;
  createGroup: (
    name: string,
    memberRawIds: string[],
    leadRawId: string,
    workspacePath?: string,
    workflow?: GroupWorkflowCreateInput,
    autoHirePresets?: WorkflowAutoHirePreset[],
  ) => boolean;
  clearCreateGroupError: () => void;
  setWorkflowGateMode: (threadId: string, gateMode: WorkflowGateMode) => void;
  sendWorkflowAction: (threadId: string, action: 'approve' | 'accept_blocked' | 'retry' | 'cancel') => void;
  sendRelayCheckpointAction: (threadId: string, action: 'continue' | 'stop') => void;
  setGroupRelayLimit: (threadId: string, maxTurns: 8 | 15 | 30 | -1) => void;
  runtimeRecoveryByThread: Record<string, RuntimeRecoveryCard | null>;
  autopilotConstitutionByThread: Record<string, AutopilotConstitutionDoc | undefined>;
  setThreadRunMode: (threadId: string, runMode: ThreadRunMode) => boolean;
  setThreadAutopilot: (threadId: string, enabled: boolean, config?: Partial<ThreadAutopilotConfig>) => boolean;
  initAutopilotConstitution: (threadId: string, constitutionPath?: string) => boolean;
  readAutopilotConstitution: (threadId: string, constitutionPath?: string) => boolean;
  saveAutopilotConstitution: (
    threadId: string,
    constitutionPath: string,
    content: string,
    expectedSha256: string,
  ) => boolean;
  triggerAutopilotWave: (
    threadId: string,
    options?: { resetBreakers?: boolean; resetOnly?: boolean },
  ) => boolean;
  previewAutopilotSignals: (threadId: string) => boolean;
  sendRuntimeResume: (threadId: string, action: 'continue' | 'skip' | 'stop') => boolean;
  clearRuntimeStall: (threadId: string) => boolean;
  switchGroupToExecutionAndContinue: (threadId: string) => boolean;
  requestHostDiagnostics: (hostId: string) => void;
  requestMaintenanceStatus: (hostId: string) => void;
  runMaintenanceDryRun: (hostId: string, includeDevCaches?: boolean) => void;
  runMaintenanceClean: (hostId: string) => void;
  updateMaintenanceConfig: (hostId: string, patch: MaintenanceConfigPatch) => void;
  updateGroup: (threadId: string, action: 'add' | 'remove' | 'setLead' | 'rename', agentRawId: string) => void;
  deleteGroup: (threadId: string) => void;
  clearThread: (threadId: string) => void;
  interruptThread: (threadId: string) => void;
  requestDiff: (threadId: string) => void;
  commitWorkspace: (threadId: string, message?: string) => void;
  refreshQuotas: () => void;

  scanArchive: () => void;
  listArchive: (workspaceId?: string, engine?: string, query?: string) => void;
  previewSession: (sessionId: string) => void;
  adoptSession: (sessionId: string, targetEngine: EngineKey, mode: 'native' | 'handoff') => boolean;
  listDocs: (workspaceId?: string, query?: string) => void;
  readDoc: (docId: string) => void;
  clearDocReader: () => void;
  pinDoc: (docId: string, pinned: boolean) => void;
  saveDoc: (workspaceId: string, title: string, content: string, pinned: boolean) => boolean;
  requestAttachmentPreview: (attachmentId: string) => void;
  listLocalDir: (dirPath?: string, workspacePath?: string, showHidden?: boolean) => void;
  uploadLocalFile: (
    dirPath: string,
    file: File,
    opts?: { workspacePath?: string; onProgress?: (pct: number, chunked: boolean) => void },
  ) => Promise<UploadLocalFileResult>;
  prefetchLocalImage: (imgPath: string) => void;
  openLocalImage: (imgPath: string, gallery?: Array<{ path: string; name: string; size?: number }>) => void;
  closeLocalImage: () => void;
  openLocalFile: (filePath: string, meta?: { size?: number; modTimeMs?: number; mimeType?: string }) => void;
  downloadLocalFile: (filePath: string, fileName?: string) => void;
  openInlineFilePreview: (file: {
    name: string;
    mimeType?: string;
    size?: number;
    textContent?: string;
    dataUrl: string;
  }) => void;
  closeLocalFile: () => void;
  clearLocalImageCache: () => void;

  fetchThreadMemory: (threadId: string) => void;
  upsertMemoryItem: (
    threadId: string,
    payload: { id?: string; slot: MemorySlot; content: string; locked?: boolean },
  ) => void;
  deleteMemoryItem: (threadId: string, id: string) => void;
  toggleMemoryLock: (threadId: string, id: string, locked: boolean) => void;
  setMemoryItemStatus: (threadId: string, id: string, status: MemoryStatus) => void;
  updateWorkspaceConfig: (payload: {
    workspaceId: string;
    name?: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
  }) => void;
  createWorkspace: (payload: CreateWorkspaceInput) => Promise<CreateWorkspaceResult>;
  copyWorkspaceStyle: (payload: {
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    targetThreadId?: string;
  }) => void;
  triggerContextHandoff: (threadId: string) => void;
  setAutoHandoff: (threadId: string, enabled: boolean) => boolean;

  installSkill: (source: string) => Promise<boolean>;
  toggleSkill: (name: string, enabled: boolean) => Promise<void>;
  deleteSkill: (name: string) => Promise<void>;
  triggerNodeUpgrade: (hostId: string) => void;
  dismissNodeUpgrade: (hostId: string, targetVersion: string) => void;
  clearNodeUpgradeState: (hostId: string) => void;
  startGenesis: (
    hostId: string,
    payload: {
      mode: GenesisMode;
      prompt: string;
      engine?: EngineKey;
      locale: string;
      basePreset?: GenesisBasePresetInput;
      files?: GenesisPendingFile[];
    },
  ) => Promise<boolean>;
  confirmGenesis: (
    hostId: string,
    payload: {
      genesisId: string;
      name: string;
      role: string;
      engine?: EngineKey;
      workspacePath?: string;
      greeting?: string;
      profile: AgentProfile;
      includeCustomSkill?: boolean;
    },
  ) => boolean;
  cancelGenesis: (hostId: string, genesisId?: string) => void;
  setGenesisMinimized: (hostId: string, minimized: boolean) => void;
  clearGenesisSession: (hostId: string) => void;
  requestGenesisStatus: () => void;
  deleteHost: (hostId: string) => Promise<boolean>;
  approveDraftPlan: (draftId: string, ownerNote?: string) => boolean;
  rejectDraftPlan: (draftId: string, ownerNote?: string) => boolean;
  fetchThreadMessages: (
    fullTid: string,
    opts?: { beforeId?: number; afterId?: number; limit?: number },
  ) => boolean;
  fetchMessageSteps: (fullTid: string, dbId: number) => boolean;
  fetchMessageBody: (fullTid: string, dbId: number) => boolean;
  handleEnvelope: (env: WsEnvelope) => void;
}

export type StoreSet = (
  partial:
    | WorkspaceStore
    | Partial<WorkspaceStore>
    | ((state: WorkspaceStore) => WorkspaceStore | Partial<WorkspaceStore>),
  replace?: false,
) => void;

export type StoreGet = () => WorkspaceStore;
