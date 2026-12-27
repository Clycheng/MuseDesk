import { create } from 'zustand';
import { api } from '@/lib/api';
import {
  blankUsage,
  EMPTY_ARCHIVE_STATS,
  getEngineDisplayName,
  GRADS,
  isBuiltinEngine,
  mapEngineList,
  normalizeAgentProfile,
  normalizeEngineCatalog,
  parseQuotaToUsage,
  toBackendEngineId,
  toUIEngineKey,
} from '@/lib/constants';
import {
  formatMessageWithFileRefs,
  MAX_UPLOAD_FILE_BYTES,
  UPLOAD_CHUNK_BYTES,
  UPLOAD_SINGLE_FRAME_MAX,
} from '@/lib/workspaceFiles';
import {
  compareSemver,
  findUpgradeTarget,
  isUpgradeBusyPhase,
  type NodeUpgradeState,
} from '@/lib/nodeUpgrade';
import {
  fileToChunkBase64,
  GENESIS_CHUNK_BYTES,
  type GenesisPendingFile,
} from '@/lib/genesisDraft';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import { useI18nStore } from '@/lib/i18n';
import { showDesktopNotification } from '@/lib/browserNotifications';
import {
  buildDesensitizedNotification,
  buildReadCursor,
  computeThreadAttention,
  extractRelayMaxTurnsFromWire,
  generateClientMsgId,
  mapDiagnosticsReportFromWire,
  parseNotifyLevel,
  reconcileCommittedUserMessages,
  reconcileReadStateOnHostSync,
  shouldEmitCompletionNotification,
  shouldEnqueueThreadMessage,
  type AttentionKind,
  type NotifyLevel,
  type ReadStateMap,
  type ThreadReadCursor,
} from '@musedesk/core';
import type {
  AdminCreatedAgentRef,
  AdminCreatedGroupRef,
  AdminPlanPreview,
  AdminReceipt,
  Agent,
  AgentProfile,
  ArchivedSession,
  ArchivePreviewMessage,
  ArchivePreviewState,
  ArchiveStats,
  ChatMessage,
  ContextHealth,
  DiffState,
  DocReaderState,
  DownloadsManifest,
  EngineInfo,
  EngineKey,
  GenesisAct,
  GenesisBasePresetInput,
  GenesisCustomSkill,
  GenesisDraft,
  GenesisEvent,
  GenesisFileReport,
  GenesisIdentity,
  GenesisMode,
  GenesisRehearsal,
  GroupWorkflowCreateInput,
  Host,
  HostDiagnosticsState,
  InjectedDocSummary,
  MemoryCitation,
  MemoryStatus,
  RelayCheckpoint,
  RelaySummaryItem,
  MemoryItem,
  MessageWorkflowMeta,
  WorkflowAutoHirePreset,
  WorkflowDeliverable,
  WorkflowGateMode,
  WorkflowState,
  WorkflowStep,
  MemorySlot,
  MessageAttachment,
  PendingAttachment,
  RawQuotaPayload,
  ReferencedLocalFile,
  RelayApprovalPreview,
  RelayMeta,
  RelayReceipt,
  SessionEpoch,
  SharedDoc,
  Skill,
  Thread,
  ThreadMemoryState,
  User,
  WorkLogEntry,
  WorkspaceInfo,
  WsEnvelope,
} from '@/types/musedesk';

const emptyArchiveStats: ArchiveStats = EMPTY_ARCHIVE_STATS;

export interface LocalFSShortcut {
  label: string;
  path: string;
  kind: string;
}

export interface LocalFSEntry {
  name: string;
  path: string;
  isDir: boolean;
  isImage: boolean;
  ext?: string;
  mimeType?: string;
  size: number;
  modTimeMs: number;
}

export interface LocalImageCacheItem {
  dataUrl: string;
  name: string;
  size: number;
  mimeType: string;
  modTimeMs?: number;
}

export interface LocalFSState {
  loading: boolean;
  path: string;
  parentPath: string;
  isGitRepo?: boolean;
  shortcuts: LocalFSShortcut[];
  entries: LocalFSEntry[];
  error: string;
}

export interface UploadLocalFileResult {
  ok: boolean;
  dirPath?: string;
  savedName?: string;
  savedPath?: string;
  renamed?: boolean;
  size?: number;
  modTimeMs?: number;
  error?: string;
}

export interface LocalImageViewerState {
  open: boolean;
  path: string;
  list: Array<{ path: string; name: string; size?: number }>;
  error: string;
}

const emptyLocalFS: LocalFSState = {
  loading: false,
  path: '',
  parentPath: '',
  shortcuts: [],
  entries: [],
  error: '',
};

export interface LocalFileViewerState {
  open: boolean;
  loading: boolean;
  progress?: number;
  path: string;
  name: string;
  ext: string;
  mimeType: string;
  size: number;
  modTimeMs?: number;
  isText: boolean;
  textContent: string;
  dataUrl: string;
  error: string;
}

const pendingFileChunks: Record<
  string,
  { chunks: Array<Uint8Array<ArrayBuffer> | null>; received: number; total: number; mimeType: string }
> = {};

const pendingDirectDownloads = new Map<string, { fileName: string }>();

interface PendingUploadSession {
  resolveResult: (res: UploadLocalFileResult) => void;
  onAck?: (chunkIndex: number, ok: boolean, error?: string) => void;
  timer: number;
}

const pendingUploads = new Map<string, PendingUploadSession>();

function rejectAllPendingUploads(reason: string) {
  for (const [reqId, sess] of pendingUploads.entries()) {
    window.clearTimeout(sess.timer);
    pendingUploads.delete(reqId);
    sess.onAck?.(-1, false, reason);
    sess.resolveResult({ ok: false, error: reason });
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export interface QueuedMessageItem {
  id: string;
  clientMsgId?: string;
  text: string;
  attachmentCount?: number;
  enqueuedAt?: number;
}

const emptyLocalFileViewer: LocalFileViewerState = {
  open: false,
  loading: false,
  path: '',
  name: '',
  ext: '',
  mimeType: '',
  size: 0,
  isText: false,
  textContent: '',
  dataUrl: '',
  error: '',
};

const emptyLocalImageViewer: LocalImageViewerState = {
  open: false,
  path: '',
  list: [],
  error: '',
};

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

interface WorkspaceStore {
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

  boot: () => Promise<void>;
  syncServer: (preferredHostId?: string) => Promise<void>;
  setUser: (user: User | null) => void;
  logout: () => Promise<void>;
  selectHost: (hostId: string) => void;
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
  ) => boolean;
  switchAgentEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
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
  setGroupRelayLimit: (threadId: string, maxTurns: 8 | 15) => void;
  requestHostDiagnostics: (hostId: string) => void;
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
  openInlineFilePreview: (file: { name: string; mimeType?: string; size?: number; textContent?: string; dataUrl: string }) => void;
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
  createWorkspace: (payload: {
    name: string;
    rootPath: string;
    allowedRoots: string[];
    defaultEngine: string;
    gitAuthorName: string;
    gitAuthorEmail: string;
    accentColor: string;
    copyStyleFromWorkspaceId?: string;
  }) => void;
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
  handleEnvelope: (env: WsEnvelope) => void;
}

let flashTimer: number | null = null;
const streamingMsgId: Record<string, string> = {};
const handoffTimers: Record<string, number> = {};
const upgradeFallbackTimers: Record<string, number> = {};
const genesisWatchdogTimers: Record<string, number> = {};

const GENESIS_START_ACK_TIMEOUT_MS = 12_000;
const GENESIS_STAGE_STALL_TIMEOUT_MS = 150_000;

function clearGenesisWatchdog(hostId: string) {
  const existing = genesisWatchdogTimers[hostId];
  if (existing !== undefined) {
    window.clearTimeout(existing);
    delete genesisWatchdogTimers[hostId];
  }
}

function isNodeVersionBelow(version: string | undefined, minMajor: number, minMinor: number, minPatch = 0): boolean {
  if (!version) return false;
  const m = version.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3] ?? '0');
  if (major !== minMajor) return major < minMajor;
  if (minor !== minMinor) return minor < minMinor;
  return patch < minPatch;
}

const NOTIFY_LEVEL_STORAGE_KEY = 'musedesk.notifyLevel';
const COMPLETION_DEBOUNCE_MS = 1800;

const viewerState = {
  visible: typeof document !== 'undefined' ? !document.hidden : true,
  atBottom: true,
};

const completionDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearCompletionTimer(tid: string) {
  const existing = completionDebounceTimers.get(tid);
  if (existing !== undefined) {
    clearTimeout(existing);
    completionDebounceTimers.delete(tid);
  }
}

function clearAllCompletionTimers() {
  for (const timer of completionDebounceTimers.values()) {
    clearTimeout(timer);
  }
  completionDebounceTimers.clear();
}

function safeGetLocalStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetLocalStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage quota or privacy mode errors
  }
}

function readStateStorageKey(userId: string | undefined, hostId: string): string {
  return `musedesk.readState.v1:${userId || 'self-hosted'}:${hostId}`;
}

function loadHostReadState(
  userId: string | undefined,
  hostId: string,
): { map: ReadStateMap; persisted: boolean } {
  if (!hostId) return { map: {}, persisted: false };
  const raw = safeGetLocalStorage(readStateStorageKey(userId, hostId));
  if (raw === null) return { map: {}, persisted: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { map: {}, persisted: false };
    }
    const map: ReadStateMap = {};
    for (const [tid, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const obj = val as Record<string, unknown>;
      const countableCount = Number(obj.countableCount);
      const lastTs = Number(obj.lastTs);
      const updatedAt = Number(obj.updatedAt);
      if (!Number.isFinite(countableCount) || countableCount < 0) continue;
      map[tid] = {
        countableCount: Math.floor(countableCount),
        lastTs: Number.isFinite(lastTs) && lastTs > 0 ? lastTs : 0,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now(),
      };
    }
    return { map, persisted: true };
  } catch {
    return { map: {}, persisted: false };
  }
}

function saveHostReadState(
  userId: string | undefined,
  hostId: string,
  map: ReadStateMap,
): void {
  if (!hostId) return;
  safeSetLocalStorage(readStateStorageKey(userId, hostId), JSON.stringify(map));
}

function shouldPushBrowserNotification(): boolean {
  if (typeof document === 'undefined') return false;
  return document.hidden || !document.hasFocus();
}

function getNotificationLang(): 'zh' | 'en' {
  return useI18nStore.getState().locale === 'zh-CN' ? 'zh' : 'en';
}

function resolveThreadDisplayName(thread: Thread | undefined, agents: Agent[]): string {
  if (!thread) return 'MuseDesk';
  if (thread.type === 'group') return thread.name || 'MuseDesk';
  return agents.find((a) => a.id === thread.agentId)?.name || thread.name || 'MuseDesk';
}
const pendingGenesisUploadAcks = new Map<
  string,
  {
    resolve: (ack: { ok: boolean; error?: string; done?: boolean }) => void;
    timer: number;
  }
>();

function clearPendingGenesisUploadAcks(reason = 'upload cancelled', genesisId?: string) {
  const prefix = genesisId ? `${genesisId}:` : '';
  for (const [key, item] of pendingGenesisUploadAcks.entries()) {
    if (prefix && !key.startsWith(prefix)) continue;
    window.clearTimeout(item.timer);
    item.resolve({ ok: false, error: reason });
    pendingGenesisUploadAcks.delete(key);
  }
}

function clearUpgradeFallbackTimer(hostId?: string) {
  if (!hostId) {
    for (const key of Object.keys(upgradeFallbackTimers)) {
      window.clearTimeout(upgradeFallbackTimers[key]);
      delete upgradeFallbackTimers[key];
    }
    return;
  }
  if (upgradeFallbackTimers[hostId] !== undefined) {
    window.clearTimeout(upgradeFallbackTimers[hostId]);
    delete upgradeFallbackTimers[hostId];
  }
}

function mapWireSkill(raw: unknown): Skill | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = String(r.name || '').trim();
  if (!name) return null;
  const rawSource = String(r.source || '').trim();
  const source =
    rawSource === 'official' || rawSource === 'agent' || rawSource === 'private'
      ? rawSource
      : rawSource || 'private';
  return {
    name,
    displayName: typeof r.displayName === 'string' && r.displayName.trim() ? r.displayName.trim() : undefined,
    displayNameEn: typeof r.displayNameEn === 'string' && r.displayNameEn.trim() ? r.displayNameEn.trim() : undefined,
    description: String(r.description || ''),
    descriptionEn: typeof r.descriptionEn === 'string' && r.descriptionEn.trim() ? r.descriptionEn.trim() : undefined,
    category: typeof r.category === 'string' && r.category.trim() ? r.category.trim() : undefined,
    source,
    version: typeof r.version === 'string' && r.version.trim() ? r.version.trim() : undefined,
    readonly: Boolean(r.readonly) || source === 'official',
    agentId: typeof r.agentId === 'string' && r.agentId.trim() ? r.agentId.trim() : undefined,
    mountedEngines: Array.isArray(r.mountedEngines)
      ? (r.mountedEngines as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      : undefined,
    enabled: r.enabled !== false,
  };
}

function skillTierRank(source?: string): number {
  if (source === 'official') return 0;
  if (source === 'agent') return 1;
  return 2;
}

function mergeSkills(cloudOrPrev: Skill[], hostLocal: Skill[]): Skill[] {
  const byKey = new Map<string, Skill>();
  const hostPrivateNames = new Set<string>();
  const hostOfficialNames = new Set<string>();

  for (const s of hostLocal) {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    const key = `${src}:${s.name.toLowerCase()}`;
    byKey.set(key, { ...s, source: src, readonly: Boolean(s.readonly) || src === 'official' });
    if (src === 'official') hostOfficialNames.add(s.name.toLowerCase());
    if (src === 'private') hostPrivateNames.add(s.name.toLowerCase());
  }

  for (const s of cloudOrPrev) {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    const low = s.name.toLowerCase();
    // Host-reported official skills are always authoritative
    if (src === 'official' && hostOfficialNames.has(low)) continue;
    if (src === 'private' && hostPrivateNames.has(low)) continue;
    const key = `${src}:${low}`;
    if (!byKey.has(key)) {
      byKey.set(key, { ...s, source: src, readonly: Boolean(s.readonly) || src === 'official' });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const ra = skillTierRank(a.source);
    const rb = skillTierRank(b.source);
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });
}

function clearHandoffTimer(threadId?: string) {
  if (!threadId) {
    for (const key of Object.keys(handoffTimers)) {
      window.clearTimeout(handoffTimers[key]);
      delete handoffTimers[key];
    }
    return;
  }
  if (handoffTimers[threadId] !== undefined) {
    window.clearTimeout(handoffTimers[threadId]);
    delete handoffTimers[threadId];
  }
}

function makeDefaultContextHealth(threadId: string): ContextHealth {
  return {
    threadId,
    contextTokens: 0,
    contextWindow: 200_000,
    usedPercent: 0,
    estimated: true,
    epochNum: 1,
    autoHandoff: true,
    softThreshold: 70,
    hardThreshold: 78,
    lockedCount: 0,
    totalMemoryCount: 0,
    compactionRescues: 0,
    updatedAt: Date.now(),
  };
}

function mergeContextHealth(
  rawTid: string,
  prevHealth?: ContextHealth,
  incoming?: Partial<ContextHealth>,
): ContextHealth {
  const merged: ContextHealth = {
    ...makeDefaultContextHealth(rawTid),
    ...(prevHealth ?? {}),
    ...(incoming ?? {}),
    threadId: rawTid,
  };
  if (!merged.softThreshold || merged.softThreshold <= 0) {
    merged.softThreshold =
      prevHealth?.softThreshold && prevHealth.softThreshold > 0 ? prevHealth.softThreshold : 70;
  }
  if (!merged.hardThreshold || merged.hardThreshold <= 0) {
    merged.hardThreshold =
      prevHealth?.hardThreshold && prevHealth.hardThreshold > 0 ? prevHealth.hardThreshold : 78;
  }
  return merged;
}

function buildClearedThreadMemory(rawId: string, prevMem?: ThreadMemoryState): ThreadMemoryState {
  const keptLocked = prevMem ? prevMem.items.filter((it) => it.locked === true) : [];
  return {
    threadId: rawId,
    items: keptLocked,
    epochs: prevMem?.epochs ?? [],
    health: {
      ...makeDefaultContextHealth(rawId),
      autoHandoff: prevMem?.health.autoHandoff ?? true,
      softThreshold:
        prevMem?.health.softThreshold && prevMem.health.softThreshold > 0
          ? prevMem.health.softThreshold
          : 70,
      hardThreshold:
        prevMem?.health.hardThreshold && prevMem.health.hardThreshold > 0
          ? prevMem.health.hardThreshold
          : 78,
      lockedCount: keptLocked.length,
      totalMemoryCount: keptLocked.length,
    },
  };
}

function scopedThreadKey(hostId: string, rawTid: string): string {
  if (!rawTid) return '';
  if (hostId && rawTid.startsWith(`${hostId}:`)) return rawTid;
  return hostId ? `${hostId}:${rawTid}` : rawTid;
}

function stripHostScope(hostId: string, scopedOrRaw: string): string {
  const s = String(scopedOrRaw || '').trim();
  if (!s) return '';
  const prefix = `${hostId}:`;
  return hostId && s.startsWith(prefix) ? s.slice(prefix.length) : s;
}

function mapRelayMetaFromWire(hostId: string, raw: unknown): RelayMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const fromAgentId = String(r.fromAgentId || '').trim();
  const fromAgentName = String(r.fromAgentName || '').trim();
  const fromThreadRaw = String(r.fromThreadId || '').trim();
  if (!fromAgentId && !fromAgentName) return undefined;
  const mode = r.mode === 'handoff' ? 'handoff' : 'notify';
  const artifactPaths = Array.isArray(r.artifactPaths)
    ? r.artifactPaths.map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;
  return {
    fromAgentId: fromAgentId ? `${hostId}:${stripHostScope(hostId, fromAgentId)}` : '',
    fromAgentName: fromAgentName || 'Agent',
    fromThreadId: fromThreadRaw ? scopedThreadKey(hostId, fromThreadRaw) : '',
    mode,
    hopCount: Number(r.hopCount || 1),
    correlationId: String(r.correlationId || ''),
    ...(artifactPaths && artifactPaths.length > 0 ? { artifactPaths } : {}),
  };
}

function mapRelayReceiptFromWire(hostId: string, raw: unknown): RelayReceipt | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const targetThreadRaw = String(r.targetThreadId || '').trim();
  if (!targetThreadRaw) return null;
  const mentionNames = Array.isArray(r.mentionNames)
    ? r.mentionNames.map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;
  return {
    id: String(r.id || `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    targetThreadId: scopedThreadKey(hostId, targetThreadRaw),
    targetName: String(r.targetName || targetThreadRaw),
    targetType: r.targetType === 'group' ? 'group' : 'dm',
    mode: r.mode === 'handoff' ? 'handoff' : 'notify',
    hopCount: Number(r.hopCount || 1),
    correlationId: String(r.correlationId || ''),
    summary: String(r.summary || ''),
    ...(typeof r.artifactCount === 'number' && r.artifactCount > 0 ? { artifactCount: r.artifactCount } : {}),
    ...(mentionNames && mentionNames.length > 0 ? { mentionNames } : {}),
    createdAt: Number(r.createdAt || Date.now()),
  };
}

function mapRelayReceiptsFromWire(hostId: string, raw: unknown): RelayReceipt[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const list = raw
    .map((item) => mapRelayReceiptFromWire(hostId, item))
    .filter((item): item is RelayReceipt => item !== null);
  return list.length > 0 ? list : undefined;
}

function mapAdminPlanPreviewFromWire(raw: unknown): AdminPlanPreview | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const summary = String(r.summary || '').trim();
  const rawAgents = Array.isArray(r.createAgents) ? (r.createAgents as Array<Record<string, unknown>>) : [];
  const rawGroups = Array.isArray(r.createGroups) ? (r.createGroups as Array<Record<string, unknown>>) : [];
  if (!summary && rawAgents.length === 0 && rawGroups.length === 0) return undefined;
  return {
    summary,
    ...(rawAgents.length > 0
      ? {
          createAgents: rawAgents.map((a) => ({
            name: String(a.name || ''),
            role: String(a.role || ''),
            ...(a.engine ? { engine: String(a.engine) } : {}),
            ...(a.engineDisplayName ? { engineDisplayName: String(a.engineDisplayName) } : {}),
            ...(a.permissionMode === 'ask' || a.permissionMode === 'readonly' || a.permissionMode === 'auto'
              ? { permissionMode: a.permissionMode }
              : {}),
            workspaceName: String(a.workspaceName || ''),
            ...(typeof a.isGeneralWorkspace === 'boolean' ? { isGeneralWorkspace: a.isGeneralWorkspace } : {}),
            ...(Array.isArray(a.skillNames)
              ? { skillNames: (a.skillNames as unknown[]).map((s) => String(s || '').trim()).filter(Boolean) }
              : {}),
            ...(a.summary ? { summary: String(a.summary) } : {}),
            ...(typeof a.grad === 'number' ? { grad: a.grad } : {}),
          })),
        }
      : {}),
    ...(rawGroups.length > 0
      ? {
          createGroups: rawGroups.map((g) => ({
            name: String(g.name || ''),
            ...(g.workspaceName ? { workspaceName: String(g.workspaceName) } : {}),
            ...(typeof g.isGeneralWorkspace === 'boolean' ? { isGeneralWorkspace: g.isGeneralWorkspace } : {}),
            hasWorkflow: Boolean(g.hasWorkflow),
            ...(g.gateMode === 'checkpoint' || g.gateMode === 'auto' ? { gateMode: g.gateMode } : {}),
            ...(g.goal ? { goal: String(g.goal) } : {}),
            members: Array.isArray(g.members)
              ? (g.members as Array<Record<string, unknown>>).map((m) => ({
                  name: String(m.name || ''),
                  ...(typeof m.isNew === 'boolean' ? { isNew: m.isNew } : {}),
                  ...(typeof m.isLead === 'boolean' ? { isLead: m.isLead } : {}),
                }))
              : [],
            ...(Array.isArray(g.steps) && g.steps.length > 0
              ? {
                  steps: (g.steps as Array<Record<string, unknown>>).map((st) => ({
                    title: String(st.title || ''),
                    agentName: String(st.agentName || ''),
                    ...(typeof st.isNewAgent === 'boolean' ? { isNewAgent: st.isNewAgent } : {}),
                    ...(typeof st.isReviewStep === 'boolean' ? { isReviewStep: st.isReviewStep } : {}),
                  })),
                }
              : {}),
          })),
        }
      : {}),
  };
}

function mapAdminReceiptFromWire(hostId: string, raw: unknown): AdminReceipt | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  const auditId = String(r.auditId || '').trim();
  if (!id && !auditId) return null;
  const rawAgents = Array.isArray(r.createdAgents) ? (r.createdAgents as Array<Record<string, unknown>>) : [];
  const rawGroups = Array.isArray(r.createdGroups) ? (r.createdGroups as Array<Record<string, unknown>>) : [];
  const createdAgents: AdminCreatedAgentRef[] = rawAgents
    .map((a) => {
      const rawAid = String(a.agentId || '').trim();
      const rawTid = String(a.threadId || '').trim();
      if (!rawAid && !rawTid) return null;
      return {
        ...(a.clientRef ? { clientRef: String(a.clientRef) } : {}),
        agentId: scopeAgentId(hostId, rawAid),
        threadId: scopedThreadKey(hostId, rawTid || `dm-${rawAid}`),
        name: String(a.name || ''),
        role: String(a.role || ''),
        ...(typeof a.grad === 'number' ? { grad: a.grad } : {}),
      };
    })
    .filter((x): x is AdminCreatedAgentRef => x !== null);
  const createdGroups: AdminCreatedGroupRef[] = rawGroups
    .map((g) => {
      const rawTid = String(g.threadId || '').trim();
      if (!rawTid) return null;
      return {
        threadId: scopedThreadKey(hostId, rawTid),
        name: String(g.name || ''),
        hasWorkflow: Boolean(g.hasWorkflow),
        memberCount: Number(g.memberCount || 0),
      };
    })
    .filter((x): x is AdminCreatedGroupRef => x !== null);
  return {
    id: id || `ar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    auditId: auditId || id,
    ...(r.requestId ? { requestId: String(r.requestId) } : {}),
    summary: String(r.summary || ''),
    status: r.status === 'partial_failed' ? 'partial_failed' : 'applied',
    ...(r.errorMessage ? { errorMessage: String(r.errorMessage) } : {}),
    ...(createdAgents.length > 0 ? { createdAgents } : {}),
    ...(createdGroups.length > 0 ? { createdGroups } : {}),
    createdAt: Number(r.createdAt || Date.now()),
  };
}

function mapAdminReceiptsFromWire(hostId: string, raw: unknown): AdminReceipt[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const list = raw
    .map((item) => mapAdminReceiptFromWire(hostId, item))
    .filter((item): item is AdminReceipt => item !== null);
  return list.length > 0 ? list : undefined;
}

function scopeAgentId(hostId: string, rawId: string): string {
  const clean = String(rawId || '').trim();
  if (!clean) return '';
  if (clean.startsWith(`${hostId}:`)) return clean;
  return `${hostId}:${clean}`;
}

function mapWorkflowMetaFromWire(raw: unknown): MessageWorkflowMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const kind = String(r.kind || '');
  if (kind !== 'deliverable' && kind !== 'process' && kind !== 'steer' && kind !== 'review_reject') {
    return undefined;
  }
  return {
    runRound: Number(r.runRound || 1),
    stepId: String(r.stepId || ''),
    stepIndex: Number(r.stepIndex || 0),
    stepTitle: String(r.stepTitle || ''),
    kind,
    ...(typeof r.attempt === 'number' && r.attempt > 0 ? { attempt: r.attempt } : {}),
    ...(r.deliverableId ? { deliverableId: String(r.deliverableId) } : {}),
    ...(r.targetAgentName ? { targetAgentName: String(r.targetAgentName) } : {}),
  };
}

function mapWorkflowFromWire(hostId: string, raw: unknown): WorkflowState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.steps) || r.steps.length === 0) return undefined;

  const steps: WorkflowStep[] = (r.steps as Array<Record<string, unknown>>).map((st, idx) => {
    const deliverables: WorkflowDeliverable[] = Array.isArray(st.deliverables)
      ? (st.deliverables as Array<Record<string, unknown>>).map((d, dIdx) => ({
          id: String(d.id || `deliv_${idx}_${dIdx}`),
          stepId: String(d.stepId || st.stepId || `step_${idx + 1}`),
          stepIndex: typeof d.stepIndex === 'number' ? d.stepIndex : idx,
          agentId: scopeAgentId(hostId, String(d.agentId || st.agentId || '')),
          agentName: String(d.agentName || ''),
          title: String(d.title || st.title || ''),
          summary: String(d.summary || ''),
          content: String(d.content || ''),
          ...(d.filePath ? { filePath: String(d.filePath) } : {}),
          ...(d.fileName ? { fileName: String(d.fileName) } : {}),
          ...(typeof d.fileSize === 'number' && d.fileSize > 0 ? { fileSize: d.fileSize } : {}),
          round: Number(d.round || 1),
          ts: Number(d.ts || Date.now()),
        }))
      : [];
    const statusRaw = String(st.status || 'pending');
    const status: WorkflowStep['status'] =
      statusRaw === 'running' ||
      statusRaw === 'waiting_approval' ||
      statusRaw === 'blocked' ||
      statusRaw === 'done'
        ? statusRaw
        : 'pending';
    return {
      stepId: String(st.stepId || `step_${idx + 1}`),
      title: String(st.title || `Step ${idx + 1}`),
      agentId: scopeAgentId(hostId, String(st.agentId || '')),
      ...(st.presetId ? { presetId: String(st.presetId) } : {}),
      isReviewStep: Boolean(st.isReviewStep),
      ...(typeof st.rejectTargetStepIndex === 'number'
        ? { rejectTargetStepIndex: st.rejectTargetStepIndex }
        : {}),
      status,
      bounceCount: Number(st.bounceCount || 0),
      ...(st.lastRejectReason ? { lastRejectReason: String(st.lastRejectReason) } : {}),
      deliverables,
    };
  });

  const statusRaw = String(r.status || 'idle');
  const status: WorkflowState['status'] =
    statusRaw === 'running' ||
    statusRaw === 'waiting_approval' ||
    statusRaw === 'blocked' ||
    statusRaw === 'completed' ||
    statusRaw === 'cancelled'
      ? statusRaw
      : 'idle';

  return {
    ...(r.templateId ? { templateId: String(r.templateId) } : {}),
    gateMode: r.gateMode === 'auto' ? 'auto' : 'checkpoint',
    status,
    ...(r.goal ? { goal: String(r.goal) } : {}),
    currentStepIndex: Number(r.currentStepIndex || 0),
    maxBounces: Number(r.maxBounces || 2),
    activeRound: Number(r.activeRound || 0),
    ...(r.blockedReason ? { blockedReason: String(r.blockedReason) } : {}),
    ...(r.blockedDraftSummary ? { blockedDraftSummary: String(r.blockedDraftSummary) } : {}),
    steps,
    updatedAt: Number(r.updatedAt || Date.now()),
  };
}

function mapRelayPreviewFromWire(hostId: string, raw: unknown): RelayApprovalPreview | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const targetThreadRaw = String(r.targetThreadId || '').trim();
  if (!targetThreadRaw) return undefined;
  return {
    targetThreadId: scopedThreadKey(hostId, targetThreadRaw),
    targetName: String(r.targetName || targetThreadRaw),
    targetType: r.targetType === 'group' ? 'group' : 'dm',
    ...(r.crossWorkspace ? { crossWorkspace: true } : {}),
    ...(r.targetWorkspaceName ? { targetWorkspaceName: String(r.targetWorkspaceName) } : {}),
    summary: String(r.summary || ''),
    ...(r.fullContent ? { fullContent: String(r.fullContent) } : {}),
    ...(typeof r.artifactCount === 'number' && r.artifactCount > 0 ? { artifactCount: r.artifactCount } : {}),
    ...(r.senderReadonly ? { senderReadonly: true } : {}),
  };
}

function resolveRawThreadId(threads: Thread[], threadId: string): string {
  const t = threads.find((x) => x.id === threadId);
  if (t) return t.rawId || t.id;
  const idx = threadId.indexOf(':');
  return idx >= 0 ? threadId.slice(idx + 1) : threadId;
}

let createGroupTimer: number | null = null;
function clearCreateGroupTimer() {
  if (createGroupTimer !== null) {
    window.clearTimeout(createGroupTimer);
    createGroupTimer = null;
  }
}

const diagnosticsTimers: Record<string, number> = {};
function clearDiagnosticsTimer(hostId?: string) {
  if (!hostId) {
    for (const k of Object.keys(diagnosticsTimers)) {
      window.clearTimeout(diagnosticsTimers[k]);
      delete diagnosticsTimers[k];
    }
    return;
  }
  if (diagnosticsTimers[hostId] !== undefined) {
    window.clearTimeout(diagnosticsTimers[hostId]);
    delete diagnosticsTimers[hostId];
  }
}

function mapRelayCheckpointFromWire(raw: unknown): RelayCheckpoint | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (r.status !== 'paused') return null;
  const summaryItems: RelaySummaryItem[] | undefined = Array.isArray(r.summaryItems)
    ? (r.summaryItems as Array<Record<string, unknown>>)
        .map((it) => ({
          agentId: String(it.agentId || ''),
          agentName: String(it.agentName || ''),
          excerpt: String(it.excerpt || ''),
        }))
        .filter((it) => it.agentName || it.excerpt)
        .slice(0, 5)
    : undefined;
  const pendingAgentNames = Array.isArray(r.pendingAgentNames)
    ? (r.pendingAgentNames as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;
  return {
    status: 'paused',
    roundLimit: Number(r.roundLimit || 8),
    executedTurns: Number(r.executedTurns || 0),
    nextContinueBonus: Number(r.nextContinueBonus || 10),
    ...(pendingAgentNames && pendingAgentNames.length > 0 ? { pendingAgentNames } : {}),
    ...(summaryItems && summaryItems.length > 0 ? { summaryItems } : {}),
    pausedAt: Number(r.pausedAt || Date.now()),
  };
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  initialized: true,
  booted: false,
  user: null,
  hosts: [],
  activeHostId: '',
  agents: [],
  threads: [],
  activeThreadId: null,
  pendingSelectThreadId: null,
  skills: [],
  downloadsManifest: null,
  nodeUpgrades: {},
  dismissedUpgrades: {},
  genesisByHost: {},
  flashText: null,
  diff: { loading: false, branch: '', changedFiles: [], diffText: '' },
  wsStatus: 'idle',
  probingEngines: false,
  creatingAgent: false,
  creatingGroup: false,
  createGroupError: null,

  workspaces: [],
  selectedWorkspaceId: 'all',
  archiveStats: emptyArchiveStats,
  archiveSessions: [],
  archiveLoading: false,
  archivePreview: { loading: false, sessionId: '', session: null, messages: [] },
  adoptingSessionId: null,
  sharedDocs: [],
  docReader: { loading: false, docId: '', doc: null, content: '' },
  attachmentCache: {},
  attachmentTextCache: {},
  attachmentLoading: {},
  localFS: emptyLocalFS,
  localImageCache: {},
  localImageLoading: {},
  localImageViewer: emptyLocalImageViewer,
  localFileViewer: emptyLocalFileViewer,
  queuedMessages: {},
  threadMemories: {},
  handoffLoading: {},
  readState: {},
  readStateHydratedHostKey: null,
  notifyLevel: parseNotifyLevel(safeGetLocalStorage(NOTIFY_LEVEL_STORAGE_KEY)),
  pendingJump: null,
  hostDiagnosticsByHostId: {},

  flash: (text) => {
    set({ flashText: text });
    if (flashTimer !== null) window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => set({ flashText: null }), 2600);
  },

  boot: async () => {
    try {
      const h = await api.health();
      if (h.ok) set({ initialized: Boolean(h.data.initialized) });
      await get().syncServer();
    } finally {
      set({ booted: true });
    }
  },

  setUser: (user) => {
    if (user?.id !== get().user?.id) {
      clearAllCompletionTimers();
      set({ user, readState: {}, readStateHydratedHostKey: null, pendingJump: null });
      return;
    }
    set({ user });
  },

  syncServer: async (preferredHostId) => {
    const identity = await api.checkSession();
    if (!identity) {
      hostWS.disconnect();
      clearHandoffTimer();
      clearCreateGroupTimer();
      clearAllCompletionTimers();
      set({
        user: null,
        hosts: [],
        activeHostId: '',
        agents: [],
        threads: [],
        readState: {},
        readStateHydratedHostKey: null,
        pendingJump: null,
        activeThreadId: null,
        pendingSelectThreadId: null,
        creatingGroup: false,
        createGroupError: null,
        skills: [],
        workspaces: [],
        archiveStats: emptyArchiveStats,
        archiveSessions: [],
        sharedDocs: [],
        threadMemories: {},
        handoffLoading: {},
      });
      return;
    }

    const [skRes, hostRes, manifestRes] = await Promise.all([
      api.listSkills(),
      api.listHosts(),
      api.getDownloadsManifest().catch(() => ({ ok: false, status: 0, data: {} as DownloadsManifest })),
    ]);
    const cloudSkills: Skill[] = skRes.ok && Array.isArray(skRes.data.skills)
      ? skRes.data.skills.map((s) => ({
          name: s.name,
          displayName: s.displayName,
          displayNameEn: s.displayNameEn,
          category: s.category,
          source: s.source || 'private',
          version: s.version,
          readonly: s.readonly,
          description: s.description || (s.source ? `来自 ${s.source}` : ''),
          descriptionEn: s.descriptionEn,
          enabled: s.enabled !== false,
        }))
      : [];
    const existingLocalSkills = get().skills.filter((s) => s.source === 'official' || s.source === 'agent' || Boolean(s.mountedEngines));
    const skills = existingLocalSkills.length > 0 ? mergeSkills(cloudSkills, existingLocalSkills) : cloudSkills;
    const nextManifest: DownloadsManifest | null =
      manifestRes.ok &&
      manifestRes.data &&
      typeof manifestRes.data.version === 'string' &&
      Array.isArray(manifestRes.data.files)
        ? manifestRes.data
        : get().downloadsManifest;

    const prevMap = new Map(get().hosts.map((h) => [h.id, h]));
    const hosts: Host[] = hostRes.ok && Array.isArray(hostRes.data.hosts)
      ? hostRes.data.hosts.map((rh) => {
          const old = prevMap.get(rh.id);
          return {
            id: rh.id,
            name: rh.name,
            kind: rh.kind || 'mac',
            os: rh.os || '',
            arch: rh.arch || '',
            status: rh.status || 'offline',
            nodeVersion: rh.nodeVersion || old?.nodeVersion,
            engines: mapEngineList(rh.engines),
            engineCatalog: normalizeEngineCatalog(rh.engines),
            usage: old ? old.usage : blankUsage(),
          };
        })
      : [];

    if (hosts.length === 0) {
      hostWS.disconnect();
      clearCreateGroupTimer();
      set({
        user: identity,
        skills,
        downloadsManifest: nextManifest,
        hosts: [],
        activeHostId: '',
        agents: [],
        threads: [],
        activeThreadId: null,
        creatingGroup: false,
        createGroupError: null,
      });
      return;
    }

    const curHost = get().activeHostId;
    const nextHostId =
      preferredHostId && hosts.some((h) => h.id === preferredHostId)
        ? preferredHostId
        : hosts.some((h) => h.id === curHost)
          ? curHost
          : hosts[0].id;

    set({ user: identity, skills, downloadsManifest: nextManifest, hosts, activeHostId: nextHostId });

    if (hostWS.currentHostId() !== nextHostId) {
      set({ probingEngines: true });
      hostWS.connect(
        nextHostId,
        (env) => get().handleEnvelope(env),
        (status) => {
          if (status !== 'connected') {
            rejectAllPendingUploads('主机连接已断开，上传中断，请重连后重试');
            if (get().creatingGroup) {
              clearCreateGroupTimer();
              const isZh = useI18nStore.getState().locale === 'zh-CN';
              set({
                wsStatus: status,
                creatingGroup: false,
                createGroupError: isZh
                  ? '电脑连接已断开，建群未完成，请重连后重试'
                  : 'Connection lost while creating group. Reconnect and try again.',
              });
              return;
            }
          }
          set({ wsStatus: status });
        },
      );
    }
  },

  logout: async () => {
    await api.logout();
    hostWS.disconnect();
    clearHandoffTimer();
    clearUpgradeFallbackTimer();
    clearCreateGroupTimer();
    clearAllCompletionTimers();
    rejectAllPendingUploads('会话已退出，上传取消');
    set({
      user: null,
      hosts: [],
      activeHostId: '',
      agents: [],
      threads: [],
      activeThreadId: null,
      pendingSelectThreadId: null,
      skills: [],
      nodeUpgrades: {},
      dismissedUpgrades: {},
      wsStatus: 'idle',
      probingEngines: false,
      creatingAgent: false,
      creatingGroup: false,
      createGroupError: null,
      workspaces: [],
      selectedWorkspaceId: 'all',
      archiveStats: emptyArchiveStats,
      archiveSessions: [],
      sharedDocs: [],
      threadMemories: {},
      handoffLoading: {},
      readState: {},
      readStateHydratedHostKey: null,
      pendingJump: null,
    });
  },

  selectHost: (hostId) => {
    clearHandoffTimer();
    clearCreateGroupTimer();
    clearAllCompletionTimers();
    rejectAllPendingUploads('已切换主机，上传取消');
    if (!hostId) {
      hostWS.disconnect();
      set({
        activeHostId: '',
        activeThreadId: null,
        wsStatus: 'idle',
        probingEngines: false,
        creatingGroup: false,
        createGroupError: null,
        workspaces: [],
        archiveStats: emptyArchiveStats,
        archiveSessions: [],
        sharedDocs: [],
        threadMemories: {},
        handoffLoading: {},
        readState: {},
        readStateHydratedHostKey: null,
        pendingJump: null,
      });
      return;
    }
    const { threads, hosts, user } = get();
    const loadedRead = loadHostReadState(user?.id, hostId);
    const first =
      threads.find((t) => t.type === 'group' && t.hostId === hostId) ??
      threads.find((t) => t.hostId === hostId) ??
      null;
    set({
      activeHostId: hostId,
      activeThreadId: first ? first.id : null,
      pendingSelectThreadId: null,
      probingEngines: true,
      creatingGroup: false,
      createGroupError: null,
      selectedWorkspaceId: 'all',
      workspaces: [],
      archiveStats: emptyArchiveStats,
      archiveSessions: [],
      sharedDocs: [],
      threadMemories: {},
      handoffLoading: {},
      readState: loadedRead.map,
      readStateHydratedHostKey: null,
      pendingJump: null,
    });
    hostWS.connect(
      hostId,
      (env) => get().handleEnvelope(env),
      (status) => {
        if (status !== 'connected') {
          rejectAllPendingUploads('主机连接已断开，上传中断，请重连后重试');
          if (get().creatingGroup) {
            clearCreateGroupTimer();
            const isZh = useI18nStore.getState().locale === 'zh-CN';
            set({
              wsStatus: status,
              creatingGroup: false,
              createGroupError: isZh
                ? '电脑连接已断开，建群未完成，请重连后重试'
                : 'Connection lost while creating group. Reconnect and try again.',
            });
            return;
          }
        }
        set({ wsStatus: status });
      },
    );
    const h = hosts.find((x) => x.id === hostId);
    if (h) get().flash(`已切换到 ${h.name}`);
  },

  selectThread: (threadId) => {
    set({ activeThreadId: threadId });
    if (threadId && get().wsStatus === 'connected') {
      get().fetchThreadMemory(threadId);
    }
  },
  selectWorkspace: (wsId) => set({ selectedWorkspaceId: wsId || 'all' }),

  setNotifyLevel: (level) => {
    const normalized = parseNotifyLevel(level);
    safeSetLocalStorage(NOTIFY_LEVEL_STORAGE_KEY, normalized);
    set({ notifyLevel: normalized });
  },

  markThreadRead: (threadId) => {
    if (!threadId) return;
    const { threads, readState, user, activeHostId } = get();
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return;
    const cursor: ThreadReadCursor = buildReadCursor(thread);
    const prev = readState[threadId];
    if (prev && prev.countableCount === cursor.countableCount && prev.lastTs === cursor.lastTs) {
      return;
    }
    const nextMap: ReadStateMap = { ...readState, [threadId]: cursor };
    set({ readState: nextMap });
    saveHostReadState(user?.id, thread.hostId || activeHostId, nextMap);
  },

  markThreadsRead: (threadIds) => {
    const { threads, activeHostId, user, readState } = get();
    if (!activeHostId || threadIds.length === 0) return 0;
    const targetSet = new Set(threadIds);
    const now = Date.now();
    const nextMap: ReadStateMap = { ...readState };
    let clearedCount = 0;
    for (const t of threads) {
      if (t.hostId !== activeHostId || !targetSet.has(t.id)) continue;
      const cursor = buildReadCursor(t, now);
      const prev = nextMap[t.id];
      if (!prev || prev.countableCount !== cursor.countableCount || prev.lastTs !== cursor.lastTs) {
        nextMap[t.id] = cursor;
        clearedCount += 1;
      }
    }
    if (clearedCount === 0) return 0;
    set({ readState: nextMap });
    saveHostReadState(user?.id, activeHostId, nextMap);
    return clearedCount;
  },

  markAllThreadsRead: () => {
    const { threads, activeHostId, user, readState } = get();
    if (!activeHostId) return;
    const now = Date.now();
    const nextMap: ReadStateMap = { ...readState };
    let changed = false;
    for (const t of threads) {
      if (t.hostId !== activeHostId) continue;
      const cursor = buildReadCursor(t, now);
      const prev = nextMap[t.id];
      if (!prev || prev.countableCount !== cursor.countableCount || prev.lastTs !== cursor.lastTs) {
        nextMap[t.id] = cursor;
        changed = true;
      }
    }
    if (!changed) return;
    set({ readState: nextMap });
    saveHostReadState(user?.id, activeHostId, nextMap);
  },

  setViewerReadingState: (visible, atBottom) => {
    viewerState.visible = visible;
    viewerState.atBottom = atBottom;
  },

  requestJumpToThread: (threadId, kind) => {
    if (!threadId) return;
    set({ pendingJump: { threadId, kind, nonce: Date.now() + Math.random() } });
  },

  clearPendingJump: () => set({ pendingJump: null }),

  sendMessage: (text, options) => {
    const trimmed = text.trim();
    const attachments = options?.attachments ?? [];
    const citedSessionIds = options?.citedSessionIds ?? [];
    const referencedFiles = options?.referencedFiles ?? [];
    if (!trimmed && attachments.length === 0 && referencedFiles.length === 0) return;
    const { activeThreadId, threads } = get();
    const t = threads.find((x) => x.id === activeThreadId);
    if (!t) return;

    const displayText =
      referencedFiles.length > 0
        ? formatMessageWithFileRefs(trimmed, referencedFiles)
        : trimmed || '请查看我发送的截图/附件并处理。';
    const uiAtts: MessageAttachment[] = attachments.map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      size: a.size,
      previewUrl: a.previewUrl,
    }));
    const now = Date.now();
    const clientMsgId = generateClientMsgId(now);
    const userMsg: ChatMessage = {
      id: `u_${now}`,
      from: 'user',
      text: displayText,
      clientMsgId,
      ts: now,
      ...(uiAtts.length > 0 ? { attachments: uiAtts } : {}),
    };
    const payload: Record<string, unknown> = {
      threadId: t.rawId || t.id,
      text: displayText,
      clientMsgId,
    };
    if (attachments.length > 0) {
      payload.attachments = attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        dataBase64: a.dataBase64,
      }));
    }
    if (citedSessionIds.length > 0) {
      payload.citedSessionIds = citedSessionIds;
    }
    const sent = hostWS.send('thread.send', t.rawId || t.id, '', payload);
    const prevQ = get().queuedMessages[t.id] || [];
    const isBusy = shouldEnqueueThreadMessage(t, prevQ.length);

    if (sent && isBusy) {
      const optItem: QueuedMessageItem = {
        id: `opt_${now}_${Math.random().toString(36).slice(2, 6)}`,
        clientMsgId,
        text: displayText,
        attachmentCount: attachments.length || undefined,
        enqueuedAt: now,
      };
      set({
        queuedMessages: {
          ...get().queuedMessages,
          [t.id]: [...prevQ, optItem],
        },
      });
      return;
    }

    const extra: ChatMessage[] = sent
      ? []
      : [{ id: `sys_${Date.now()}`, from: 'system', text: '主机当前未在线，连接恢复后请重试。' }];

    set({
      threads: threads.map((x) =>
        x.id === t.id ? { ...x, messages: [...x.messages, userMsg, ...extra] } : x,
      ),
    });
    get().markThreadRead(t.id);
  },

  removeQueuedMessage: (threadId, messageId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    hostWS.send('queue.remove', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
      messageId,
    });
    const cur = get().queuedMessages[threadId] || [];
    set({
      queuedMessages: {
        ...get().queuedMessages,
        [threadId]: cur.filter((x) => x.id !== messageId),
      },
    });
  },

  clearThreadQueue: (threadId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    hostWS.send('queue.clear', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
    });
    set({
      queuedMessages: {
        ...get().queuedMessages,
        [threadId]: [],
      },
    });
  },

  steerThreadNow: (threadId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    hostWS.send('queue.steerNow', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
    });
    get().flash('已中断当前轮，正在合并执行排队消息…');
  },

  answerPermission: (threadId, msgIndex, allow, trustTarget = false) => {
    const t = get().threads.find((x) => x.id === threadId);
    const msg = t?.messages[msgIndex];
    if (!t || !msg?.approval) return;
    const isRelayHandoff = msg.approval.kind === 'relay_handoff';
    const isAdminPlan = msg.approval.kind === 'platform_admin_plan';
    const preview = msg.approval.relayPreview;
    const effectiveTrust = Boolean(allow && trustTarget && isRelayHandoff && !preview?.senderReadonly);
    hostWS.send('permission.answer', t.rawId || t.id, '', {
      requestId: msg.approval.reqId,
      allow,
      ...(effectiveTrust ? { trustTarget: true } : {}),
    });
    if (isAdminPlan) {
      // Keep approval.done=false while PlatformAdminPlanCard shows anti-double-click submitting state;
      // backend broadcasts permission.resolved (or turn.completed) once batch execution settles.
      return;
    }
    const targetAgentId = msg.from !== 'user' && msg.from !== 'system' && msg.from !== 'relay' ? msg.from : t.agentId;
    set({
      agents: get().agents.map((a) => {
        if (a.id !== targetAgentId) return a;
        const nextStatus = a.status === 'waiting' ? 'working' : a.status;
        if (effectiveTrust && preview?.targetThreadId && a.permissionMode !== 'readonly') {
          const prevTrusted = a.trustedRelayTargets ?? [];
          const nextTrusted = prevTrusted.includes(preview.targetThreadId)
            ? prevTrusted
            : [...prevTrusted, preview.targetThreadId];
          return { ...a, status: nextStatus, trustedRelayTargets: nextTrusted };
        }
        return nextStatus !== a.status ? { ...a, status: nextStatus } : a;
      }),
      threads: get().threads.map((x) =>
        x.id === threadId
          ? {
              ...x,
              messages: x.messages.map((m, i) =>
                i === msgIndex && m.approval ? { ...m, approval: { ...m.approval, done: true } } : m,
              ),
            }
          : x,
      ),
    });
    const isZh = useI18nStore.getState().locale === 'zh-CN';
    if (isRelayHandoff) {
      const tName = preview?.targetName || msg.approval.cmd;
      if (allow && effectiveTrust) {
        get().flash(
          isZh
            ? `已确认转交，并将「${tName}」加入常用搭档`
            : `Approved handoff and added "${tName}" to trusted partners`,
        );
      } else if (allow) {
        get().flash(isZh ? `已确认转交至「${tName}」` : `Approved handoff to "${tName}"`);
      } else {
        get().flash(isZh ? '已拒绝本次转交' : 'Declined task handoff');
      }
      return;
    }
    get().flash(allow ? `已允许执行 ${msg.approval.cmd}` : '已拒绝执行');
  },

  createAgent: (name, role, engine, workspacePath, profile, greeting) => {
    const normalizedProfile = normalizeAgentProfile(profile);
    const cleanGreeting = typeof greeting === 'string' ? greeting.trim() : '';
    const ok = hostWS.send('agent.create', '', '', {
      name,
      role,
      engine: toBackendEngineId(engine) || 'antigravity',
      ...(workspacePath ? { workspacePath } : {}),
      ...(normalizedProfile ? { profile: normalizedProfile } : {}),
      ...(cleanGreeting ? { greeting: cleanGreeting } : {}),
    });
    if (!ok) {
      get().flash('主机当前未在线，无法创建员工');
      return false;
    }
    set({ creatingAgent: true });
    window.setTimeout(() => {
      if (get().creatingAgent) set({ creatingAgent: false });
    }, 8000);
    get().flash(`正在准备 ${name}…`);
    return true;
  },

  switchAgentEngine: (threadId, agentId, engine) => {
    const a = get().agents.find((x) => x.id === agentId);
    const t = get().threads.find((x) => x.id === threadId);
    if (!a || !t || a.engine === engine) return;
    const host = get().hosts.find((h) => h.id === a.hostId) ?? null;
    const displayName = getEngineDisplayName(host, engine);
    hostWS.send('agent.switchEngine', t.rawId || t.id, a.rawId, {
      agentId: a.rawId,
      engine: toBackendEngineId(engine) || 'antigravity',
    });
    set({
      agents: get().agents.map((x) => (x.id === agentId ? { ...x, engine } : x)),
      threads: get().threads.map((x) =>
        x.id === threadId
          ? {
              ...x,
              messages: [
                ...x.messages,
                { id: `sys_${Date.now()}`, from: 'system', text: `${a.name} 换成了 ${displayName}，历史上下文与共享文档已保留` },
              ],
            }
          : x,
      ),
    });
    get().flash(`${a.name} 换成了 ${displayName}`);
  },

  setAgentPermission: (agentId, mode) => {
    const a = get().agents.find((x) => x.id === agentId);
    if (!a) return;
    hostWS.send('agent.setPermission', '', a.rawId, { agentId: a.rawId, permissionMode: mode });
    set({
      agents: get().agents.map((x) => (x.id === agentId ? { ...x, permissionMode: mode } : x)),
    });
    get().flash(
      mode === 'auto'
        ? `${a.name} 已切为自动执行（免审批）`
        : mode === 'readonly'
          ? `${a.name} 已切为只读模式`
          : `${a.name} 已切为手动审批`,
    );
  },

  setAgentWorkspace: (agentId, workspacePath) => {
    const a = get().agents.find((x) => x.id === agentId);
    const trimmed = workspacePath.trim();
    if (!a || !trimmed) return;
    hostWS.send('agent.setWorkspace', '', a.rawId, { agentId: a.rawId, workspacePath: trimmed });
    set({
      agents: get().agents.map((x) => (x.id === agentId ? { ...x, workspace: trimmed } : x)),
      threads: get().threads.map((t) => (t.agentId === agentId ? { ...t, workspace: trimmed } : t)),
    });
    get().flash(`已将 ${a.name} 的工作目录切换到 ${trimmed}`);
  },

  setAgentPlatformAdmin: (agentId, enabled, uiMode = 'geek') => {
    const a = get().agents.find((x) => x.id === agentId);
    if (!a) return;
    hostWS.send('agent.setPlatformAdmin', '', a.rawId, { agentId: a.rawId, enabled });
    set({
      agents: get().agents.map((x) => {
        if (x.hostId !== a.hostId) return x;
        if (x.id === agentId) return { ...x, isPlatformAdmin: enabled };
        if (enabled && x.isPlatformAdmin) return { ...x, isPlatformAdmin: false };
        return x;
      }),
    });
    if (!enabled) {
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      const isSimple = uiMode === 'simple';
      get().flash(
        isZh
          ? isSimple
            ? `已收回「${a.name}」的平台总管权限`
            : `已收回「${a.name}」的平台秘书权限`
          : isSimple
            ? `Platform Manager revoked from "${a.name}"`
            : `Platform Secretary revoked from "${a.name}"`,
      );
    }
  },

  updateAgentProfile: (
    agentId,
    name,
    role,
    profile,
    includeProfile = false,
    trustedRelayTargets,
    includeTrustedRelayTargets = false,
  ) => {
    const a = get().agents.find((x) => x.id === agentId);
    const cleanName = name.trim();
    const cleanRole = role.trim();
    if (!a || (!cleanName && !cleanRole && !includeProfile && !includeTrustedRelayTargets)) return;
    const normalizedProfile = includeProfile ? normalizeAgentProfile(profile) : undefined;
    const selfRawDM = `dm-${a.rawId}`;
    const nextRawTrusted = includeTrustedRelayTargets
      ? Array.from(
          new Set(
            (trustedRelayTargets ?? [])
              .map((tid) => stripHostScope(a.hostId, tid))
              .filter((tid) => tid !== '' && tid !== selfRawDM),
          ),
        )
      : undefined;
    const nextScopedTrusted = nextRawTrusted
      ? nextRawTrusted.map((rawTid) => scopedThreadKey(a.hostId, rawTid))
      : undefined;
    const payload: Record<string, unknown> = {
      agentId: a.rawId,
      name: cleanName || a.name,
      role: cleanRole || a.role,
    };
    if (includeProfile) {
      payload.profile = normalizedProfile ?? null;
    }
    if (includeTrustedRelayTargets && nextRawTrusted) {
      payload.trustedRelayTargets = nextRawTrusted;
    }
    hostWS.send('agent.update', '', a.rawId, payload);
    set({
      agents: get().agents.map((x) =>
        x.id === agentId
          ? {
              ...x,
              name: cleanName || x.name,
              role: cleanRole || x.role,
              ...(includeProfile ? { profile: normalizedProfile } : {}),
              ...(includeTrustedRelayTargets ? { trustedRelayTargets: nextScopedTrusted } : {}),
            }
          : x,
      ),
    });
    get().flash(`已更新 ${cleanName || a.name} 的信息`);
  },

  deleteAgent: (agentId) => {
    const a = get().agents.find((x) => x.id === agentId);
    if (!a) return;
    hostWS.send('agent.delete', '', a.rawId, { agentId: a.rawId });
    const remainingAgents = get().agents.filter((x) => x.id !== agentId);
    const remainingThreads = get()
      .threads.filter((t) => !(t.type === 'dm' && t.agentId === agentId))
      .map((t) => (t.type === 'group' ? { ...t, members: t.members.filter((m) => m !== agentId) } : t));
    const curActive = get().activeThreadId;
    const stillExists = remainingThreads.some((t) => t.id === curActive);
    set({
      agents: remainingAgents,
      threads: remainingThreads,
      activeThreadId: stillExists ? curActive : remainingThreads.find((t) => t.hostId === a.hostId)?.id ?? null,
    });
    get().flash(`已删除 ${a.name}`);
  },

  deleteGroup: (threadId) => {
    const t = get().threads.find((x) => x.id === threadId && x.type === 'group');
    if (!t) return;
    hostWS.send('group.delete', t.rawId || t.id, '', { threadId: t.rawId || t.id });
    const remainingThreads = get().threads.filter((x) => x.id !== threadId);
    set({
      threads: remainingThreads,
      activeThreadId:
        get().activeThreadId === threadId
          ? remainingThreads.find((x) => x.hostId === t.hostId)?.id ?? null
          : get().activeThreadId,
    });
    get().flash(`已解散群聊「${t.name}」`);
  },

  clearThread: (threadId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    const rawId = t.rawId || t.id;
    const sent = hostWS.send('thread.clear', rawId, '', { threadId: rawId });
    if (!sent) {
      get().flash('主机当前未在线，无法清空对话记录');
      return;
    }
    const prevMem = get().threadMemories[threadId];
    const nextMemories: Record<string, ThreadMemoryState> = {
      ...get().threadMemories,
      [threadId]: buildClearedThreadMemory(rawId, prevMem),
    };
    set({
      threads: get().threads.map((x) =>
        x.id === threadId
          ? {
              ...x,
              typing: [],
              messages: [{ id: `sys_${Date.now()}`, from: 'system', text: '对话记录已清空，开启全新话题。' }],
            }
          : x,
      ),
      threadMemories: nextMemories,
    });
    get().fetchThreadMemory(threadId);
    get().flash('已清空对话记录');
  },

  interruptThread: (threadId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    hostWS.send('turn.interrupt', t.rawId || t.id, '', { threadId: t.rawId || t.id });
    const affected = new Set<string>([t.agentId, ...t.members, ...t.typing].filter(Boolean));
    for (const k of Object.keys(streamingMsgId)) {
      if (k.startsWith(`${threadId}:`)) delete streamingMsgId[k];
    }
    set({
      agents: get().agents.map((a) => (affected.has(a.id) ? { ...a, status: 'idle' } : a)),
      threads: get().threads.map((x) =>
        x.id === threadId
          ? {
              ...x,
              typing: [],
              messages: x.messages.map((m) => {
                const needFinishStream = Boolean(m.streaming);
                const needCloseApproval = Boolean(m.approval && !m.approval.done);
                if (!needFinishStream && !needCloseApproval) return m;
                return {
                  ...m,
                  ...(needFinishStream
                    ? {
                        streaming: false,
                        workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                      }
                    : {}),
                  ...(needCloseApproval && m.approval ? { approval: { ...m.approval, done: true } } : {}),
                };
              }),
            }
          : x,
      ),
    });
    get().flash('已发送中断指令');
  },

  clearCreateGroupError: () => set({ createGroupError: null }),

  createGroup: (name, memberRawIds, leadRawId, workspacePath, workflow, autoHirePresets) => {
    const isZh = useI18nStore.getState().locale === 'zh-CN';
    clearCreateGroupTimer();
    set({ createGroupError: null });
    const ok = hostWS.send('group.create', '', '', {
      name,
      members: memberRawIds,
      leadAgentId: leadRawId,
      ...(workspacePath ? { workspacePath } : {}),
      ...(workflow ? { workflow } : {}),
      ...(autoHirePresets && autoHirePresets.length > 0 ? { autoHirePresets } : {}),
    });
    if (!ok) {
      const msg = isZh ? '电脑当前未在线，无法创建项目群' : 'Computer is offline. Cannot create group.';
      set({ creatingGroup: false, createGroupError: msg });
      get().flash(msg);
      return false;
    }
    set({ creatingGroup: true, createGroupError: null });
    createGroupTimer = window.setTimeout(() => {
      createGroupTimer = null;
      if (get().creatingGroup) {
        const curZh = useI18nStore.getState().locale === 'zh-CN';
        set({
          creatingGroup: false,
          createGroupError: curZh
            ? '建群请求超时，请检查电脑连接后重试'
            : 'Group creation timed out. Check your computer connection and try again.',
        });
      }
    }, 8000);
    get().flash(workflow ? (isZh ? '正在组建项目群…' : 'Creating project group…') : isZh ? '正在创建群聊…' : 'Creating group…');
    return true;
  },

  setWorkflowGateMode: (threadId, gateMode) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t || !t.workflow) return;
    set({
      threads: get().threads.map((x) =>
        x.id === threadId && x.workflow
          ? { ...x, workflow: { ...x.workflow, gateMode, updatedAt: Date.now() } }
          : x,
      ),
    });
    hostWS.send('workflow.setGateMode', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
      gateMode,
    });
  },

  sendWorkflowAction: (threadId, action) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t || !t.workflow) return;
    hostWS.send('workflow.action', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
      action,
    });
  },

  sendRelayCheckpointAction: (threadId, action) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    const ok = hostWS.send('relay.checkpoint.action', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
      action,
    });
    if (!ok) {
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      get().flash(isZh ? '当前主机离线，恢复连接后可继续或结束。' : 'Host is offline. Reconnect to continue or stop.');
    }
  },

  setGroupRelayLimit: (threadId, maxTurns) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t || t.type !== 'group' || t.workflow) return;
    const ok = hostWS.send('group.setRelayLimit', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
      maxTurns,
    });
    const isZh = useI18nStore.getState().locale === 'zh-CN';
    if (!ok) {
      get().flash(
        isZh
          ? '主机当前离线，恢复在线后可调整协作轮次上限。'
          : 'Host is offline. Reconnect to change the relay turn limit.',
      );
      return;
    }
    set({
      threads: get().threads.map((x) => (x.id === threadId ? { ...x, relayMaxTurns: maxTurns } : x)),
    });
    get().flash(
      maxTurns === 15
        ? isZh
          ? '已设为深度讨论（15 轮暂停确认）'
          : 'Set to Deep Discussion (pause at 15 turns)'
        : isZh
          ? '已设为普通协作（8 轮暂停确认）'
          : 'Set to Standard (pause at 8 turns)',
    );
  },

  requestHostDiagnostics: (hostId) => {
    const host = get().hosts.find((h) => h.id === hostId);
    if (!host || host.status !== 'online') return;
    clearDiagnosticsTimer(hostId);
    const prev = get().hostDiagnosticsByHostId[hostId];
    set({
      hostDiagnosticsByHostId: {
        ...get().hostDiagnosticsByHostId,
        [hostId]: {
          ...prev,
          status: 'loading',
          error: undefined,
        },
      },
    });
    const ok = hostWS.send('host.diagnostics', '', '', {});
    if (!ok) {
      set({
        hostDiagnosticsByHostId: {
          ...get().hostDiagnosticsByHostId,
          [hostId]: {
            ...prev,
            status: 'error',
            error: 'host_offline',
            updatedAt: Date.now(),
          },
        },
      });
      return;
    }
    diagnosticsTimers[hostId] = window.setTimeout(() => {
      delete diagnosticsTimers[hostId];
      const cur = get().hostDiagnosticsByHostId[hostId];
      if (!cur || cur.status !== 'loading') return;
      set({
        hostDiagnosticsByHostId: {
          ...get().hostDiagnosticsByHostId,
          [hostId]: {
            ...cur,
            status: 'error',
            error: 'timeout',
            updatedAt: Date.now(),
          },
        },
      });
    }, 10_000);
  },

  updateGroup: (threadId, action, agentRawId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    hostWS.send('group.update', t.rawId || t.id, '', {
      threadId: t.rawId || t.id,
      action,
      agentId: agentRawId,
    });
    get().flash(action === 'add' ? '已邀请成员进群' : action === 'remove' ? '已移出群聊' : '已更换组长');
  },

  requestDiff: (threadId) => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    set({ diff: { loading: true, threadId: t.id, branch: '', changedFiles: [], diffText: '' } });
    hostWS.send('workspace.diff', t.rawId || t.id, '', {});
  },

  commitWorkspace: (threadId, message = 'chore: commit from MuseDesk') => {
    const t = get().threads.find((x) => x.id === threadId);
    if (!t) return;
    hostWS.send('workspace.commit', t.rawId || t.id, '', { message });
  },

  refreshQuotas: () => {
    set({ probingEngines: true });
    hostWS.send('quota.refresh', '', '', {});
    get().flash('正在检测三个终端并刷新额度…');
    window.setTimeout(() => {
      if (get().probingEngines) set({ probingEngines: false });
    }, 28000);
  },

  scanArchive: () => {
    set({ archiveLoading: true });
    const ok = hostWS.send('archive.scan', '', '', {});
    if (!ok) {
      set({ archiveLoading: false });
      get().flash('主机当前未在线，无法扫描');
      return;
    }
    get().flash('正在扫描本机三端会话与共享文档…');
  },

  listArchive: (workspaceId = 'all', engine = 'all', query = '') => {
    set({ archiveLoading: true });
    const ok = hostWS.send('archive.list', '', '', { workspaceId, engine, query });
    if (!ok) set({ archiveLoading: false });
  },

  previewSession: (sessionId) => {
    set({ archivePreview: { loading: true, sessionId, session: null, messages: [] } });
    hostWS.send('archive.preview', '', '', { sessionId });
  },

  adoptSession: (sessionId, targetEngine, mode) => {
    const ok = hostWS.send('archive.adopt', '', '', {
      sessionId,
      targetEngine: toBackendEngineId(targetEngine) || 'antigravity',
      mode,
    });
    if (!ok) {
      get().flash('主机当前未在线，无法接管会话');
      return false;
    }
    set({ adoptingSessionId: sessionId });
    window.setTimeout(() => {
      if (get().adoptingSessionId === sessionId) set({ adoptingSessionId: null });
    }, 10000);
    get().flash('正在导入历史记录并接管会话…');
    return true;
  },

  listDocs: (workspaceId = 'all', query = '') => {
    hostWS.send('doc.list', '', '', { workspaceId, query });
  },

  readDoc: (docId) => {
    set({ docReader: { loading: true, docId, doc: null, content: '' } });
    hostWS.send('doc.read', '', '', { docId });
  },

  clearDocReader: () => {
    set({ docReader: { loading: false, docId: '', doc: null, content: '' } });
  },

  pinDoc: (docId, pinned) => {
    set({
      sharedDocs: get().sharedDocs.map((d) => (d.id === docId ? { ...d, pinned } : d)),
      docReader:
        get().docReader.docId === docId && get().docReader.doc
          ? { ...get().docReader, doc: { ...get().docReader.doc!, pinned } }
          : get().docReader,
    });
    hostWS.send('doc.pin', '', '', { docId, pinned });
    get().flash(pinned ? '已钉选为三引擎共享上下文' : '已取消钉选');
  },

  saveDoc: (workspaceId, title, content, pinned) => {
    const ok = hostWS.send('doc.save', '', '', { workspaceId, title, content, pinned });
    if (!ok) {
      get().flash('主机当前未在线，无法保存文档');
      return false;
    }
    return true;
  },

  requestAttachmentPreview: (attachmentId) => {
    if (!attachmentId) return;
    const { attachmentCache, attachmentLoading } = get();
    if (attachmentCache[attachmentId] || attachmentLoading[attachmentId]) return;
    const sent = hostWS.send('attachment.read', '', '', { attachmentId });
    if (sent) {
      set({ attachmentLoading: { ...get().attachmentLoading, [attachmentId]: true } });
    }
  },

  listLocalDir: (dirPath = '', workspacePath = '', showHidden = false) => {
    const sent = hostWS.send('fs.list', '', '', { path: dirPath, workspacePath, showHidden });
    if (!sent) {
      set({ localFS: { ...get().localFS, loading: false, error: '主机当前未在线，无法读取本机目录' } });
      return;
    }
    set({ localFS: { ...get().localFS, loading: true, error: '' } });
  },

  uploadLocalFile: async (dirPath, file, opts) => {
    const cleanDir = (dirPath || '').trim();
    if (!cleanDir) {
      return { ok: false, error: '当前目录无效，请刷新后重试' };
    }
    if (!file || file.size <= 0) {
      return { ok: false, error: `「${file?.name || '文件'}」是空文件（0 B），已跳过` };
    }
    if (file.size > MAX_UPLOAD_FILE_BYTES) {
      return { ok: false, error: `「${file.name}」超过 25 MiB 上限，无法直传` };
    }

    const reqId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const workspacePath = opts?.workspacePath || '';
    const onProgress = opts?.onProgress;

    const armTimer = (sess: PendingUploadSession) => {
      window.clearTimeout(sess.timer);
      sess.timer = window.setTimeout(() => {
        if (pendingUploads.has(reqId)) {
          pendingUploads.delete(reqId);
          sess.onAck?.(-1, false, '上传超时，请检查主机连接后重试');
          sess.resolveResult({ ok: false, error: '上传超时，请检查主机连接后重试' });
        }
      }, 60_000);
    };

    if (file.size <= UPLOAD_SINGLE_FRAME_MAX) {
      onProgress?.(10, false);
      let b64 = '';
      try {
        const buf = await file.arrayBuffer();
        b64 = arrayBufferToBase64(buf);
      } catch {
        return { ok: false, error: '读取本地文件失败' };
      }
      onProgress?.(45, false);

      return new Promise<UploadLocalFileResult>((resolve) => {
        const sess: PendingUploadSession = {
          resolveResult: (res) => {
            if (res.ok) onProgress?.(100, false);
            resolve(res);
          },
          timer: 0,
        };
        armTimer(sess);
        pendingUploads.set(reqId, sess);
        const sent = hostWS.send('fs.uploadFile', '', '', {
          requestId: reqId,
          dirPath: cleanDir,
          workspacePath,
          fileName: file.name,
          size: file.size,
          dataBase64: b64,
        });
        if (!sent) {
          window.clearTimeout(sess.timer);
          pendingUploads.delete(reqId);
          resolve({ ok: false, error: '主机当前未在线，无法上传文件' });
        }
      });
    }

    // Chunked streaming upload (> 4 MiB up to 25 MiB) with per-chunk ack backpressure
    const totalChunks = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
    onProgress?.(1, true);

    let resolveFinal!: (res: UploadLocalFileResult) => void;
    const finalPromise = new Promise<UploadLocalFileResult>((resolve) => {
      resolveFinal = resolve;
    });

    const sess: PendingUploadSession = {
      resolveResult: (res) => {
        if (res.ok) onProgress?.(100, true);
        resolveFinal(res);
      },
      timer: 0,
    };
    armTimer(sess);
    pendingUploads.set(reqId, sess);

    for (let idx = 0; idx < totalChunks; idx++) {
      if (!pendingUploads.has(reqId)) {
        return finalPromise;
      }
      const start = idx * UPLOAD_CHUNK_BYTES;
      const end = Math.min(file.size, start + UPLOAD_CHUNK_BYTES);
      let b64 = '';
      try {
        const buf = await file.slice(start, end).arrayBuffer();
        b64 = arrayBufferToBase64(buf);
      } catch {
        window.clearTimeout(sess.timer);
        pendingUploads.delete(reqId);
        return { ok: false, error: '读取文件分片失败' };
      }

      const ackPromise = new Promise<{ ok: boolean; error?: string }>((resolveAck) => {
        sess.onAck = (ackedIdx, ok, error) => {
          if (ackedIdx === idx || !ok) {
            sess.onAck = undefined;
            resolveAck({ ok, error });
          }
        };
      });

      armTimer(sess);
      const sent = hostWS.send('fs.uploadFile.chunk', '', '', {
        requestId: reqId,
        dirPath: cleanDir,
        workspacePath,
        fileName: file.name,
        totalSize: file.size,
        chunkIndex: idx,
        totalChunks,
        dataBase64: b64,
      });
      if (!sent) {
        window.clearTimeout(sess.timer);
        pendingUploads.delete(reqId);
        return { ok: false, error: '主机当前未在线，上传中断' };
      }

      const ack = await ackPromise;
      if (!ack.ok) {
        window.clearTimeout(sess.timer);
        pendingUploads.delete(reqId);
        return { ok: false, error: ack.error || '上传分片被主机拒绝' };
      }
      const pct = Math.min(99, Math.round(((idx + 1) / totalChunks) * 100));
      onProgress?.(pct, true);
    }

    return finalPromise;
  },

  prefetchLocalImage: (imgPath) => {
    if (!imgPath) return;
    const { localImageCache, localImageLoading } = get();
    if (localImageCache[imgPath] || localImageLoading[imgPath]) return;
    const sent = hostWS.send('fs.readImage', '', '', { path: imgPath });
    if (sent) {
      set({ localImageLoading: { ...get().localImageLoading, [imgPath]: true } });
    }
  },

  openLocalImage: (imgPath, gallery) => {
    const clean = imgPath.trim().replace(/^file:\/\//, '').split('#')[0];
    if (!clean) return;
    const list =
      gallery && gallery.length > 0
        ? gallery
        : [{ path: clean, name: clean.split('/').pop() || 'Image' }];
    set({
      localImageViewer: { open: true, path: clean, list, error: '' },
    });
    const { localImageCache, localImageLoading } = get();
    if (!localImageCache[clean] && !localImageLoading[clean]) {
      const sent = hostWS.send('fs.readImage', '', '', { path: clean });
      if (sent) {
        set({ localImageLoading: { ...get().localImageLoading, [clean]: true } });
      } else {
        set({
          localImageViewer: { open: true, path: clean, list, error: '主机未在线，无法直读本机图片' },
        });
      }
    }
  },

  closeLocalImage: () => {
    set({ localImageViewer: emptyLocalImageViewer });
  },

  openLocalFile: (filePath, meta) => {
    const clean = filePath.trim().replace(/^file:\/\//, '').split('#')[0];
    if (!clean) return;
    const name = clean.split('/').pop() || 'File';
    const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
    set({
      localFileViewer: {
        ...emptyLocalFileViewer,
        open: true,
        loading: true,
        path: clean,
        name,
        ext,
        mimeType: meta?.mimeType || '',
        size: meta?.size || 0,
        modTimeMs: meta?.modTimeMs,
      },
    });
    const sent = hostWS.send('fs.readFile', '', '', { path: clean });
    if (!sent) {
      set({
        localFileViewer: {
          ...emptyLocalFileViewer,
          open: true,
          loading: false,
          path: clean,
          name,
          ext,
          mimeType: meta?.mimeType || '',
          size: meta?.size || 0,
          modTimeMs: meta?.modTimeMs,
          error: '主机未在线，无法直读本机文件',
        },
      });
    }
  },

  downloadLocalFile: (filePath, fileName) => {
    const clean = filePath.trim().replace(/^file:\/\//, '').split('#')[0];
    if (!clean) return;
    const fallbackName = fileName?.trim() || clean.split('/').pop() || 'file';
    pendingDirectDownloads.set(clean, { fileName: fallbackName });
    const sent = hostWS.send('fs.readFile', '', '', { path: clean });
    if (!sent) {
      pendingDirectDownloads.delete(clean);
      get().openLocalFile(clean);
    }
  },

  openInlineFilePreview: (file) => {
    const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
    set({
      localFileViewer: {
        open: true,
        loading: false,
        path: file.name,
        name: file.name,
        ext,
        mimeType: file.mimeType || 'application/octet-stream',
        size: file.size || 0,
        isText: Boolean(file.textContent),
        textContent: file.textContent || '',
        dataUrl: file.dataUrl,
        error: '',
      },
    });
  },

  closeLocalFile: () => {
    const cur = get().localFileViewer;
    if (cur.dataUrl.startsWith('blob:')) {
      URL.revokeObjectURL(cur.dataUrl);
    }
    if (cur.path) {
      delete pendingFileChunks[cur.path];
    }
    set({ localFileViewer: emptyLocalFileViewer });
  },

  clearLocalImageCache: () => {
    set({ localImageCache: {}, localImageLoading: {} });
  },

  fetchThreadMemory: (threadId) => {
    if (!threadId) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    hostWS.send('memory.get', rawId, '', { threadId: rawId });
  },

  upsertMemoryItem: (threadId, payload) => {
    if (!threadId) return;
    const content = payload.content.trim();
    if (!content) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.upsert', rawId, '', {
      threadId: rawId,
      ...(payload.id ? { id: payload.id } : {}),
      slot: payload.slot,
      content,
      ...(payload.locked !== undefined ? { locked: payload.locked } : {}),
    });
    if (!sent) {
      get().flash('主机当前未在线，无法保存工作记忆');
    }
  },

  deleteMemoryItem: (threadId, id) => {
    if (!threadId || !id) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.delete', rawId, '', {
      threadId: rawId,
      id,
    });
    if (!sent) {
      get().flash('主机当前未在线，无法删除工作记忆');
    }
  },

  toggleMemoryLock: (threadId, id, locked) => {
    if (!threadId || !id) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.toggleLock', rawId, '', {
      threadId: rawId,
      id,
      locked,
    });
    if (!sent) {
      get().flash('主机当前未在线，无法修改锁定状态');
    }
  },

  setMemoryItemStatus: (threadId, id, status) => {
    if (!threadId || !id) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.setStatus', rawId, '', {
      threadId: rawId,
      id,
      status,
    });
    if (!sent) {
      get().flash('主机当前未在线，无法更新记忆状态');
    }
  },

  updateWorkspaceConfig: (payload) => {
    if (!payload.workspaceId) return;
    const sent = hostWS.send('workspace.updateConfig', '', '', payload as unknown as Record<string, unknown>);
    if (!sent) {
      get().flash('主机当前未在线，无法保存空间隔离配置');
    }
  },

  createWorkspace: (payload) => {
    if (!payload.rootPath) return;
    const sent = hostWS.send('workspace.create', '', '', payload as unknown as Record<string, unknown>);
    if (!sent) {
      get().flash('主机当前未在线，无法创建隔离空间');
    }
  },

  copyWorkspaceStyle: (payload) => {
    if (!payload.sourceWorkspaceId || !payload.targetWorkspaceId) return;
    const sent = hostWS.send('workspace.copyStyle', '', '', payload as unknown as Record<string, unknown>);
    if (!sent) {
      get().flash('主机当前未在线，无法复制风格快照');
    }
  },

  triggerContextHandoff: (threadId) => {
    if (!threadId) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    clearHandoffTimer(threadId);
    set({
      handoffLoading: {
        ...get().handoffLoading,
        [threadId]: true,
      },
    });
    const sent = hostWS.send('memory.handoff', rawId, '', {
      threadId: rawId,
      reason: 'manual',
    });
    if (!sent) {
      set({
        handoffLoading: {
          ...get().handoffLoading,
          [threadId]: false,
        },
      });
      get().flash('主机当前未在线，暂时无法整理对话记忆');
      return;
    }
    handoffTimers[threadId] = window.setTimeout(() => {
      delete handoffTimers[threadId];
      if (get().handoffLoading[threadId]) {
        set({
          handoffLoading: {
            ...get().handoffLoading,
            [threadId]: false,
          },
        });
      }
    }, 15_000);
  },

  setAutoHandoff: (threadId, enabled) => {
    if (!threadId) return false;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return false;
    const prevMemories = get().threadMemories;
    const existing = prevMemories[threadId];
    const nextState: ThreadMemoryState = existing
      ? {
          ...existing,
          health: {
            ...existing.health,
            autoHandoff: enabled,
          },
        }
      : {
          threadId: rawId,
          items: [],
          epochs: [],
          health: {
            ...makeDefaultContextHealth(rawId),
            autoHandoff: enabled,
          },
        };
    set({
      threadMemories: {
        ...prevMemories,
        [threadId]: nextState,
      },
    });
    const sent = hostWS.send('memory.setAutoHandoff', rawId, '', {
      threadId: rawId,
      enabled,
    });
    if (!sent) {
      const rolledBack = { ...get().threadMemories };
      if (existing) {
        rolledBack[threadId] = existing;
      } else {
        delete rolledBack[threadId];
      }
      set({ threadMemories: rolledBack });
      get().flash('主机当前未在线，暂时无法修改自动整理设置');
      return false;
    }
    return true;
  },

  installSkill: async (source) => {
    const trimmed = source.trim();
    if (!trimmed) return false;
    const r = await api.installSkill(trimmed, `来自 ${trimmed}，自动同步到所有在线主机`);
    if (!r.ok || !r.data.skill) {
      get().flash(r.data.message || '安装失败');
      return false;
    }
    const sk = r.data.skill;
    set({
      skills: [
        { name: sk.name, source: sk.source, description: sk.description, enabled: sk.enabled !== false },
        ...get().skills.filter((x) => x.name !== sk.name),
      ],
    });
    get().flash(`已安装并同步 ${sk.name}`);
    return true;
  },

  toggleSkill: async (name, enabled) => {
    const target = get().skills.find((s) => s.name === name);
    set({
      skills: get().skills.map((s) => (s.name === name ? { ...s, enabled } : s)),
    });
    hostWS.send('skill.sync', '', '', { action: 'toggle', name, enabled });
    if (!target || (target.source !== 'official' && !target.readonly)) {
      await api.toggleSkill(name, enabled).catch(() => {});
    }
  },

  deleteSkill: async (name) => {
    const target = get().skills.find((s) => s.name === name && s.source !== 'official' && !s.readonly);
    const officialOnly = !target && get().skills.some((s) => s.name === name && (s.source === 'official' || s.readonly));
    if (officialOnly) {
      get().flash('官方内置技能为只读资源，仅支持关闭，无法删除');
      return;
    }
    hostWS.send('skill.sync', '', '', { action: 'remove', name });
    const r = await api.deleteSkill(name).catch(() => ({ ok: false, status: 0, data: {} }));
    if (r.ok || target) {
      set({
        skills: get().skills.filter((s) => !(s.name === name && s.source !== 'official' && !s.readonly)),
      });
      get().flash(`已移除技能 ${name}`);
    }
  },

  triggerNodeUpgrade: (hostId) => {
    const host = get().hosts.find((h) => h.id === hostId);
    if (!host) return;
    const prev = get().nodeUpgrades[hostId];
    if (prev && isUpgradeBusyPhase(prev.phase)) return;

    const target = findUpgradeTarget(host, get().downloadsManifest);
    const targetVersion = target?.targetVersion || get().downloadsManifest?.version || '';

    // Security invariant: send ONLY the bare `node.upgrade` command with empty body.
    const sent = hostWS.send('node.upgrade', '', '', {});
    if (!sent) {
      set({
        nodeUpgrades: {
          ...get().nodeUpgrades,
          [hostId]: {
            phase: 'error',
            targetVersion,
            currentVersion: host.nodeVersion,
            code: 'host_offline',
            message: 'Host is offline',
            updatedAt: Date.now(),
          },
        },
      });
      return;
    }

    const nextDismissed = { ...get().dismissedUpgrades };
    delete nextDismissed[hostId];
    set({
      dismissedUpgrades: nextDismissed,
      nodeUpgrades: {
        ...get().nodeUpgrades,
        [hostId]: {
          phase: 'checking',
          targetVersion,
          currentVersion: host.nodeVersion,
          percent: 0,
          updatedAt: Date.now(),
        },
      },
    });

    clearUpgradeFallbackTimer(hostId);
    upgradeFallbackTimers[hostId] = window.setTimeout(() => {
      delete upgradeFallbackTimers[hostId];
      const cur = get().nodeUpgrades[hostId];
      if (cur && cur.phase === 'checking') {
        set({
          nodeUpgrades: {
            ...get().nodeUpgrades,
            [hostId]: {
              ...cur,
              phase: 'error',
              code: 'unsupported',
              message: 'Node did not respond to node.upgrade (legacy version)',
              updatedAt: Date.now(),
            },
          },
        });
      }
    }, 12000);
  },

  dismissNodeUpgrade: (hostId, targetVersion) => {
    set({
      dismissedUpgrades: {
        ...get().dismissedUpgrades,
        [hostId]: targetVersion,
      },
    });
  },

  clearNodeUpgradeState: (hostId) => {
    clearUpgradeFallbackTimer(hostId);
    const next = { ...get().nodeUpgrades };
    delete next[hostId];
    set({ nodeUpgrades: next });
  },

  startGenesis: async (hostId, payload) => {
    if (!hostId) return false;
    const genesisId = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const files = payload.files ?? [];
    const startedAt = Date.now();
    clearGenesisWatchdog(hostId);

    // Pre-flight check: musedesk-node < 0.6.0 does not implement agent.genesis.* and would silently ignore the request.
    const targetHost = get().hosts.find((h) => h.id === hostId);
    if (isNodeVersionBelow(targetHost?.nodeVersion, 0, 6, 0)) {
      const verLabel = targetHost?.nodeVersion ? ` (${targetHost.nodeVersion})` : '';
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: {
            genesisId,
            hostId,
            mode: payload.mode,
            status: 'error',
            act: payload.mode === 'specialize' ? 'act2_skills' : 'act1_identity',
            progress: 0,
            startedAt,
            elapsedMs: 0,
            minimized: false,
            prompt: payload.prompt,
            basePresetName: payload.basePreset?.name,
            errorCode: 'node_upgrade_required',
            message: `当前电脑端版本${verLabel}暂不支持 AI 员工创生，请先将本机 musedesk-node 升级至 v0.6.0 及以上后再试。`,
          },
        },
      });
      return false;
    }

    const initialSession: GenesisSessionView = {
      genesisId,
      hostId,
      mode: payload.mode,
      status: files.length > 0 ? 'uploading' : 'running',
      act: payload.mode === 'specialize' ? 'act2_skills' : 'act1_identity',
      progress: files.length > 0 ? 4 : 8,
      startedAt,
      elapsedMs: 0,
      minimized: false,
      prompt: payload.prompt,
      basePresetName: payload.basePreset?.name,
      act1Done: payload.mode === 'specialize',
      files: files.map((f) => ({ fileId: f.id, fileName: f.name, status: 'studied' })),
    };

    set({
      genesisByHost: {
        ...get().genesisByHost,
        [hostId]: initialSession,
      },
    });

    const getLiveSession = (): GenesisSessionView | null => {
      const cur = get().genesisByHost[hostId];
      return cur && cur.genesisId === genesisId ? cur : null;
    };

    const uploadedFileIds: string[] = [];
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      const totalChunks = Math.max(1, Math.ceil(f.file.size / GENESIS_CHUNK_BYTES));
      for (let ci = 0; ci < totalChunks; ci++) {
        // Check if user cancelled mid-upload before reading chunk
        if (!getLiveSession()) {
          return false;
        }
        const dataBase64 = await fileToChunkBase64(f.file, ci, GENESIS_CHUNK_BYTES);
        // Re-check after async file chunk read before sending over WS
        if (!getLiveSession()) {
          return false;
        }
        const ackKey = `${genesisId}:${f.id}:${ci}`;
        const ackPromise = new Promise<{ ok: boolean; error?: string; done?: boolean }>((resolve) => {
          const timer = window.setTimeout(() => {
            pendingGenesisUploadAcks.delete(ackKey);
            resolve({ ok: false, error: 'upload_timeout' });
          }, 15000);
          pendingGenesisUploadAcks.set(ackKey, { resolve, timer });
        });

        const sent = hostWS.send('agent.genesis.uploadChunk', '', '', {
          genesisId,
          fileId: f.id,
          fileName: f.name,
          totalSize: f.file.size,
          chunkIndex: ci,
          totalChunks,
          dataBase64,
        });
        if (!sent) {
          clearPendingGenesisUploadAcks('disconnected', genesisId);
          const liveOnFail = getLiveSession();
          if (!liveOnFail) return false;
          set({
            genesisByHost: {
              ...get().genesisByHost,
              [hostId]: {
                ...liveOnFail,
                status: 'error',
                errorCode: 'disconnected',
                message: '电脑连接已断开，请重连后再试。',
              },
            },
          });
          return false;
        }

        const ack = await ackPromise;
        // Re-check after awaiting ack so mid-upload cancel never resurrects the session
        const liveAfterAck = getLiveSession();
        if (!liveAfterAck) {
          return false;
        }
        if (!ack.ok) {
          set({
            genesisByHost: {
              ...get().genesisByHost,
              [hostId]: {
                ...liveAfterAck,
                status: 'error',
                errorCode: 'upload_failed',
                message: ack.error || '本地资料传输失败，请重试。',
              },
            },
          });
          return false;
        }
      }
      uploadedFileIds.push(f.id);
    }

    // Final liveness check before dispatching agent.genesis.start
    if (!getLiveSession()) {
      return false;
    }

    const ok = hostWS.send('agent.genesis.start', '', '', {
      genesisId,
      mode: payload.mode,
      prompt: payload.prompt,
      ...(payload.engine ? { engine: toBackendEngineId(payload.engine) } : {}),
      locale: payload.locale || 'zh-CN',
      ...(payload.basePreset ? { basePreset: payload.basePreset } : {}),
      ...(uploadedFileIds.length > 0 ? { fileIds: uploadedFileIds } : {}),
    });
    const liveAfterStart = getLiveSession();
    if (!liveAfterStart) {
      return false;
    }
    if (!ok) {
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: {
            ...liveAfterStart,
            status: 'error',
            errorCode: 'disconnected',
            message: '电脑未在线，无法启动创生。',
          },
        },
      });
      return false;
    }

    set({
      genesisByHost: {
        ...get().genesisByHost,
        [hostId]: {
          ...liveAfterStart,
          status: liveAfterStart.status === 'uploading' ? 'running' : liveAfterStart.status,
        },
      },
    });

    // Startup ACK watchdog: fail fast in 12s if the host silently drops agent.genesis.start
    // (e.g. older node version without reported nodeVersion or transient relay/WS loss).
    clearGenesisWatchdog(hostId);
    genesisWatchdogTimers[hostId] = window.setTimeout(() => {
      delete genesisWatchdogTimers[hostId];
      const cur = get().genesisByHost[hostId];
      if (!cur || cur.genesisId !== genesisId || cur.status !== 'running') return;
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: {
            ...cur,
            status: 'error',
            errorCode: 'genesis_start_timeout',
            message: '电脑端 12 秒内未响应创生请求（可能仍运行旧版 musedesk-node 或连接异常），请升级电脑端后重试。',
          },
        },
      });
    }, GENESIS_START_ACK_TIMEOUT_MS);

    return true;
  },

  confirmGenesis: (hostId, payload) => {
    const cur = get().genesisByHost[hostId];
    const normalizedProfile = normalizeAgentProfile(payload.profile);
    const ok = hostWS.send('agent.genesis.confirm', '', '', {
      genesisId: payload.genesisId,
      name: payload.name,
      role: payload.role,
      ...(payload.engine ? { engine: toBackendEngineId(payload.engine) } : {}),
      ...(payload.workspacePath ? { workspacePath: payload.workspacePath } : {}),
      ...(payload.greeting ? { greeting: payload.greeting } : {}),
      ...(normalizedProfile ? { profile: normalizedProfile } : {}),
      includeCustomSkill: payload.includeCustomSkill !== false,
    });
    if (!ok) {
      get().flash('电脑未在线，暂时无法确认上岗');
      return false;
    }
    if (cur) {
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: { ...cur, status: 'confirming' },
        },
      });
    }
    return true;
  },

  cancelGenesis: (hostId, genesisId) => {
    clearGenesisWatchdog(hostId);
    const cur = get().genesisByHost[hostId];
    const targetId = genesisId || cur?.genesisId || '';
    const next = { ...get().genesisByHost };
    delete next[hostId];
    set({ genesisByHost: next });
    clearPendingGenesisUploadAcks('cancelled', targetId || undefined);
    if (targetId) {
      hostWS.send('agent.genesis.cancel', '', '', { genesisId: targetId });
    }
  },

  setGenesisMinimized: (hostId, minimized) => {
    const cur = get().genesisByHost[hostId];
    if (!cur) return;
    set({
      genesisByHost: {
        ...get().genesisByHost,
        [hostId]: { ...cur, minimized },
      },
    });
  },

  clearGenesisSession: (hostId) => {
    clearGenesisWatchdog(hostId);
    const next = { ...get().genesisByHost };
    delete next[hostId];
    set({ genesisByHost: next });
  },

  requestGenesisStatus: () => {
    hostWS.send('agent.genesis.status', '', '', {});
  },

  deleteHost: async (hostId) => {
    const target = get().hosts.find((h) => h.id === hostId);
    const r = await api.deleteHost(hostId);
    if (!r.ok) {
      get().flash(r.data.message || '解绑失败');
      return false;
    }
    const remaining = get().hosts.filter((h) => h.id !== hostId);
    set({
      hosts: remaining,
      agents: get().agents.filter((a) => a.hostId !== hostId),
      threads: get().threads.filter((t) => t.hostId !== hostId),
    });
    if (remaining.length > 0) get().selectHost(remaining[0].id);
    else get().selectHost('');
    if (target) get().flash(`已解绑 ${target.name}`);
    return true;
  },

  handleEnvelope: (env) => {
    const hostId = env.hostId || hostWS.currentHostId();
    const b = (env.body ?? {}) as Record<string, unknown>;

    let pluginHandled = false;
    if (typeof window !== 'undefined') {
      const ev = new CustomEvent('musedesk:ws-envelope', { detail: env, cancelable: true });
      pluginHandled = !window.dispatchEvent(ev);
    }

    if (env.type === 'error') {
      if (!pluginHandled) {
        get().flash(String(b.message || b.code || '操作未完成'));
      }
      return;
    }

    if (env.type === 'host.status') {
      const online = Boolean(b.online);
      if (!online) {
        rejectAllPendingUploads('主机已离线，上传中断');
        clearGenesisWatchdog(hostId);
      }
      set({
        hosts: get().hosts.map((h) => (h.id === hostId ? { ...h, status: online ? 'online' : 'offline' } : h)),
        probingEngines: online ? get().probingEngines : false,
      });
      if (online) {
        const h = get().hosts.find((x) => x.id === hostId);
        if (h) get().flash(`${h.name} 已在线`);
        hostWS.send('host.sync', '', '', {});
      }
      return;
    }

    if (env.type === 'host.probing') {
      set({ probingEngines: Boolean(b.probing) });
      return;
    }

    if (env.type === 'agent.genesis.uploadAck') {
      const gid = String(b.genesisId || '');
      const fid = String(b.fileId || '');
      const ci = Number(b.chunkIndex ?? -1);
      const key = `${gid}:${fid}:${ci}`;
      const pending = pendingGenesisUploadAcks.get(key);
      if (pending) {
        window.clearTimeout(pending.timer);
        pendingGenesisUploadAcks.delete(key);
        pending.resolve({
          ok: Boolean(b.ok),
          error: typeof b.error === 'string' ? b.error : undefined,
          done: Boolean(b.done),
        });
      }
      return;
    }

    if (env.type === 'agent.genesis.event') {
      const ev = b as unknown as GenesisEvent;
      const gid = String(ev.genesisId || '');
      if (!gid) return;
      clearGenesisWatchdog(hostId);
      const prev = get().genesisByHost[hostId];
      if (ev.status === 'cancelled') {
        const next = { ...get().genesisByHost };
        delete next[hostId];
        set({ genesisByHost: next });
        return;
      }
      if (ev.status === 'error' && ev.errorCode === 'genesis_in_progress') {
        // Recover active genesis progress instead of overwriting with error
        set({
          genesisByHost: {
            ...get().genesisByHost,
            [hostId]: {
              ...(prev ?? {
                genesisId: gid,
                hostId,
                mode: ev.mode || 'create',
                startedAt: Date.now() - (ev.elapsedMs || 0),
                minimized: false,
                prompt: '',
              }),
              genesisId: gid,
              status: 'running',
              act: ev.act || prev?.act || 'act1_identity',
              progress: typeof ev.progress === 'number' ? ev.progress : prev?.progress ?? 10,
              elapsedMs: typeof ev.elapsedMs === 'number' ? ev.elapsedMs : prev?.elapsedMs ?? 0,
              errorCode: 'genesis_in_progress',
              message: ev.message,
            },
          },
        });
        hostWS.send('agent.genesis.status', '', '', {});
        return;
      }

      const nextStatus: GenesisSessionView['status'] =
        ev.status === 'error'
          ? 'error'
          : ev.act === 'act4_ready' && ev.status === 'completed'
            ? 'ready'
            : 'running';

      const merged: GenesisSessionView = {
        genesisId: gid,
        hostId,
        mode: ev.mode || prev?.mode || 'create',
        status: nextStatus,
        act: ev.act || prev?.act || 'act1_identity',
        progress: typeof ev.progress === 'number' ? ev.progress : prev?.progress ?? 0,
        startedAt: prev?.genesisId === gid ? prev.startedAt : Date.now() - (ev.elapsedMs || 0),
        elapsedMs: typeof ev.elapsedMs === 'number' ? ev.elapsedMs : prev?.elapsedMs ?? 0,
        minimized: prev?.genesisId === gid ? prev.minimized : false,
        prompt: prev?.genesisId === gid ? prev.prompt : '',
        basePresetName: prev?.genesisId === gid ? prev.basePresetName : undefined,
        message: ev.message ?? prev?.message,
        errorCode: ev.status === 'error' ? ev.errorCode : undefined,
        degraded: ev.degraded ?? prev?.degraded,
        degradedReason: ev.degradedReason ?? prev?.degradedReason,
        identity: ev.identity ?? prev?.identity,
        files: ev.files ?? prev?.files,
        matchedOfficialSkillIds: ev.matchedOfficialSkillIds ?? prev?.matchedOfficialSkillIds,
        customSkill: ev.customSkill ?? prev?.customSkill,
        rehearsal: ev.rehearsal ?? prev?.rehearsal,
        draft: ev.draft ?? prev?.draft,
        act1Done:
          (prev?.genesisId === gid && prev.act1Done) ||
          (ev.act === 'act1_identity' && ev.status === 'completed') ||
          ev.act === 'act2_skills' ||
          ev.act === 'act3_rehearsal' ||
          ev.act === 'act4_ready',
        act2Done:
          (prev?.genesisId === gid && prev.act2Done) ||
          (ev.act === 'act2_skills' && (ev.status === 'completed' || ev.status === 'skipped')) ||
          ev.act === 'act3_rehearsal' ||
          ev.act === 'act4_ready',
        act2Skipped:
          (prev?.genesisId === gid && prev.act2Skipped) ||
          (ev.act === 'act2_skills' && ev.status === 'skipped'),
        act3Done:
          (prev?.genesisId === gid && prev.act3Done) ||
          (ev.act === 'act3_rehearsal' && (ev.status === 'completed' || ev.status === 'skipped')) ||
          ev.act === 'act4_ready',
        act3Skipped:
          (prev?.genesisId === gid && prev.act3Skipped) ||
          (ev.act === 'act3_rehearsal' && ev.status === 'skipped'),
      };

      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: merged,
        },
      });
      if (nextStatus === 'running') {
        genesisWatchdogTimers[hostId] = window.setTimeout(() => {
          delete genesisWatchdogTimers[hostId];
          const cur = get().genesisByHost[hostId];
          if (!cur || cur.genesisId !== gid || cur.status !== 'running') return;
          set({
            genesisByHost: {
              ...get().genesisByHost,
              [hostId]: {
                ...cur,
                status: 'error',
                errorCode: 'genesis_stalled',
                message: '本机 AI 引擎响应超时，请检查本机模型状态或切换引擎后重试。',
              },
            },
          });
        }, GENESIS_STAGE_STALL_TIMEOUT_MS);
      }
      return;
    }

    if (env.type === 'agent.genesis.confirmed') {
      clearGenesisWatchdog(hostId);
      const ok = Boolean(b.ok);
      const rawThread = b.thread as Record<string, unknown> | undefined;
      const rawTid = String(env.threadId || rawThread?.id || '');
      const nextMap = { ...get().genesisByHost };
      if (ok) {
        delete nextMap[hostId];
      } else if (nextMap[hostId]) {
        nextMap[hostId] = {
          ...nextMap[hostId],
          status: 'ready',
          message: typeof b.error === 'string' ? b.error : '确认上岗失败，请重试',
        };
      }
      set({
        genesisByHost: nextMap,
        ...(ok && rawTid ? { pendingSelectThreadId: `${hostId}:${rawTid}` } : {}),
      });
      if (ok) {
        hostWS.send('host.sync', '', '', {});
      }
      return;
    }

    if (env.type === 'agent.genesis.cancelled') {
      clearGenesisWatchdog(hostId);
      const next = { ...get().genesisByHost };
      delete next[hostId];
      set({ genesisByHost: next });
      return;
    }

    if (env.type === 'node.upgrade.progress') {
      clearUpgradeFallbackTimer(hostId);
      const stage = String(b.stage || '').trim();
      const code = typeof b.code === 'string' ? b.code.trim() : '';
      const targetVersion = typeof b.targetVersion === 'string' ? b.targetVersion.trim() : undefined;
      const currentVersion = typeof b.currentVersion === 'string' ? b.currentVersion.trim() : undefined;
      const percent = typeof b.percent === 'number' ? b.percent : undefined;
      const activeTurns = typeof b.activeTurns === 'number' ? b.activeTurns : undefined;
      const message = typeof b.message === 'string' ? b.message : undefined;
      const prev = get().nodeUpgrades[hostId];

      let phase: NodeUpgradeState['phase'] = prev?.phase ?? 'checking';
      if (stage === 'checking' || stage === 'downloading' || stage === 'verifying' || stage === 'restarting' || stage === 'completed') {
        phase = stage;
      } else if (stage === 'failed') {
        if (code === 'busy_active_turns') {
          phase = 'busy';
        } else if (code === 'upgrade_in_progress') {
          phase = 'downloading';
        } else {
          phase = 'error';
        }
      }
      set({
        nodeUpgrades: {
          ...get().nodeUpgrades,
          [hostId]: {
            phase,
            targetVersion: targetVersion || prev?.targetVersion,
            currentVersion: currentVersion || prev?.currentVersion,
            percent: percent !== undefined ? percent : prev?.percent,
            activeTurns,
            code: code || undefined,
            message,
            updatedAt: Date.now(),
          },
        },
      });
      return;
    }

    if (env.type === 'skills.updated') {
      if (Array.isArray(b.skills)) {
        const localSkills = (b.skills as unknown[])
          .map(mapWireSkill)
          .filter((x): x is Skill => x !== null);
        const cloudOnly = get().skills.filter((s) => s.source !== 'official' && !s.mountedEngines);
        set({ skills: mergeSkills(cloudOnly, localSkills) });
      }
      return;
    }

    if (env.type === 'host.capabilities') {
      const hasEngines = Array.isArray(b.engines);
      const rawEngines = hasEngines ? (b.engines as EngineInfo[]) : null;
      const mapped = rawEngines ? mapEngineList(rawEngines) : null;
      const catalog = rawEngines ? normalizeEngineCatalog(rawEngines) : null;
      const nv = typeof b.nodeVersion === 'string' ? b.nodeVersion.trim() : '';
      const prevUpgrade = get().nodeUpgrades[hostId];
      let nextUpgrades = get().nodeUpgrades;
      if (
        nv &&
        prevUpgrade &&
        isUpgradeBusyPhase(prevUpgrade.phase) &&
        (!prevUpgrade.targetVersion || compareSemver(nv, prevUpgrade.targetVersion) >= 0)
      ) {
        clearUpgradeFallbackTimer(hostId);
        nextUpgrades = {
          ...nextUpgrades,
          [hostId]: {
            ...prevUpgrade,
            phase: 'completed',
            currentVersion: nv,
            targetVersion: nv,
            percent: 100,
            updatedAt: Date.now(),
          },
        };
      }
      set({
        hosts: get().hosts.map((h) =>
          h.id === hostId
            ? {
                ...h,
                ...(mapped ? { engines: mapped } : {}),
                ...(catalog ? { engineCatalog: catalog } : {}),
                nodeVersion: nv || h.nodeVersion,
              }
            : h,
        ),
        nodeUpgrades: nextUpgrades,
        ...(hasEngines ? { probingEngines: false } : {}),
      });
      return;
    }

    if (env.type === 'host.state') {
      const wsDefault = String(b.workspace || '主机工作区');
      const rawAgents = (b.agents as Array<Record<string, unknown>>) || [];
      const rawThreads = (b.threads as Array<Record<string, unknown>>) || [];
      const rawActiveTurns = (b.activeTurns as Array<Record<string, unknown>>) || [];
      const activeByThread = new Map<string, Record<string, unknown>>();
      for (const turn of rawActiveTurns) {
        const tRawId = String(turn.threadId || '');
        if (tRawId) activeByThread.set(tRawId, turn);
      }

      const newAgents: Agent[] = rawAgents.map((a, idx) => {
        const parsedProfile = normalizeAgentProfile(a.profile as AgentProfile | undefined);
        const rawTrusted = Array.isArray(a.trustedRelayTargets)
          ? (a.trustedRelayTargets as unknown[])
              .map((tid) => String(tid || '').trim())
              .filter(Boolean)
              .map((tid) => scopedThreadKey(hostId, tid))
          : [];
        return {
          id: `${hostId}:${String(a.id)}`,
          rawId: String(a.id),
          hostId,
          name: String(a.name || 'Agent'),
          role: String(a.role || '开发助手'),
          engine: a.engine ? toUIEngineKey(String(a.engine)) : 'Antigravity',
          grad: typeof parsedProfile?.grad === 'number' ? parsedProfile.grad % GRADS.length : idx % GRADS.length,
          workspace: String(a.workspacePath || wsDefault),
          permissionMode:
            a.permissionMode === 'ask'
              ? 'ask'
              : a.permissionMode === 'readonly'
                ? 'readonly'
                : 'auto',
          status: (a.status as Agent['status']) || 'idle',
          ...(parsedProfile ? { profile: parsedProfile } : {}),
          ...(rawTrusted.length > 0 ? { trustedRelayTargets: rawTrusted } : {}),
          ...(a.isPlatformAdmin ? { isPlatformAdmin: true } : {}),
        };
      });

      const prevThreadsById = new Map(get().threads.map((th) => [th.id, th]));
      const rawActiveAdminPerms = Array.isArray(b.activeAdminPermissions)
        ? (b.activeAdminPermissions as Array<Record<string, unknown>>)
        : [];
      const activeAdminPermsByThread = new Map<string, Array<Record<string, unknown>>>();
      for (const perm of rawActiveAdminPerms) {
        const ptid = String(perm.threadId || '').trim();
        if (!ptid) continue;
        const arr = activeAdminPermsByThread.get(ptid) ?? [];
        arr.push(perm);
        activeAdminPermsByThread.set(ptid, arr);
      }

      const newThreads: Thread[] = rawThreads.map((t) => {
        const mapFrom = (f: string) =>
          f === 'user' || f === 'system' || f === 'relay' ? f : `${hostId}:${f}`;
        const rawTid = String(t.id);
        const fullTid = `${hostId}:${rawTid}`;
        const rawMsgs = (t.messages as Array<Record<string, unknown>>) || [];
        const messages: ChatMessage[] = rawMsgs.map((m, idx) => {
          const relayMeta = mapRelayMetaFromWire(hostId, m.relayMeta);
          const relayReceipts = mapRelayReceiptsFromWire(hostId, m.relayReceipts);
          const adminReceipts = mapAdminReceiptsFromWire(hostId, m.adminReceipts);
          const workflowMeta = mapWorkflowMetaFromWire(m.workflowMeta);
          return {
            id: `${rawTid}_m_${idx}`,
            from: mapFrom(String(m.from || 'system')),
            engine: m.engine ? toUIEngineKey(String(m.engine)) : undefined,
            text: String(m.text || ''),
            steps: m.steps ? String(m.steps) : undefined,
            attachments: Array.isArray(m.attachments) ? (m.attachments as MessageAttachment[]) : undefined,
            citations: Array.isArray(m.citations) ? (m.citations as MemoryCitation[]) : undefined,
            ...(relayMeta ? { relayMeta } : {}),
            ...(relayReceipts ? { relayReceipts } : {}),
            ...(adminReceipts ? { adminReceipts } : {}),
            ...(workflowMeta ? { workflowMeta } : {}),
            ...(typeof m.clientMsgId === 'string' && m.clientMsgId ? { clientMsgId: m.clientMsgId } : {}),
            ...(typeof m.needsUserAction === 'boolean' ? { needsUserAction: m.needsUserAction } : {}),
            ...(typeof m.ts === 'number' && m.ts > 0 ? { ts: m.ts } : {}),
          };
        });

        const typing: string[] = [];
        const liveTurn = activeByThread.get(rawTid);
        if (liveTurn && liveTurn.agentId) {
          const fullAid = `${hostId}:${String(liveTurn.agentId)}`;
          typing.push(fullAid);
          const streamKey = `${fullTid}:${fullAid}`;
          const liveMsgId = streamingMsgId[streamKey] || `live_${rawTid}_${String(liveTurn.startedAt || Date.now())}`;
          streamingMsgId[streamKey] = liveMsgId;
          let parsedWorkLog: WorkLogEntry[] | undefined;
          if (typeof liveTurn.steps === 'string' && liveTurn.steps.trim().startsWith('[')) {
            try {
              const arr = JSON.parse(liveTurn.steps) as Array<Record<string, unknown>>;
              if (Array.isArray(arr) && arr.length > 0) {
                parsedWorkLog = arr.map((s, i) => ({
                  id: String(s.id || `step_${i}`),
                  name: String(s.name || 'tool'),
                  summary: String(s.summary || s.name || ''),
                  status: (s.status as WorkLogEntry['status']) || 'running',
                  ts: Number(s.ts || Date.now()),
                }));
              }
            } catch {
              // ignore malformed steps JSON
            }
          }
          const liveReceipts = mapRelayReceiptsFromWire(hostId, liveTurn.relayReceipts);
          const liveAdminReceipts = mapAdminReceiptsFromWire(hostId, liveTurn.adminReceipts);
          messages.push({
            id: liveMsgId,
            from: fullAid,
            engine: liveTurn.engine ? toUIEngineKey(String(liveTurn.engine)) : 'Antigravity',
            text: String(liveTurn.text || ''),
            workLog: parsedWorkLog,
            citations: Array.isArray(liveTurn.citations) ? (liveTurn.citations as MemoryCitation[]) : undefined,
            ...(liveReceipts ? { relayReceipts: liveReceipts } : {}),
            ...(liveAdminReceipts ? { adminReceipts: liveAdminReceipts } : {}),
            streaming: true,
          });
        } else {
          // Fallback for older host nodes without activeTurns: keep local streaming bubble if agent is still working
          const prev = prevThreadsById.get(fullTid);
          const prevStreaming = prev?.messages.find((m) => m.streaming);
          const agentWorking =
            prevStreaming &&
            newAgents.some((a) => a.id === prevStreaming.from && (a.status === 'working' || a.status === 'waiting'));
          if (prevStreaming && agentWorking) {
            typing.push(prevStreaming.from);
            messages.push(prevStreaming);
          }
        }

        const pendingAdminPerms = activeAdminPermsByThread.get(rawTid);
        if (pendingAdminPerms && pendingAdminPerms.length > 0) {
          for (const perm of pendingAdminPerms) {
            const reqId = String(perm.requestId || '').trim();
            if (!reqId) continue;
            if (messages.some((m) => m.approval?.reqId === reqId)) continue;
            const rawAid = String(perm.agentId || t.agentId || '');
            const fullAid = rawAid ? `${hostId}:${rawAid}` : '';
            const permAgent = newAgents.find((a) => a.id === fullAid);
            const preview = mapAdminPlanPreviewFromWire(perm.adminPlanPreview);
            messages.push({
              id: `perm_sync_${reqId}`,
              from: fullAid || (t.agentId ? `${hostId}:${String(t.agentId)}` : 'system'),
              engine: permAgent?.engine || 'Antigravity',
              text: '',
              approval: {
                reqId,
                kind: 'platform_admin_plan',
                cmd: String(perm.summary || preview?.summary || ''),
                done: false,
                ...(preview ? { adminPlanPreview: preview } : {}),
              },
              ts: typeof perm.createdAt === 'number' && perm.createdAt > 0 ? perm.createdAt : Date.now(),
            });
          }
        }

        // Preserve in-session platform_admin_plan cards (resolved summaries or in-flight submissions)
        // across background host.sync refreshes triggered by agent.created/group.created.
        const prevThreadForAdmin = prevThreadsById.get(fullTid);
        if (prevThreadForAdmin) {
          const allAdminReceiptReqIds = new Set<string>();
          for (const msg of messages) {
            for (const rcpt of msg.adminReceipts ?? []) {
              if (rcpt.requestId) allAdminReceiptReqIds.add(rcpt.requestId);
            }
          }
          for (const pm of prevThreadForAdmin.messages) {
            if (pm.approval?.kind !== 'platform_admin_plan') continue;
            const reqId = pm.approval.reqId || '';
            if (reqId && messages.some((m) => m.approval?.reqId === reqId)) continue;
            if (pm.approval.done) {
              messages.push(pm);
            } else if (reqId && allAdminReceiptReqIds.has(reqId)) {
              messages.push({
                ...pm,
                approval: { ...pm.approval, done: true, decision: 'approved' },
              });
            } else if (
              liveTurn ||
              newAgents.some((a) => a.id === pm.from && (a.status === 'working' || a.status === 'waiting')) ||
              (typeof pm.ts === 'number' && Date.now() - pm.ts < 60_000)
            ) {
              // Keep in-flight submitting card across background host.sync bursts until permission.resolved arrives.
              messages.push(pm);
            }
          }
        }

        const workflow = mapWorkflowFromWire(hostId, t.workflow);
        const wireRelayMaxTurns =
          typeof t.relayMaxTurns === 'number' && t.relayMaxTurns > 0 ? t.relayMaxTurns : undefined;
        const wireRelayCheckpoint = mapRelayCheckpointFromWire(t.relayCheckpoint);
        const relayCheckpoint =
          wireRelayCheckpoint !== undefined
            ? wireRelayCheckpoint
            : prevThreadForAdmin && prevThreadForAdmin.relayCheckpoint !== undefined
              ? null
              : undefined;

        return {
          id: fullTid,
          rawId: rawTid,
          hostId,
          type: (t.type as 'dm' | 'group') || 'dm',
          name: String(t.name || ''),
          agentId: t.agentId ? `${hostId}:${String(t.agentId)}` : '',
          members: ((t.members as string[]) || []).map((m) => `${hostId}:${m}`),
          lead: t.leadAgentId ? `${hostId}:${String(t.leadAgentId)}` : '',
          workspaceId: t.workspaceId ? String(t.workspaceId) : undefined,
          workspace: String(t.workspacePath || wsDefault),
          isGitRepo: typeof t.isGitRepo === 'boolean' ? t.isGitRepo : undefined,
          changes: 0,
          writer: null,
          typing,
          ...(workflow ? { workflow } : {}),
          ...(wireRelayMaxTurns ? { relayMaxTurns: wireRelayMaxTurns } : {}),
          ...(relayCheckpoint !== undefined ? { relayCheckpoint } : {}),
          messages,
        };
      });

      const mergedAgents = [...get().agents.filter((a) => a.hostId !== hostId), ...newAgents];
      const mergedThreads = [...get().threads.filter((t) => t.hostId !== hostId), ...newThreads];
      const curActive = get().activeThreadId;
      const pendingTid = get().pendingSelectThreadId;
      const pendingHit =
        pendingTid && get().activeHostId === hostId && mergedThreads.some((t) => t.id === pendingTid);
      const stillValid = curActive && mergedThreads.some((t) => t.id === curActive && t.hostId === get().activeHostId);
      const first =
        mergedThreads.find((t) => t.type === 'group' && t.hostId === hostId) ??
        mergedThreads.find((t) => t.hostId === hostId) ??
        null;

      const patch: Partial<WorkspaceStore> = {
        agents: mergedAgents,
        threads: mergedThreads,
        creatingAgent: false,
        activeThreadId: pendingHit
          ? pendingTid
          : get().activeHostId === hostId && !stillValid
            ? first
              ? first.id
              : null
            : curActive,
        ...(pendingHit ? { pendingSelectThreadId: null } : {}),
      };
      if (Array.isArray(b.workspaces)) patch.workspaces = b.workspaces as WorkspaceInfo[];
      if (b.archiveStats && typeof b.archiveStats === 'object') patch.archiveStats = b.archiveStats as ArchiveStats;
      if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
      if (Array.isArray(b.skills)) {
        const localSkills = (b.skills as unknown[])
          .map(mapWireSkill)
          .filter((x): x is Skill => x !== null);
        const cloudOnly = get().skills.filter((s) => s.source !== 'official' && !s.mountedEngines);
        patch.skills = mergeSkills(cloudOnly, localSkills);
      }
      if (b.queuedMessages && typeof b.queuedMessages === 'object') {
        const nextQueues: Record<string, QueuedMessageItem[]> = {};
        for (const [k, v] of Object.entries(get().queuedMessages)) {
          if (!k.startsWith(`${hostId}:`)) nextQueues[k] = v;
        }
        for (const [rawTid, rawItems] of Object.entries(b.queuedMessages as Record<string, unknown>)) {
          if (Array.isArray(rawItems) && rawItems.length > 0) {
            nextQueues[`${hostId}:${rawTid}`] = rawItems as QueuedMessageItem[];
          }
        }
        patch.queuedMessages = nextQueues;
      }
      if (b.contextHealth && typeof b.contextHealth === 'object') {
        const nextMemories: Record<string, ThreadMemoryState> = { ...get().threadMemories };
        for (const [rawTid, rawHealth] of Object.entries(b.contextHealth as Record<string, unknown>)) {
          if (!rawTid || !rawHealth || typeof rawHealth !== 'object') continue;
          const fullTid = scopedThreadKey(hostId, rawTid);
          const existing = nextMemories[fullTid];
          nextMemories[fullTid] = {
            threadId: rawTid,
            items: existing?.items ?? [],
            epochs: existing?.epochs ?? [],
            health: mergeContextHealth(rawTid, existing?.health, rawHealth as Partial<ContextHealth>),
          };
        }
        patch.threadMemories = nextMemories;
      }

      if (get().activeHostId === hostId) {
        const userId = get().user?.id;
        const hostKey = `${userId || 'self-hosted'}:${hostId}`;
        const alreadyHydrated = get().readStateHydratedHostKey === hostKey;
        const baseLoaded = alreadyHydrated
          ? { map: get().readState, persisted: true }
          : loadHostReadState(userId, hostId);
        const reconciled = reconcileReadStateOnHostSync(
          newThreads,
          baseLoaded.map,
          baseLoaded.persisted,
        );
        const resolvedActiveTid = patch.activeThreadId as string | null;
        const readingActive =
          Boolean(resolvedActiveTid) &&
          viewerState.visible &&
          (typeof document === 'undefined' || !document.hidden) &&
          viewerState.atBottom;
        if (resolvedActiveTid && readingActive) {
          const activeT = newThreads.find((t) => t.id === resolvedActiveTid);
          if (activeT) {
            reconciled[resolvedActiveTid] = buildReadCursor(activeT);
          }
        }
        saveHostReadState(userId, hostId, reconciled);
        patch.readState = reconciled;
        patch.readStateHydratedHostKey = hostKey;
      }

      set(patch);
      // Recover any active or ready genesis session on this host after reconnect.
      hostWS.send('agent.genesis.status', '', '', {});
      return;
    }

    if (env.type === 'memory.state') {
      const stateObj = (b.state && typeof b.state === 'object' ? b.state : b) as Record<string, unknown>;
      const rawTid = String(b.threadId || stateObj.threadId || env.threadId || '');
      if (rawTid) {
        const fullTid = scopedThreadKey(hostId, rawTid);
        const prev = get().threadMemories[fullTid];
        const items = Array.isArray(stateObj.items) ? (stateObj.items as MemoryItem[]) : prev?.items ?? [];
        const epochs = Array.isArray(stateObj.epochs) ? (stateObj.epochs as SessionEpoch[]) : prev?.epochs ?? [];
        const injectedDocs = Array.isArray(stateObj.injectedDocs)
          ? (stateObj.injectedDocs as InjectedDocSummary[])
          : prev?.injectedDocs;
        const workspaceId =
          typeof stateObj.workspaceId === 'string' ? stateObj.workspaceId : prev?.workspaceId;
        const health =
          stateObj.health && typeof stateObj.health === 'object'
            ? mergeContextHealth(rawTid, prev?.health, stateObj.health as Partial<ContextHealth>)
            : prev?.health ?? makeDefaultContextHealth(rawTid);
        set({
          threadMemories: {
            ...get().threadMemories,
            [fullTid]: {
              threadId: rawTid,
              ...(workspaceId ? { workspaceId } : {}),
              items,
              epochs,
              health,
              ...(injectedDocs ? { injectedDocs } : {}),
            },
          },
        });
      }
      return;
    }

    if (env.type === 'context.health') {
      const healthObj = (b.health && typeof b.health === 'object' ? b.health : b) as Record<string, unknown>;
      const rawTid = String(b.threadId || healthObj.threadId || env.threadId || '');
      if (rawTid) {
        const fullTid = scopedThreadKey(hostId, rawTid);
        const prev = get().threadMemories[fullTid];
        set({
          threadMemories: {
            ...get().threadMemories,
            [fullTid]: {
              threadId: rawTid,
              items: prev?.items ?? [],
              epochs: prev?.epochs ?? [],
              health: mergeContextHealth(rawTid, prev?.health, healthObj as Partial<ContextHealth>),
            },
          },
        });
      }
      return;
    }

    if (env.type === 'memory.handoff.result') {
      const rawTid = String(b.threadId || env.threadId || '');
      if (rawTid) {
        const fullTid = scopedThreadKey(hostId, rawTid);
        clearHandoffTimer(fullTid);
        clearHandoffTimer(rawTid);
        const nextLoading = { ...get().handoffLoading, [fullTid]: false };
        if (b.state && typeof b.state === 'object') {
          const st = b.state as Record<string, unknown>;
          const prev = get().threadMemories[fullTid];
          set({
            handoffLoading: nextLoading,
            threadMemories: {
              ...get().threadMemories,
              [fullTid]: {
                threadId: rawTid,
                items: Array.isArray(st.items) ? (st.items as MemoryItem[]) : prev?.items ?? [],
                epochs: Array.isArray(st.epochs) ? (st.epochs as SessionEpoch[]) : prev?.epochs ?? [],
                health:
                  st.health && typeof st.health === 'object'
                    ? mergeContextHealth(rawTid, prev?.health, st.health as Partial<ContextHealth>)
                    : prev?.health ?? makeDefaultContextHealth(rawTid),
              },
            },
          });
        } else {
          set({ handoffLoading: nextLoading });
        }
      } else {
        clearHandoffTimer();
        set({ handoffLoading: {} });
      }
      if (b.ok) {
        get().flash('已整理记忆，保留重点并开启新一轮对话');
      } else {
        get().flash(`整理失败：${String(b.error || b.message || '未知错误')}`);
      }
      return;
    }

    if (env.type === 'thread.queue.updated') {
      const rawTid = String(b.threadId || env.threadId || '');
      if (rawTid) {
        const fullTid = `${hostId}:${rawTid}`;
        const items = Array.isArray(b.items) ? (b.items as QueuedMessageItem[]) : [];
        set({
          queuedMessages: {
            ...get().queuedMessages,
            [fullTid]: items,
          },
        });
      }
      return;
    }

    if (env.type === 'thread.userMessages.committed') {
      const rawTid = String(b.threadId || env.threadId || '');
      const rawMsgs = Array.isArray(b.messages) ? (b.messages as Array<Record<string, unknown>>) : [];
      if (rawTid && rawMsgs.length > 0) {
        const fullTid = `${hostId}:${rawTid}`;
        const targetThread = get().threads.find((t) => t.id === fullTid);
        if (targetThread) {
          const prevQueue = get().queuedMessages[fullTid] || [];
          const res = reconcileCommittedUserMessages(targetThread.messages, prevQueue, rawMsgs);
          const patch: Partial<WorkspaceStore> = {};
          if (res.messagesChanged) {
            patch.threads = get().threads.map((t) =>
              t.id === fullTid ? { ...t, messages: res.nextMessages } : t,
            );
          }
          if (res.queueChanged) {
            patch.queuedMessages = {
              ...get().queuedMessages,
              [fullTid]: res.nextQueue,
            };
          }
          if (patch.threads || patch.queuedMessages) {
            set(patch);
          }
        }
      }
      return;
    }

    if (env.type === 'archive.state') {
      const patch: Partial<WorkspaceStore> = { archiveLoading: false };
      if (Array.isArray(b.workspaces)) patch.workspaces = b.workspaces as WorkspaceInfo[];
      if (b.stats && typeof b.stats === 'object') patch.archiveStats = b.stats as ArchiveStats;
      if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
      set(patch);
      return;
    }

    if (env.type === 'archive.list.result') {
      set({
        archiveLoading: false,
        workspaces: Array.isArray(b.workspaces) ? (b.workspaces as WorkspaceInfo[]) : get().workspaces,
        archiveSessions: Array.isArray(b.sessions) ? (b.sessions as ArchivedSession[]) : [],
        sharedDocs: Array.isArray(b.docs) ? (b.docs as SharedDoc[]) : get().sharedDocs,
        archiveStats: b.stats && typeof b.stats === 'object' ? (b.stats as ArchiveStats) : get().archiveStats,
      });
      return;
    }

    if (env.type === 'archive.preview.result') {
      const sid = String(b.sessionId || '');
      if (get().archivePreview.sessionId && get().archivePreview.sessionId !== sid) return;
      set({
        archivePreview: {
          loading: false,
          sessionId: sid,
          session: (b.session as ArchivedSession) || null,
          messages: Array.isArray(b.messages) ? (b.messages as ArchivePreviewMessage[]) : [],
          error: b.ok === false ? String(b.error || '读取预览失败') : undefined,
        },
      });
      return;
    }

    if (env.type === 'archive.adopt.result') {
      set({ adoptingSessionId: null });
      if (!b.ok) {
        get().flash(`接管失败：${String(b.error || '未知错误')}`);
        return;
      }
      const rawThread = b.thread as Record<string, unknown> | undefined;
      if (rawThread?.id) {
        set({ activeThreadId: `${hostId}:${String(rawThread.id)}` });
      }
      const sid = String(b.sessionId || '');
      if (sid && rawThread?.id) {
        set({
          archiveSessions: get().archiveSessions.map((s) =>
            s.id === sid ? { ...s, adoptedThreadId: String(rawThread.id) } : s,
          ),
        });
      }
      get().flash('已接管历史会话，现在可以直接继续对话');
      return;
    }

    if (env.type === 'doc.list.result') {
      if (Array.isArray(b.docs)) set({ sharedDocs: b.docs as SharedDoc[] });
      return;
    }

    if (env.type === 'doc.read.result') {
      set({
        docReader: {
          loading: false,
          docId: String(b.docId || ''),
          doc: (b.doc as SharedDoc) || null,
          content: String(b.content || ''),
          error: b.ok === false ? String(b.error || '无法读取文档') : undefined,
        },
      });
      return;
    }

    if (env.type === 'doc.save.result') {
      if (!b.ok) {
        get().flash(`保存失败：${String(b.error || '')}`);
        return;
      }
      const patch: Partial<WorkspaceStore> = {};
      if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
      if (b.stats && typeof b.stats === 'object') patch.archiveStats = b.stats as ArchiveStats;
      set(patch);
      get().flash('共享文档已保存，三引擎均可读取');
      return;
    }

    if (env.type === 'attachment.read.result') {
      const attId = String(b.attachmentId || '');
      if (!attId) return;
      const nextLoading = { ...get().attachmentLoading };
      delete nextLoading[attId];
      if (b.ok && typeof b.dataUrl === 'string' && b.dataUrl) {
        const nextText =
          b.isText && typeof b.textContent === 'string'
            ? { ...get().attachmentTextCache, [attId]: b.textContent }
            : get().attachmentTextCache;
        set({
          attachmentLoading: nextLoading,
          attachmentCache: { ...get().attachmentCache, [attId]: b.dataUrl },
          attachmentTextCache: nextText,
        });
      } else {
        set({ attachmentLoading: nextLoading });
      }
      return;
    }

    if (env.type === 'fs.readFile.chunk') {
      const viewer = get().localFileViewer;
      const p = String(b.path || '');
      const isDirectDl = Boolean(p && pendingDirectDownloads.has(p));
      const isViewerMatch = viewer.open && (!p || viewer.path === p);
      if (!isViewerMatch && !isDirectDl) return;
      const idx = Number(b.chunkIndex ?? -1);
      const total = Number(b.totalChunks ?? 0);
      const b64 = typeof b.dataBase64 === 'string' ? b.dataBase64 : '';
      if (idx < 0 || total <= 0 || !b64) return;
      const key = p || viewer.path;
      let entry = pendingFileChunks[key];
      if (!entry || entry.total !== total) {
        entry = {
          chunks: new Array<Uint8Array<ArrayBuffer> | null>(total).fill(null),
          received: 0,
          total,
          mimeType: String(b.mimeType || 'application/octet-stream'),
        };
        pendingFileChunks[key] = entry;
      }
      if (entry.chunks[idx] === null) {
        entry.chunks[idx] = base64ToBytes(b64);
        entry.received++;
      }
      if (isViewerMatch) {
        const pct = Math.min(99, Math.round((entry.received / total) * 100));
        set({
          localFileViewer: {
            ...viewer,
            loading: true,
            progress: pct,
            name: String(b.name || viewer.name),
            ext: String(b.ext || viewer.ext),
            mimeType: entry.mimeType,
            size: Number(b.size || viewer.size),
          },
        });
      }
      return;
    }

    if (env.type === 'fs.readFile.result') {
      const viewer = get().localFileViewer;
      const p = String(b.path || '');
      const directDl = p ? pendingDirectDownloads.get(p) : undefined;
      if (directDl) pendingDirectDownloads.delete(p);
      const isViewerMatch = viewer.open && (!p || viewer.path === p);
      if (!isViewerMatch && !directDl) return;
      if (!b.ok) {
        delete pendingFileChunks[p || viewer.path];
        if (isViewerMatch) {
          set({
            localFileViewer: { ...viewer, loading: false, progress: undefined, error: String(b.error || '读取本机文件失败') },
          });
        } else if (directDl) {
          set({
            localFileViewer: {
              ...emptyLocalFileViewer,
              open: true,
              loading: false,
              path: p,
              name: directDl.fileName,
              error: String(b.error || '读取本机文件失败'),
            },
          });
        }
        return;
      }
      const mimeType = String(b.mimeType || 'application/octet-stream');
      let dataUrl = typeof b.dataUrl === 'string' ? b.dataUrl : '';
      let createdBlobUrl = false;
      if (b.chunked) {
        const key = p || viewer.path;
        const entry = pendingFileChunks[key];
        delete pendingFileChunks[key];
        if (!entry || entry.received < entry.total) {
          if (isViewerMatch) {
            set({
              localFileViewer: { ...viewer, loading: false, progress: undefined, error: '分片传输未完整，请重试' },
            });
          }
          return;
        }
        const parts = entry.chunks.filter((c): c is Uint8Array<ArrayBuffer> => c !== null);
        const blob = new Blob(parts, { type: mimeType });
        if (isViewerMatch && viewer.dataUrl.startsWith('blob:')) {
          URL.revokeObjectURL(viewer.dataUrl);
        }
        dataUrl = URL.createObjectURL(blob);
        createdBlobUrl = true;
      }
      if (directDl && typeof document !== 'undefined') {
        let dlUrl = dataUrl;
        let tempBlobUrl = false;
        if (!dlUrl && typeof b.textContent === 'string') {
          const blob = new Blob([b.textContent], { type: mimeType || 'text/plain;charset=utf-8' });
          dlUrl = URL.createObjectURL(blob);
          tempBlobUrl = true;
        }
        if (dlUrl) {
          const a = document.createElement('a');
          a.href = dlUrl;
          a.download = directDl.fileName || String(b.name || 'file');
          a.rel = 'noopener';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          if (tempBlobUrl || (createdBlobUrl && !isViewerMatch)) {
            window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
          }
        }
        if (!isViewerMatch) return;
      }
      set({
        localFileViewer: {
          open: true,
          loading: false,
          progress: 100,
          path: p || viewer.path,
          name: String(b.name || viewer.name),
          ext: String(b.ext || viewer.ext),
          mimeType,
          size: Number(b.size || viewer.size || 0),
          modTimeMs: typeof b.modTimeMs === 'number' ? b.modTimeMs : viewer.modTimeMs,
          isText: Boolean(b.isText),
          textContent: typeof b.textContent === 'string' ? b.textContent : '',
          dataUrl,
          error: '',
        },
      });
      return;
    }

    if (env.type === 'fs.uploadFile.ack') {
      const reqId = String(b.requestId || '');
      const sess = pendingUploads.get(reqId);
      if (sess) {
        sess.onAck?.(Number(b.chunkIndex ?? -1), Boolean(b.ok), b.error ? String(b.error) : undefined);
      }
      return;
    }

    if (env.type === 'fs.uploadFile.result') {
      const reqId = String(b.requestId || '');
      const sess = pendingUploads.get(reqId);
      if (sess) {
        window.clearTimeout(sess.timer);
        pendingUploads.delete(reqId);
        const res: UploadLocalFileResult = {
          ok: Boolean(b.ok),
          dirPath: b.dirPath ? String(b.dirPath) : undefined,
          savedName: b.savedName ? String(b.savedName) : undefined,
          savedPath: b.savedPath ? String(b.savedPath) : undefined,
          renamed: Boolean(b.renamed),
          size: typeof b.size === 'number' ? b.size : undefined,
          modTimeMs: typeof b.modTimeMs === 'number' ? b.modTimeMs : undefined,
          error: b.error ? String(b.error) : undefined,
        };
        if (!res.ok) {
          sess.onAck?.(-1, false, res.error);
        }
        sess.resolveResult(res);
      }
      return;
    }

    if (env.type === 'fs.list.result') {
      set({
        localFS: {
          loading: false,
          path: String(b.path || get().localFS.path || ''),
          parentPath: String(b.parentPath || ''),
          isGitRepo: typeof b.isGitRepo === 'boolean' ? b.isGitRepo : undefined,
          shortcuts: Array.isArray(b.shortcuts) ? (b.shortcuts as LocalFSShortcut[]) : get().localFS.shortcuts,
          entries: Array.isArray(b.entries) ? (b.entries as LocalFSEntry[]) : [],
          error: b.ok ? '' : String(b.error || '无法读取本机目录'),
        },
      });
      return;
    }

    if (env.type === 'fs.readImage.result') {
      const p = String(b.path || '');
      if (!p) return;
      const nextLoading = { ...get().localImageLoading };
      delete nextLoading[p];
      if (b.ok && typeof b.dataUrl === 'string' && b.dataUrl) {
        // Keep RAM cache bounded (max 24 ephemeral images) so closing frees memory cleanly
        const prevEntries = Object.entries(get().localImageCache);
        const trimmed = prevEntries.length >= 24 ? prevEntries.slice(prevEntries.length - 23) : prevEntries;
        const nextCache: Record<string, LocalImageCacheItem> = Object.fromEntries(trimmed);
        nextCache[p] = {
          dataUrl: b.dataUrl,
          name: String(b.name || p.split('/').pop() || 'Image'),
          size: Number(b.size || 0),
          mimeType: String(b.mimeType || 'image/png'),
          modTimeMs: Number(b.modTimeMs || 0),
        };
        const viewer = get().localImageViewer;
        set({
          localImageLoading: nextLoading,
          localImageCache: nextCache,
          localImageViewer: viewer.open && viewer.path === p ? { ...viewer, error: '' } : viewer,
        });
      } else {
        const viewer = get().localImageViewer;
        set({
          localImageLoading: nextLoading,
          localImageViewer:
            viewer.open && viewer.path === p
              ? { ...viewer, error: String(b.error || '读取本机图片失败') }
              : viewer,
        });
      }
      return;
    }

    if (env.type === 'thread.cleared') {
      set({ creatingAgent: false });
      const rawTid = String(b.threadId || env.threadId || '');
      if (rawTid) {
        const fullTid = scopedThreadKey(hostId, rawTid);
        const prevMem = get().threadMemories[fullTid];
        set({
          threadMemories: {
            ...get().threadMemories,
            [fullTid]: buildClearedThreadMemory(rawTid, prevMem),
          },
        });
        get().fetchThreadMemory(fullTid);
      }
      hostWS.send('host.sync', '', '', {});
      return;
    }

    if (env.type === 'agent.created') {
      if (b.source === 'platform_admin') {
        hostWS.send('host.sync', '', '', {});
        return;
      }
      const rawThread = b.thread as Record<string, unknown> | undefined;
      const rawTid = String(env.threadId || rawThread?.id || '');
      const isCreatingGroup = get().creatingGroup;
      set({
        creatingAgent: false,
        ...(rawTid && !isCreatingGroup ? { pendingSelectThreadId: `${hostId}:${rawTid}` } : {}),
      });
      hostWS.send('host.sync', '', '', {});
      return;
    }

    if (env.type === 'agent.updated' && b.agent && typeof b.agent === 'object') {
      const a = b.agent as Record<string, unknown>;
      const rawAid = String(a.id || env.agentId || '');
      if (rawAid) {
        const fullAid = `${hostId}:${rawAid}`;
        const nextTrusted = Array.isArray(a.trustedRelayTargets)
          ? (a.trustedRelayTargets as unknown[])
              .map((tid) => String(tid || '').trim())
              .filter(Boolean)
              .map((tid) => scopedThreadKey(hostId, tid))
          : undefined;
        const parsedProfile = a.profile !== undefined ? normalizeAgentProfile(a.profile as AgentProfile | undefined) : undefined;
        set({
          creatingAgent: false,
          agents: get().agents.map((x) =>
            x.id === fullAid
              ? {
                  ...x,
                  ...(a.name ? { name: String(a.name) } : {}),
                  ...(a.role ? { role: String(a.role) } : {}),
                  ...(a.permissionMode === 'ask' || a.permissionMode === 'readonly' || a.permissionMode === 'auto'
                    ? { permissionMode: a.permissionMode }
                    : {}),
                  ...(a.profile !== undefined ? { profile: parsedProfile } : {}),
                  ...(typeof parsedProfile?.grad === 'number' ? { grad: parsedProfile.grad % GRADS.length } : {}),
                  ...(nextTrusted !== undefined ? { trustedRelayTargets: nextTrusted } : {}),
                  ...(typeof a.isPlatformAdmin === 'boolean' ? { isPlatformAdmin: a.isPlatformAdmin } : {}),
                }
              : x,
          ),
        });
      }
      hostWS.send('host.sync', '', '', {});
      return;
    }

    if (env.type === 'relay.checkpoint.updated') {
      const rawTid = String(b.threadId || env.threadId || '');
      const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
      if (fullTid) {
        const nextCp = b.checkpoint ? (mapRelayCheckpointFromWire(b.checkpoint) ?? null) : null;
        set({
          threads: get().threads.map((t) =>
            t.id === fullTid ? { ...t, relayCheckpoint: nextCp } : t,
          ),
        });
        if (
          nextCp?.status === 'paused' &&
          viewerState.visible &&
          (typeof document === 'undefined' || !document.hidden) &&
          get().activeThreadId === fullTid &&
          viewerState.atBottom
        ) {
          get().markThreadRead(fullTid);
        }
      }
      return;
    }

    if (env.type === 'group.relayLimit.updated') {
      const rawTid = String(b.threadId || env.threadId || '');
      const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
      const maxTurns = extractRelayMaxTurnsFromWire(b);
      if (fullTid && maxTurns) {
        set({
          threads: get().threads.map((t) =>
            t.id === fullTid ? { ...t, relayMaxTurns: maxTurns } : t,
          ),
        });
      }
      return;
    }

    if (env.type === 'host.diagnostics.result') {
      clearDiagnosticsTimer(hostId);
      const prev = get().hostDiagnosticsByHostId[hostId];
      if (b.ok === false || !b.report) {
        set({
          hostDiagnosticsByHostId: {
            ...get().hostDiagnosticsByHostId,
            [hostId]: {
              ...prev,
              status: 'error',
              error: String(b.error || 'diagnostics_failed'),
              updatedAt: Date.now(),
            },
          },
        });
        return;
      }
      const report = mapDiagnosticsReportFromWire(b.report);
      if (!report) {
        set({
          hostDiagnosticsByHostId: {
            ...get().hostDiagnosticsByHostId,
            [hostId]: {
              ...prev,
              status: 'error',
              error: 'invalid_report',
              updatedAt: Date.now(),
            },
          },
        });
        return;
      }
      set({
        hostDiagnosticsByHostId: {
          ...get().hostDiagnosticsByHostId,
          [hostId]: {
            status: 'ready',
            report,
            updatedAt: Date.now(),
          },
        },
      });
      return;
    }

    if (env.type === 'workflow.updated') {
      const rawTid = String(b.threadId || env.threadId || '');
      const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
      const nextWf = mapWorkflowFromWire(hostId, b.workflow);
      const rawMetaUpdates = Array.isArray(b.messageMetaUpdates)
        ? (b.messageMetaUpdates as Array<Record<string, unknown>>)
        : [];
      if (fullTid && nextWf) {
        const prevThread = get().threads.find((t) => t.id === fullTid);
        const prevWfStatus = prevThread?.workflow?.status;
        set({
          threads: get().threads.map((t) => {
            if (t.id !== fullTid) return t;
            let nextMessages = t.messages;
            if (rawMetaUpdates.length > 0) {
              nextMessages = [...t.messages];
              for (const upd of rawMetaUpdates) {
                const rawFrom = String(upd.from || '');
                const fullFrom =
                  rawFrom === 'user' || rawFrom === 'system' || rawFrom === 'relay'
                    ? rawFrom
                    : `${hostId}:${rawFrom}`;
                const ts = typeof upd.ts === 'number' ? upd.ts : 0;
                const parsedMeta = mapWorkflowMetaFromWire(upd.workflowMeta);
                if (!parsedMeta) continue;
                let idx = -1;
                if (ts > 0) {
                  for (let i = nextMessages.length - 1; i >= 0; i--) {
                    const m = nextMessages[i];
                    if (m.from === fullFrom && m.ts && Math.abs(m.ts - ts) <= 2000) {
                      idx = i;
                      break;
                    }
                  }
                }
                if (idx < 0) {
                  for (let i = nextMessages.length - 1; i >= 0; i--) {
                    const m = nextMessages[i];
                    if (m.from === fullFrom && !m.streaming) {
                      idx = i;
                      break;
                    }
                  }
                }
                if (idx >= 0) {
                  nextMessages[idx] = { ...nextMessages[idx], workflowMeta: parsedMeta };
                }
              }
            }
            return { ...t, workflow: nextWf, messages: nextMessages };
          }),
        });
        if (
          prevWfStatus !== nextWf.status &&
          (nextWf.status === 'waiting_approval' || nextWf.status === 'blocked')
        ) {
          clearCompletionTimer(fullTid);
          if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
            const freshThread = get().threads.find((t) => t.id === fullTid);
            const payload = buildDesensitizedNotification(
              'workflow_gate',
              resolveThreadDisplayName(freshThread, get().agents),
              undefined,
              getNotificationLang(),
            );
            showDesktopNotification(
              { ...payload, tag: `musedesk-thread-${fullTid}` },
              () => get().requestJumpToThread(fullTid, 'workflow_gate'),
            );
          }
        }
      }
      return;
    }

    if (env.type === 'group.create.failed') {
      clearCreateGroupTimer();
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      const errMsg =
        String(b.error || '').trim() ||
        (isZh ? '组建项目群失败，请检查提示后重试' : 'Failed to create group. Check the details and try again.');
      set({ creatingGroup: false, createGroupError: errMsg });
      return;
    }

    if (
      env.type === 'group.created' ||
      env.type === 'group.updated' ||
      env.type === 'agent.updated' ||
      env.type === 'agent.deleted' ||
      env.type === 'group.deleted'
    ) {
      if (env.type === 'group.created') {
        if (b.source === 'platform_admin') {
          hostWS.send('host.sync', '', '', {});
          return;
        }
        clearCreateGroupTimer();
        const rawTid =
          b.thread && typeof b.thread === 'object'
            ? String((b.thread as Record<string, unknown>).id || env.threadId || '')
            : String(env.threadId || '');
        set({
          creatingAgent: false,
          creatingGroup: false,
          createGroupError: null,
          ...(rawTid ? { pendingSelectThreadId: scopedThreadKey(hostId, rawTid) } : {}),
        });
        hostWS.send('host.sync', '', '', {});
        return;
      }
      set({ creatingAgent: false });
      hostWS.send('host.sync', '', '', {});
      return;
    }

    if (env.type === 'workspace.diff.result' && b.diff) {
      const d = b.diff as { branch?: string; changedFiles?: string[]; diffText?: string };
      const rawTid = String(env.threadId || '');
      const diffThreadId = rawTid ? scopedThreadKey(hostId, rawTid) : get().diff.threadId;
      set({
        diff: {
          loading: false,
          threadId: diffThreadId,
          branch: d.branch || 'HEAD',
          changedFiles: d.changedFiles || [],
          diffText: d.diffText || '',
        },
      });
      return;
    }

    if (env.type === 'workspace.commit.result') {
      const ok = Boolean(b.ok);
      get().flash(ok ? '代码已在主机提交' : `提交失败：${String(b.error || '')}`);
      if (ok && get().activeThreadId) {
        set({
          threads: get().threads.map((t) => (t.id === get().activeThreadId ? { ...t, changes: 0 } : t)),
        });
      }
      return;
    }

    if (env.type === 'workspaces.updated' && Array.isArray(b.workspaces)) {
      set({ workspaces: b.workspaces as WorkspaceInfo[] });
      return;
    }

    if (env.type === 'workspace.updateConfig.result') {
      const ok = Boolean(b.ok);
      get().flash(ok ? '已保存空间隔离与身份设置' : `保存失败：${String(b.error || '')}`);
      return;
    }

    if (env.type === 'workspace.create.result') {
      const ok = Boolean(b.ok);
      if (ok) {
        const ws = b.workspace as WorkspaceInfo | undefined;
        const copied = typeof b.copiedStyle === 'number' ? b.copiedStyle : 0;
        if (ws?.id) {
          set({ selectedWorkspaceId: ws.id });
        }
        get().flash(copied > 0 ? `已创建隔离空间，并单向复制 ${copied} 条沟通风格规则` : '已创建隔离空间');
      } else {
        get().flash(`创建空间失败：${String(b.error || '')}`);
      }
      return;
    }

    if (env.type === 'workspace.copyStyle.result') {
      const ok = Boolean(b.ok);
      const copied = typeof b.copied === 'number' ? b.copied : 0;
      get().flash(
        ok
          ? copied > 0
            ? `已单向复制 ${copied} 条沟通风格规则快照（与原空间零联动）`
            : '来源空间暂无可复制的沟通风格规则'
          : `复制风格快照失败：${String(b.error || '')}`,
      );
      return;
    }

    if (env.type !== 'agent.event') return;

    if (b.kind === 'quota.updated' && b.quota) {
      const q = b.quota as RawQuotaPayload;
      if (!q.engine) return;
      const ui = toUIEngineKey(q.engine);
      if (!ui) return;
      const usage = parseQuotaToUsage(q);
      const isBuiltin = isBuiltinEngine(q.engine);

      set({
        probingEngines: false,
        hosts: get().hosts.map((h) => {
          if (h.id !== hostId) return h;
          const prevEng = h.engines[ui];
          return {
            ...h,
            engines: {
              ...h.engines,
              [ui]: {
                ...prevEng,
                logged: Boolean(q.loggedIn),
                installed: true,
                account: q.accountLabel || prevEng?.model || (q.loggedIn ? (isBuiltin ? '已登录' : '就绪') : ''),
              },
            },
            usage: {
              ...h.usage,
              [ui]: usage,
            },
          };
        }),
      });
      return;
    }

    const tid = `${hostId}:${env.threadId || ''}`;
    const aid = env.agentId ? `${hostId}:${env.agentId}` : '';
    const streamKey = `${tid}:${aid}`;
    const agent = aid ? get().agents.find((a) => a.id === aid) : undefined;

    const isActivelyReading = (targetTid: string) =>
      viewerState.visible &&
      (typeof document === 'undefined' || !document.hidden) &&
      get().activeThreadId === targetTid &&
      viewerState.atBottom;

    if (b.kind === 'turn.started') {
      clearCompletionTimer(tid);
      const prevStreamingId = streamingMsgId[streamKey];
      delete streamingMsgId[streamKey];
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'working' } : a)),
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const nextTyping = aid && !t.typing.includes(aid) ? [...t.typing, aid] : t.typing;
          const nextMessages = prevStreamingId
            ? t.messages.map((m) =>
                m.id === prevStreamingId
                  ? {
                      ...m,
                      streaming: false,
                      ts: m.ts || Date.now(),
                      workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                    }
                  : m,
              )
            : t.messages;
          return { ...t, typing: nextTyping, messages: nextMessages };
        }),
      });
    } else if (b.kind === 'message.delta' && b.delta) {
      clearCompletionTimer(tid);
      const delta = String(b.delta);
      const existingId = streamingMsgId[streamKey];
      set({
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const typing = t.typing.filter((x) => x !== aid);
          if (existingId && t.messages.some((m) => m.id === existingId)) {
            return {
              ...t,
              typing,
              messages: t.messages.map((m) => (m.id === existingId ? { ...m, text: m.text + delta, streaming: true } : m)),
            };
          }
          const now = Date.now();
          const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: delta, streaming: true, ts: now },
            ],
          };
        }),
      });
    } else if (b.kind === 'thought.delta' && b.delta) {
      clearCompletionTimer(tid);
      const delta = String(b.delta);
      const existingId = streamingMsgId[streamKey];
      set({
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const typing = t.typing.filter((x) => x !== aid);
          if (existingId && t.messages.some((m) => m.id === existingId)) {
            return {
              ...t,
              typing,
              messages: t.messages.map((m) =>
                m.id === existingId ? { ...m, thought: (m.thought || '') + delta, streaming: true } : m,
              ),
            };
          }
          const now = Date.now();
          const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', thought: delta, streaming: true, ts: now },
            ],
          };
        }),
      });
    } else if (b.kind === 'attachment.added' && Array.isArray(b.attachments)) {
      const incoming = b.attachments as MessageAttachment[];
      const nextCache = { ...get().attachmentCache };
      for (const att of incoming) {
        if (att.id && att.previewUrl) {
          nextCache[att.id] = att.previewUrl;
        }
      }
      const existingId = streamingMsgId[streamKey];
      set({
        attachmentCache: nextCache,
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const typing = t.typing.filter((x) => x !== aid);
          if (existingId && t.messages.some((m) => m.id === existingId)) {
            return {
              ...t,
              typing,
              messages: t.messages.map((m) => {
                if (m.id !== existingId) return m;
                const prev = m.attachments ?? [];
                const seen = new Set(prev.map((x) => x.id));
                const merged = [...prev, ...incoming.filter((x) => !seen.has(x.id))];
                return { ...m, attachments: merged };
              }),
            };
          }
          const now = Date.now();
          const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', attachments: incoming, ts: now },
            ],
          };
        }),
      });
    } else if (b.kind === 'memory.retrieved' && Array.isArray(b.citations)) {
      const citations = b.citations as MemoryCitation[];
      const existingId = streamingMsgId[streamKey];
      set({
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          if (existingId && t.messages.some((m) => m.id === existingId)) {
            return {
              ...t,
              messages: t.messages.map((m) => (m.id === existingId ? { ...m, citations } : m)),
            };
          }
          const now = Date.now();
          const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', citations, ts: now },
            ],
          };
        }),
      });
    } else if (b.kind === 'tool.started' || b.kind === 'tool.completed') {
      const callId = String(b.callId || `step_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`);
      const name = String(b.name || 'tool');
      const stepText = String(b.summary || b.name || '').trim();
      const nextStatus: WorkLogEntry['status'] =
        b.kind === 'tool.started' ? 'running' : b.ok === false ? 'failed' : 'done';
      const existingId = streamingMsgId[streamKey];
      const mergeWorkLog = (prev: WorkLogEntry[] | undefined): WorkLogEntry[] => {
        const list = prev ? [...prev] : [];
        const idx = list.findIndex((x) => x.id === callId);
        if (idx >= 0) {
          list[idx] = {
            ...list[idx],
            name: name || list[idx].name,
            summary: stepText || list[idx].summary,
            status: nextStatus,
          };
          return list;
        }
        return [
          ...list,
          { id: callId, name, summary: stepText || name, status: nextStatus, ts: Date.now() },
        ];
      };
      set({
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const typing = t.typing.filter((x) => x !== aid);
          if (existingId && t.messages.some((m) => m.id === existingId)) {
            return {
              ...t,
              typing,
              messages: t.messages.map((m) =>
                m.id === existingId
                  ? { ...m, workLog: mergeWorkLog(m.workLog), streaming: true }
                  : m,
              ),
            };
          }
          const now = Date.now();
          const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              {
                id: newId,
                from: aid || t.agentId,
                engine: agent?.engine || 'Antigravity',
                text: '',
                workLog: mergeWorkLog(undefined),
                streaming: true,
                ts: now,
              },
            ],
          };
        }),
      });
    } else if (b.kind === 'permission.requested') {
      clearCompletionTimer(tid);
      const permKind =
        b.permissionKind === 'platform_admin_plan' || b.action === 'platform_admin_plan'
          ? 'platform_admin_plan'
          : b.permissionKind === 'relay_handoff' || b.action === 'relay_handoff'
            ? 'relay_handoff'
            : b.permissionKind === 'file_write'
              ? 'file_write'
              : b.permissionKind === 'command'
                ? 'command'
                : undefined;
      const relayPreview = mapRelayPreviewFromWire(hostId, b.relayPreview);
      const adminPlanPreview = mapAdminPlanPreviewFromWire(b.adminPlanPreview);
      const now = Date.now();
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'waiting' } : a)),
        threads: get().threads.map((t) =>
          t.id === tid
            ? {
                ...t,
                typing: t.typing.filter((x) => x !== aid),
                messages: [
                  ...t.messages,
                  {
                    id: `perm_${now}_${Math.random().toString(36).slice(2, 6)}`,
                    from: aid || t.agentId,
                    engine: agent?.engine || 'Antigravity',
                    text:
                      permKind === 'relay_handoff' || permKind === 'platform_admin_plan'
                        ? ''
                        : String(b.action || '需要你确认执行操作'),
                    approval: {
                      reqId: String(b.requestId || ''),
                      ...(permKind ? { kind: permKind } : {}),
                      cmd: String(b.command || adminPlanPreview?.summary || b.action || ''),
                      done: false,
                      ...(relayPreview ? { relayPreview } : {}),
                      ...(adminPlanPreview ? { adminPlanPreview } : {}),
                    },
                    ts: now,
                  },
                ],
              }
            : t,
        ),
      });
      if (isActivelyReading(tid)) {
        get().markThreadRead(tid);
      }
      if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
        const freshThread = get().threads.find((t) => t.id === tid);
        const payload = buildDesensitizedNotification(
          'approval',
          resolveThreadDisplayName(freshThread, get().agents),
          agent?.name,
          getNotificationLang(),
        );
        showDesktopNotification(
          { ...payload, tag: `musedesk-thread-${tid}` },
          () => get().requestJumpToThread(tid, 'approval'),
        );
      }
    } else if (b.kind === 'permission.resolved') {
      const reqId = String(b.requestId || '').trim();
      const decision: 'approved' | 'declined' | 'interrupted' =
        b.decision === 'approved'
          ? 'approved'
          : b.decision === 'interrupted'
            ? 'interrupted'
            : 'declined';
      if (reqId) {
        set({
          agents: get().agents.map((a) => {
            if (a.id !== aid || a.status !== 'waiting') return a;
            return { ...a, status: decision === 'interrupted' ? 'idle' : 'working' };
          }),
          threads: get().threads.map((t) => {
            if (t.id !== tid) return t;
            return {
              ...t,
              messages: t.messages.map((m) =>
                m.approval?.reqId === reqId
                  ? { ...m, approval: { ...m.approval, done: true, decision } }
                  : m,
              ),
            };
          }),
        });
      }
    } else if (b.kind === 'admin.receipt' && b.receipt) {
      const receipt = mapAdminReceiptFromWire(hostId, b.receipt);
      if (receipt) {
        const existingId = streamingMsgId[streamKey];
        set({
          threads: get().threads.map((t) => {
            if (t.id !== tid) return t;
            const appendUnique = (prev?: AdminReceipt[]) => {
              const list = prev ?? [];
              if (list.some((r) => r.id === receipt.id)) return list;
              return [...list, receipt];
            };
            if (existingId && t.messages.some((m) => m.id === existingId)) {
              return {
                ...t,
                messages: t.messages.map((m) =>
                  m.id === existingId ? { ...m, adminReceipts: appendUnique(m.adminReceipts) } : m,
                ),
              };
            }
            const now = Date.now();
            const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
            streamingMsgId[streamKey] = newId;
            return {
              ...t,
              typing: t.typing.filter((x) => x !== aid),
              messages: [
                ...t.messages,
                {
                  id: newId,
                  from: aid || t.agentId,
                  engine: agent?.engine || 'Antigravity',
                  text: '',
                  adminReceipts: [receipt],
                  streaming: true,
                  ts: now,
                },
              ],
            };
          }),
        });
      }
    } else if (b.kind === 'relay.receipt' && b.receipt) {
      const receipt = mapRelayReceiptFromWire(hostId, b.receipt);
      if (receipt) {
        const existingId = streamingMsgId[streamKey];
        set({
          threads: get().threads.map((t) => {
            if (t.id !== tid) return t;
            const appendUnique = (prev?: RelayReceipt[]) => {
              const list = prev ?? [];
              if (list.some((r) => r.id === receipt.id)) return list;
              return [...list, receipt];
            };
            if (existingId && t.messages.some((m) => m.id === existingId)) {
              return {
                ...t,
                messages: t.messages.map((m) =>
                  m.id === existingId ? { ...m, relayReceipts: appendUnique(m.relayReceipts) } : m,
                ),
              };
            }
            const now = Date.now();
            const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
            streamingMsgId[streamKey] = newId;
            return {
              ...t,
              typing: t.typing.filter((x) => x !== aid),
              messages: [
                ...t.messages,
                {
                  id: newId,
                  from: aid || t.agentId,
                  engine: agent?.engine || 'Antigravity',
                  text: '',
                  relayReceipts: [receipt],
                  streaming: true,
                  ts: now,
                },
              ],
            };
          }),
        });
      }
    } else if (b.kind === 'relay.message' && b.message && typeof b.message === 'object') {
      const rawMsg = b.message as Record<string, unknown>;
      const relayMeta = mapRelayMetaFromWire(hostId, rawMsg.relayMeta);
      const now = Date.now();
      const msgId = String(rawMsg.id || `rmsg_${now}_${Math.random().toString(36).slice(2, 6)}`);
      const msgText = String(rawMsg.text || '');
      const msgTs = typeof rawMsg.ts === 'number' && rawMsg.ts > 0 ? rawMsg.ts : now;
      if (relayMeta) {
        set({
          threads: get().threads.map((t) => {
            if (t.id !== tid) return t;
            const dup = t.messages.some(
              (m) =>
                m.id === msgId ||
                (m.relayMeta &&
                  relayMeta.correlationId &&
                  m.relayMeta.correlationId === relayMeta.correlationId &&
                  m.relayMeta.fromAgentId === relayMeta.fromAgentId &&
                  m.text === msgText),
            );
            if (dup) return t;
            return {
              ...t,
              messages: [
                ...t.messages,
                {
                  id: msgId,
                  from: 'relay',
                  text: msgText,
                  relayMeta,
                  ts: msgTs,
                },
              ],
            };
          }),
        });
        if (isActivelyReading(tid)) {
          get().markThreadRead(tid);
        }
      }
    } else if (b.kind === 'files.changed') {
      set({
        threads: get().threads.map((t) => (t.id === tid ? { ...t, changes: Number(b.changedFiles || 0) } : t)),
      });
    } else if (b.kind === 'system.notice') {
      const notice = String(b.message || '').trim();
      const workflowMeta = mapWorkflowMetaFromWire(b.workflowMeta);
      if (notice) {
        set({
          threads: get().threads.map((t) =>
            t.id === tid
              ? {
                  ...t,
                  messages: [
                    ...t.messages,
                    {
                      id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      from: 'system',
                      text: notice,
                      ...(workflowMeta ? { workflowMeta } : {}),
                      ts: Date.now(),
                    },
                  ],
                }
              : t,
          ),
        });
        if (workflowMeta?.kind === 'deliverable' && isActivelyReading(tid)) {
          get().markThreadRead(tid);
        }
      }
    } else if (b.kind === 'error') {
      const now = Date.now();
      const errCode = String(b.code || '').trim();
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'idle' } : a)),
        threads: get().threads.map((t) =>
          t.id === tid
            ? {
                ...t,
                typing: t.typing.filter((x) => x !== aid),
                messages: [
                  ...t.messages,
                  {
                    id: `err_${now}`,
                    from: 'system',
                    text: `提示：${String(b.message || b.code || '执行异常')}`,
                    ...(errCode ? { errorCode: errCode } : {}),
                    ts: now,
                  },
                ],
              }
            : t,
        ),
      });
      if (errCode === 'relay_limit_reached') {
        clearCompletionTimer(tid);
        if (isActivelyReading(tid)) {
          get().markThreadRead(tid);
        }
        if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
          const freshThread = get().threads.find((t) => t.id === tid);
          const payload = buildDesensitizedNotification(
            'relay_paused',
            resolveThreadDisplayName(freshThread, get().agents),
            undefined,
            getNotificationLang(),
          );
          showDesktopNotification(
            { ...payload, tag: `musedesk-thread-${tid}` },
            () => get().requestJumpToThread(tid, 'relay_paused'),
          );
        }
      }
    } else if (b.kind === 'turn.completed') {
      const finishedId = streamingMsgId[streamKey];
      delete streamingMsgId[streamKey];
      const isInterrupted = String(b.status || '') === 'interrupted';
      const now = Date.now();
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'idle' } : a)),
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const hasPendingApproval = t.messages.some(
            (m) => m.approval && !m.approval.done && (isInterrupted || !aid || m.from === aid),
          );
          if (!finishedId && !hasPendingApproval) {
            return {
              ...t,
              typing: t.typing.filter((x) => x !== aid),
            };
          }
          return {
            ...t,
            typing: t.typing.filter((x) => x !== aid),
            messages: t.messages.map((m) => {
              const isFinishedStream = Boolean(finishedId && m.id === finishedId);
              const shouldCloseApproval = Boolean(
                m.approval && !m.approval.done && (isInterrupted || !aid || m.from === aid),
              );
              if (!isFinishedStream && !shouldCloseApproval) return m;
              return {
                ...m,
                ...(isFinishedStream
                  ? {
                      streaming: false,
                      ts: m.ts || now,
                      ...(typeof b.needsUserAction === 'boolean' ? { needsUserAction: b.needsUserAction } : {}),
                      workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                    }
                  : {}),
                ...(shouldCloseApproval && m.approval
                  ? {
                      approval: {
                        ...m.approval,
                        done: true,
                        ...(m.approval.kind === 'platform_admin_plan'
                          ? { decision: m.approval.decision ?? (isInterrupted ? 'interrupted' : 'declined') }
                          : {}),
                      },
                    }
                  : {}),
              };
            }),
          };
        }),
      });
      if (isInterrupted) {
        clearCompletionTimer(tid);
      } else if (isActivelyReading(tid)) {
        clearCompletionTimer(tid);
        get().markThreadRead(tid);
      } else {
        clearCompletionTimer(tid);
        const timer = setTimeout(() => {
          completionDebounceTimers.delete(tid);
          const st = get();
          const freshThread = st.threads.find((t) => t.id === tid);
          if (!freshThread) return;
          const info = computeThreadAttention(freshThread, st.readState[tid], st.workspaces);
          if (
            !shouldEmitCompletionNotification(
              freshThread,
              info.unreadCount,
              isActivelyReading(tid),
              st.notifyLevel,
              info.kind,
            )
          ) {
            return;
          }
          if (!shouldPushBrowserNotification()) return;
          let senderName = aid ? st.agents.find((a) => a.id === aid)?.name : undefined;
          if (!senderName) {
            for (let i = freshThread.messages.length - 1; i >= 0; i -= 1) {
              const fm = freshThread.messages[i];
              if (fm.from !== 'user' && fm.from !== 'system' && fm.from !== 'relay') {
                senderName = st.agents.find((a) => a.id === fm.from)?.name;
                break;
              }
            }
          }
          const notifKind = info.kind === 'reply_needed' ? 'reply_needed' : 'unread';
          const payload = buildDesensitizedNotification(
            notifKind,
            resolveThreadDisplayName(freshThread, st.agents),
            senderName,
            getNotificationLang(),
          );
          showDesktopNotification(
            { ...payload, tag: `musedesk-thread-${tid}` },
            () => get().requestJumpToThread(tid, notifKind),
          );
        }, COMPLETION_DEBOUNCE_MS);
        completionDebounceTimers.set(tid, timer);
      }
    }
  },
}));
