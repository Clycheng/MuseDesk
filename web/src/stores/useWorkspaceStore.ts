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
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import { useI18nStore } from '@/lib/i18n';
import type {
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
  EngineInfo,
  EngineKey,
  Host,
  MemoryCitation,
  MemoryItem,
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
  flashText: string | null;
  diff: DiffState;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  creatingAgent: boolean;
  creatingGroup: boolean;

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

  boot: () => Promise<void>;
  syncServer: (preferredHostId?: string) => Promise<void>;
  setUser: (user: User | null) => void;
  logout: () => Promise<void>;
  selectHost: (hostId: string) => void;
  selectThread: (threadId: string | null) => void;
  selectWorkspace: (wsId: string) => void;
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
  createAgent: (name: string, role: string, engine: EngineKey, workspacePath?: string, profile?: AgentProfile) => boolean;
  switchAgentEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  setAgentPermission: (agentId: string, mode: 'auto' | 'ask' | 'readonly') => void;
  setAgentWorkspace: (agentId: string, workspacePath: string) => void;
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
  createGroup: (name: string, memberRawIds: string[], leadRawId: string, workspacePath?: string) => boolean;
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
  triggerContextHandoff: (threadId: string) => void;
  setAutoHandoff: (threadId: string, enabled: boolean) => boolean;

  installSkill: (source: string) => Promise<boolean>;
  toggleSkill: (name: string, enabled: boolean) => Promise<void>;
  deleteSkill: (name: string) => Promise<void>;
  deleteHost: (hostId: string) => Promise<boolean>;
  handleEnvelope: (env: WsEnvelope) => void;
}

let flashTimer: number | null = null;
const streamingMsgId: Record<string, string> = {};
const handoffTimers: Record<string, number> = {};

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
  flashText: null,
  diff: { loading: false, branch: '', changedFiles: [], diffText: '' },
  wsStatus: 'idle',
  probingEngines: false,
  creatingAgent: false,
  creatingGroup: false,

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

  setUser: (user) => set({ user }),

  syncServer: async (preferredHostId) => {
    const identity = await api.checkSession();
    if (!identity) {
      hostWS.disconnect();
      clearHandoffTimer();
      set({
        user: null,
        hosts: [],
        activeHostId: '',
        agents: [],
        threads: [],
        activeThreadId: null,
        pendingSelectThreadId: null,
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

    const [skRes, hostRes] = await Promise.all([api.listSkills(), api.listHosts()]);
    const skills: Skill[] = skRes.ok && Array.isArray(skRes.data.skills)
      ? skRes.data.skills.map((s) => ({
          name: s.name,
          source: s.source,
          description: s.description || (s.source ? `来自 ${s.source}` : ''),
          enabled: s.enabled !== false,
        }))
      : [];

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
      set({ user: identity, skills, hosts: [], activeHostId: '', agents: [], threads: [], activeThreadId: null });
      return;
    }

    const curHost = get().activeHostId;
    const nextHostId =
      preferredHostId && hosts.some((h) => h.id === preferredHostId)
        ? preferredHostId
        : hosts.some((h) => h.id === curHost)
          ? curHost
          : hosts[0].id;

    set({ user: identity, skills, hosts, activeHostId: nextHostId });

    if (hostWS.currentHostId() !== nextHostId) {
      set({ probingEngines: true });
      hostWS.connect(
        nextHostId,
        (env) => get().handleEnvelope(env),
        (status) => {
          if (status !== 'connected') {
            rejectAllPendingUploads('主机连接已断开，上传中断，请重连后重试');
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
      wsStatus: 'idle',
      probingEngines: false,
      creatingAgent: false,
      creatingGroup: false,
      workspaces: [],
      selectedWorkspaceId: 'all',
      archiveStats: emptyArchiveStats,
      archiveSessions: [],
      sharedDocs: [],
      threadMemories: {},
      handoffLoading: {},
    });
  },

  selectHost: (hostId) => {
    clearHandoffTimer();
    rejectAllPendingUploads('已切换主机，上传取消');
    if (!hostId) {
      hostWS.disconnect();
      set({
        activeHostId: '',
        activeThreadId: null,
        wsStatus: 'idle',
        probingEngines: false,
        workspaces: [],
        archiveStats: emptyArchiveStats,
        archiveSessions: [],
        sharedDocs: [],
        threadMemories: {},
        handoffLoading: {},
      });
      return;
    }
    const { threads, hosts } = get();
    const first =
      threads.find((t) => t.type === 'group' && t.hostId === hostId) ??
      threads.find((t) => t.hostId === hostId) ??
      null;
    set({
      activeHostId: hostId,
      activeThreadId: first ? first.id : null,
      pendingSelectThreadId: null,
      probingEngines: true,
      selectedWorkspaceId: 'all',
      workspaces: [],
      archiveStats: emptyArchiveStats,
      archiveSessions: [],
      sharedDocs: [],
      threadMemories: {},
      handoffLoading: {},
    });
    hostWS.connect(
      hostId,
      (env) => get().handleEnvelope(env),
      (status) => {
        if (status !== 'connected') {
          rejectAllPendingUploads('主机连接已断开，上传中断，请重连后重试');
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
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      from: 'user',
      text: displayText,
      ...(uiAtts.length > 0 ? { attachments: uiAtts } : {}),
    };
    const payload: Record<string, unknown> = {
      threadId: t.rawId || t.id,
      text: displayText,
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
    const isBusy =
      t.typing.length > 0 ||
      t.messages.some((m) => m.streaming) ||
      (t.type === 'dm' && get().agents.some((a) => a.id === t.agentId && a.status === 'working'));

    if (sent && isBusy) {
      const prevQ = get().queuedMessages[t.id] || [];
      const optItem: QueuedMessageItem = {
        id: `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: displayText,
        attachmentCount: attachments.length || undefined,
        enqueuedAt: Date.now(),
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
    const preview = msg.approval.relayPreview;
    const effectiveTrust = Boolean(allow && trustTarget && isRelayHandoff && !preview?.senderReadonly);
    hostWS.send('permission.answer', t.rawId || t.id, '', {
      requestId: msg.approval.reqId,
      allow,
      ...(effectiveTrust ? { trustTarget: true } : {}),
    });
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

  createAgent: (name, role, engine, workspacePath, profile) => {
    const normalizedProfile = normalizeAgentProfile(profile);
    const ok = hostWS.send('agent.create', '', '', {
      name,
      role,
      engine: toBackendEngineId(engine) || 'antigravity',
      ...(workspacePath ? { workspacePath } : {}),
      ...(normalizedProfile ? { profile: normalizedProfile } : {}),
    });
    if (!ok) {
      get().flash('主机当前未在线，无法创建 Agent');
      return false;
    }
    set({ creatingAgent: true });
    window.setTimeout(() => {
      if (get().creatingAgent) set({ creatingAgent: false });
    }, 8000);
    get().flash(`正在创建 ${name}…`);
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

  createGroup: (name, memberRawIds, leadRawId, workspacePath) => {
    const ok = hostWS.send('group.create', '', '', {
      name,
      members: memberRawIds,
      leadAgentId: leadRawId,
      ...(workspacePath ? { workspacePath } : {}),
    });
    if (!ok) {
      get().flash('主机当前未在线，无法创建群聊');
      return false;
    }
    set({ creatingGroup: true });
    window.setTimeout(() => {
      if (get().creatingGroup) set({ creatingGroup: false });
    }, 8000);
    get().flash('正在创建群聊…');
    return true;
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
    set({
      skills: get().skills.map((s) => (s.name === name ? { ...s, enabled } : s)),
    });
    await api.toggleSkill(name, enabled);
  },

  deleteSkill: async (name) => {
    const r = await api.deleteSkill(name);
    if (r.ok) {
      set({ skills: get().skills.filter((s) => s.name !== name) });
      get().flash(`已移除技能 ${name}`);
    }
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

    if (env.type === 'host.capabilities' && Array.isArray(b.engines)) {
      const rawEngines = b.engines as EngineInfo[];
      const mapped = mapEngineList(rawEngines);
      const catalog = normalizeEngineCatalog(rawEngines);
      const nv = typeof b.nodeVersion === 'string' ? b.nodeVersion.trim() : '';
      set({
        hosts: get().hosts.map((h) =>
          h.id === hostId ? { ...h, engines: mapped, engineCatalog: catalog, nodeVersion: nv || h.nodeVersion } : h,
        ),
        probingEngines: false,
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
          grad: idx % GRADS.length,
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
        };
      });

      const prevThreadsById = new Map(get().threads.map((th) => [th.id, th]));

      const newThreads: Thread[] = rawThreads.map((t) => {
        const mapFrom = (f: string) =>
          f === 'user' || f === 'system' || f === 'relay' ? f : `${hostId}:${f}`;
        const rawTid = String(t.id);
        const fullTid = `${hostId}:${rawTid}`;
        const rawMsgs = (t.messages as Array<Record<string, unknown>>) || [];
        const messages: ChatMessage[] = rawMsgs.map((m, idx) => {
          const relayMeta = mapRelayMetaFromWire(hostId, m.relayMeta);
          const relayReceipts = mapRelayReceiptsFromWire(hostId, m.relayReceipts);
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
          messages.push({
            id: liveMsgId,
            from: fullAid,
            engine: liveTurn.engine ? toUIEngineKey(String(liveTurn.engine)) : 'Antigravity',
            text: String(liveTurn.text || ''),
            workLog: parsedWorkLog,
            citations: Array.isArray(liveTurn.citations) ? (liveTurn.citations as MemoryCitation[]) : undefined,
            ...(liveReceipts ? { relayReceipts: liveReceipts } : {}),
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
        creatingGroup: false,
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

      set(patch);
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
        const health =
          stateObj.health && typeof stateObj.health === 'object'
            ? mergeContextHealth(rawTid, prev?.health, stateObj.health as Partial<ContextHealth>)
            : prev?.health ?? makeDefaultContextHealth(rawTid);
        set({
          threadMemories: {
            ...get().threadMemories,
            [fullTid]: {
              threadId: rawTid,
              items,
              epochs,
              health,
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
        const committed: ChatMessage[] = rawMsgs.map((m, i) => ({
          id: `uc_${Date.now()}_${i}`,
          from: 'user',
          text: String(m.text || ''),
          attachments: Array.isArray(m.attachments) ? (m.attachments as MessageAttachment[]) : undefined,
        }));
        set({
          threads: get().threads.map((t) =>
            t.id === fullTid ? { ...t, messages: [...t.messages, ...committed] } : t,
          ),
        });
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
      if (!viewer.open || (p && viewer.path !== p)) return;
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
      return;
    }

    if (env.type === 'fs.readFile.result') {
      const viewer = get().localFileViewer;
      const p = String(b.path || '');
      if (!viewer.open || (p && viewer.path !== p)) return;
      if (!b.ok) {
        delete pendingFileChunks[p || viewer.path];
        set({
          localFileViewer: { ...viewer, loading: false, progress: undefined, error: String(b.error || '读取本机文件失败') },
        });
        return;
      }
      const mimeType = String(b.mimeType || 'application/octet-stream');
      let dataUrl = typeof b.dataUrl === 'string' ? b.dataUrl : '';
      if (b.chunked) {
        const key = p || viewer.path;
        const entry = pendingFileChunks[key];
        delete pendingFileChunks[key];
        if (!entry || entry.received < entry.total) {
          set({
            localFileViewer: { ...viewer, loading: false, progress: undefined, error: '分片传输未完整，请重试' },
          });
          return;
        }
        const parts = entry.chunks.filter((c): c is Uint8Array<ArrayBuffer> => c !== null);
        const blob = new Blob(parts, { type: mimeType });
        if (viewer.dataUrl.startsWith('blob:')) {
          URL.revokeObjectURL(viewer.dataUrl);
        }
        dataUrl = URL.createObjectURL(blob);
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
      set({ creatingAgent: false, creatingGroup: false });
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
      const rawThread = b.thread as Record<string, unknown> | undefined;
      const rawTid = String(env.threadId || rawThread?.id || '');
      set({
        creatingAgent: false,
        creatingGroup: false,
        ...(rawTid ? { pendingSelectThreadId: `${hostId}:${rawTid}` } : {}),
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
          creatingGroup: false,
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
                  ...(nextTrusted !== undefined ? { trustedRelayTargets: nextTrusted } : {}),
                }
              : x,
          ),
        });
      }
      hostWS.send('host.sync', '', '', {});
      return;
    }

    if (
      env.type === 'group.created' ||
      env.type === 'group.updated' ||
      env.type === 'agent.updated' ||
      env.type === 'agent.deleted' ||
      env.type === 'group.deleted'
    ) {
      set({ creatingAgent: false, creatingGroup: false });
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

    if (b.kind === 'turn.started') {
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
                      workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                    }
                  : m,
              )
            : t.messages;
          return { ...t, typing: nextTyping, messages: nextMessages };
        }),
      });
    } else if (b.kind === 'message.delta' && b.delta) {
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
          const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: delta, streaming: true },
            ],
          };
        }),
      });
    } else if (b.kind === 'thought.delta' && b.delta) {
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
          const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', thought: delta, streaming: true },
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
          const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', attachments: incoming },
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
          const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            messages: [
              ...t.messages,
              { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', citations },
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
          const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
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
              },
            ],
          };
        }),
      });
    } else if (b.kind === 'permission.requested') {
      const permKind =
        b.permissionKind === 'relay_handoff' || b.action === 'relay_handoff'
          ? 'relay_handoff'
          : b.permissionKind === 'file_write'
            ? 'file_write'
            : b.permissionKind === 'command'
              ? 'command'
              : undefined;
      const relayPreview = mapRelayPreviewFromWire(hostId, b.relayPreview);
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
                    id: `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    from: aid || t.agentId,
                    engine: agent?.engine || 'Antigravity',
                    text: permKind === 'relay_handoff' ? '' : String(b.action || '需要你确认执行操作'),
                    approval: {
                      reqId: String(b.requestId || ''),
                      ...(permKind ? { kind: permKind } : {}),
                      cmd: String(b.command || b.action || ''),
                      done: false,
                      ...(relayPreview ? { relayPreview } : {}),
                    },
                  },
                ],
              }
            : t,
        ),
      });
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
            const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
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
                },
              ],
            };
          }),
        });
      }
    } else if (b.kind === 'relay.message' && b.message && typeof b.message === 'object') {
      const rawMsg = b.message as Record<string, unknown>;
      const relayMeta = mapRelayMetaFromWire(hostId, rawMsg.relayMeta);
      const msgId = String(rawMsg.id || `rmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const msgText = String(rawMsg.text || '');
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
                },
              ],
            };
          }),
        });
      }
    } else if (b.kind === 'files.changed') {
      set({
        threads: get().threads.map((t) => (t.id === tid ? { ...t, changes: Number(b.changedFiles || 0) } : t)),
      });
    } else if (b.kind === 'system.notice') {
      const notice = String(b.message || '').trim();
      if (notice) {
        set({
          threads: get().threads.map((t) =>
            t.id === tid
              ? {
                  ...t,
                  messages: [...t.messages, { id: `sys_${Date.now()}`, from: 'system', text: notice }],
                }
              : t,
          ),
        });
      }
    } else if (b.kind === 'error') {
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'idle' } : a)),
        threads: get().threads.map((t) =>
          t.id === tid
            ? {
                ...t,
                typing: t.typing.filter((x) => x !== aid),
                messages: [
                  ...t.messages,
                  { id: `err_${Date.now()}`, from: 'system', text: `提示：${String(b.message || b.code || '执行异常')}` },
                ],
              }
            : t,
        ),
      });
    } else if (b.kind === 'turn.completed') {
      const finishedId = streamingMsgId[streamKey];
      delete streamingMsgId[streamKey];
      const isInterrupted = String(b.status || '') === 'interrupted';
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
                      workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                    }
                  : {}),
                ...(shouldCloseApproval && m.approval ? { approval: { ...m.approval, done: true } } : {}),
              };
            }),
          };
        }),
      });
    }
  },
}));
