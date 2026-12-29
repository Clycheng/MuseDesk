import { create } from 'zustand';
import { api } from '@/lib/api';
import { flattenApiHostsResponse } from '@/features/team/teamApi';
import {
  blankUsage,
  mapEngineList,
  normalizeAgentProfile,
  normalizeEngineCatalog,
  toBackendEngineId,
} from '@/lib/constants';
import {
  MAX_UPLOAD_FILE_BYTES,
  UPLOAD_CHUNK_BYTES,
  UPLOAD_SINGLE_FRAME_MAX,
} from '@/lib/workspaceFiles';
import { findUpgradeTarget, isUpgradeBusyPhase } from '@/lib/nodeUpgrade';
import { fileToChunkBase64, GENESIS_CHUNK_BYTES } from '@/lib/genesisDraft';
import { hostWS, requestHostSyncDebounced, type WsConnectionStatus } from '@/lib/ws';
import { useI18nStore } from '@/lib/i18n';
import { parseNotifyLevel } from '@musedesk/core';
import {
  arrayBufferToBase64,
  clearAllCompletionTimers,
  clearCreateGroupTimer,
  clearGenesisWatchdog,
  clearHandoffTimer,
  clearPendingGenesisUploadAcks,
  clearUpgradeFallbackTimer,
  GENESIS_START_ACK_TIMEOUT_MS,
  genesisWatchdogTimers,
  handoffTimers,
  isNodeVersionBelow,
  loadHostReadState,
  loadHostSelectedWorkspaceId,
  NOTIFY_LEVEL_STORAGE_KEY,
  pendingDirectDownloads,
  pendingFileChunks,
  pendingGenesisUploadAcks,
  pendingUploads,
  rejectAllPendingUploads,
  resolveRawThreadId,
  safeGetLocalStorage,
  upgradeFallbackTimers,
  type PendingUploadSession,
} from '@/stores/slices/storeHelpers';
import { makeDefaultContextHealth, mergeSkills } from '@/stores/slices/wireMappers';
import {
  emptyArchiveStats,
  emptyLocalFileViewer,
  emptyLocalFS,
  emptyLocalImageViewer,
  type GenesisSessionView,
  type UploadLocalFileResult,
  type WorkspaceStore,
} from '@/stores/slices/types';
import { createThreadsSlice } from '@/stores/slices/threads';
import { createMessagesSlice } from '@/stores/slices/messages';
import { createAgentsSlice } from '@/stores/slices/agents';
import { createWorkflowsSlice } from '@/stores/slices/workflows';
import { createDraftActionsSlice } from '@/stores/slices/wsDispatchDrafts';
import { createMessagesPageSlice, EMPTY_MESSAGES_PAGE_STATE } from '@/stores/slices/wsDispatchMessagesPage';
import { createWsDispatchSlice } from '@/stores/slices/wsDispatch';
import type { DownloadsManifest, Host, Skill, ThreadMemoryState } from '@/types/musedesk';

export type {
  GenesisSessionView,
  LocalFSEntry,
  LocalFSShortcut,
  LocalFSState,
  LocalFileViewerState,
  LocalImageCacheItem,
  LocalImageViewerState,
  QueuedMessageItem,
  UploadLocalFileResult,
} from '@/stores/slices/types';

let flashTimer: number | null = null;

const EMPTY_HOST_SCOPED_RESET: Partial<WorkspaceStore> = {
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
  runtimeRecoveryByThread: {},
  draftActionBusyById: {},
  ...EMPTY_MESSAGES_PAGE_STATE,
};

const handleHostWsStatus = (
  set: (partial: Partial<WorkspaceStore>) => void,
  get: () => WorkspaceStore,
  status: WsConnectionStatus,
) => {
  if (status !== 'connected') {
    rejectAllPendingUploads('主机连接已断开，上传中断，请重连后重试');
    if (get().creatingGroup) {
      clearCreateGroupTimer();
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      set({
        wsStatus: status,
        creatingGroup: false,
        createGroupError: isZh ? '电脑连接已断开，建群未完成，请重连后重试' : 'Connection lost while creating group. Reconnect and try again.',
      });
      return;
    }
  }
  set({ wsStatus: status });
};

const connectHostSocket = (
  hostId: string,
  set: (partial: Partial<WorkspaceStore>) => void,
  get: () => WorkspaceStore,
) => {
  hostWS.connect(
    hostId,
    (env) => get().handleEnvelope(env),
    (status) => handleHostWsStatus(set, get, status),
    {
      onRevoked: () => {
        const isZh = useI18nStore.getState().locale === 'zh-CN';
        get().flash(isZh ? '你已被移出该共享主机，连接已断开' : 'You have been removed from this shared host');
        void get().syncServer();
      },
    },
  );
};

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
  pendingDraftsByHost: {},
  draftActionBusyById: {},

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
        ...EMPTY_HOST_SCOPED_RESET,
        user: null,
        hosts: [],
        activeHostId: '',
        agents: [],
        threads: [],
        activeThreadId: null,
        pendingSelectThreadId: null,
        skills: [],
      });
      return;
    }

    const [skRes, hostRes, manifestRes] = await Promise.all([
      api.listSkills(),
      api.listHosts(),
      api.getDownloadsManifest().catch(() => ({ ok: false, status: 0, data: {} as DownloadsManifest })),
    ]);
    const cloudSkills: Skill[] =
      skRes.ok && Array.isArray(skRes.data.skills)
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
    const existingLocalSkills = get().skills.filter(
      (s) => s.source === 'official' || s.source === 'agent' || Boolean(s.mountedEngines),
    );
    const skills = existingLocalSkills.length > 0 ? mergeSkills(cloudSkills, existingLocalSkills) : cloudSkills;
    const nextManifest: DownloadsManifest | null =
      manifestRes.ok &&
      manifestRes.data &&
      typeof manifestRes.data.version === 'string' &&
      Array.isArray(manifestRes.data.files)
        ? manifestRes.data
        : get().downloadsManifest;

    const prevMap = new Map(get().hosts.map((h) => [h.id, h]));
    const rawHosts = hostRes.ok ? flattenApiHostsResponse(hostRes.data) : [];
    const hosts: Host[] = rawHosts.map((rh) => {
      const old = prevMap.get(rh.id);
      return {
        id: rh.id,
        name: rh.name,
        kind: rh.kind || 'mac',
        os: rh.os || '',
        arch: rh.arch || '',
        status: rh.status || 'offline',
        nodeVersion: rh.nodeVersion || old?.nodeVersion,
        accessRole: rh.accessRole || old?.accessRole || 'owner',
        sharedScope: rh.sharedScope || old?.sharedScope,
        ownerName: rh.ownerName || old?.ownerName,
        engines: mapEngineList(rh.engines),
        engineCatalog: normalizeEngineCatalog(rh.engines),
        usage: old ? old.usage : blankUsage(),
      };
    });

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
        runtimeRecoveryByThread: {},
        pendingDraftsByHost: {},
        draftActionBusyById: {},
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
      connectHostSocket(nextHostId, set, get);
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
      ...EMPTY_HOST_SCOPED_RESET,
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
      selectedWorkspaceId: 'all',
      pendingDraftsByHost: {},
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
        ...EMPTY_HOST_SCOPED_RESET,
        activeHostId: '',
        activeThreadId: null,
        wsStatus: 'idle',
        probingEngines: false,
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
      selectedWorkspaceId: loadHostSelectedWorkspaceId(hostId),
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
    connectHostSocket(hostId, set, get);
    const h = hosts.find((x) => x.id === hostId);
    if (h) get().flash(`已切换到 ${h.name}`);
  },

  reconnectActiveHost: () => {
    const state = get();
    const hostId = state.activeHostId || hostWS.currentHostId();
    if (!hostId || state.wsStatus === 'connecting') return;
    if (state.wsStatus === 'connected' && hostWS.currentHostId() === hostId) {
      requestHostSyncDebounced(800);
      return;
    }
    connectHostSocket(hostId, set, get);
  },

  ...createThreadsSlice(set, get),
  ...createMessagesSlice(set, get),
  ...createAgentsSlice(set, get),
  ...createWorkflowsSlice(set, get),
  ...createDraftActionsSlice(set, get),
  ...createMessagesPageSlice(set, get),
  ...createWsDispatchSlice(set, get),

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
    if (!cleanDir) return { ok: false, error: '当前目录无效，请刷新后重试' };
    if (!file || file.size <= 0) return { ok: false, error: `「${file?.name || '文件'}」是空文件（0 B），已跳过` };
    if (file.size > MAX_UPLOAD_FILE_BYTES) return { ok: false, error: `「${file.name}」超过 25 MiB 上限，无法直传` };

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
        b64 = arrayBufferToBase64(await file.arrayBuffer());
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
      if (!pendingUploads.has(reqId)) return finalPromise;
      const start = idx * UPLOAD_CHUNK_BYTES;
      const end = Math.min(file.size, start + UPLOAD_CHUNK_BYTES);
      let b64 = '';
      try {
        b64 = arrayBufferToBase64(await file.slice(start, end).arrayBuffer());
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
      onProgress?.(Math.min(99, Math.round(((idx + 1) / totalChunks) * 100)), true);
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
    const list = gallery && gallery.length > 0 ? gallery : [{ path: clean, name: clean.split('/').pop() || 'Image' }];
    set({ localImageViewer: { open: true, path: clean, list, error: '' } });
    const { localImageCache, localImageLoading } = get();
    if (!localImageCache[clean] && !localImageLoading[clean]) {
      const sent = hostWS.send('fs.readImage', '', '', { path: clean });
      if (sent) {
        set({ localImageLoading: { ...get().localImageLoading, [clean]: true } });
      } else {
        set({ localImageViewer: { open: true, path: clean, list, error: '主机未在线，无法直读本机图片' } });
      }
    }
  },

  closeLocalImage: () => set({ localImageViewer: emptyLocalImageViewer }),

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
    if (cur.dataUrl.startsWith('blob:')) URL.revokeObjectURL(cur.dataUrl);
    if (cur.path) delete pendingFileChunks[cur.path];
    set({ localFileViewer: emptyLocalFileViewer });
  },

  clearLocalImageCache: () => set({ localImageCache: {}, localImageLoading: {} }),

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
    if (!sent) get().flash('主机当前未在线，无法保存工作记忆');
  },

  deleteMemoryItem: (threadId, id) => {
    if (!threadId || !id) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.delete', rawId, '', { threadId: rawId, id });
    if (!sent) get().flash('主机当前未在线，无法删除工作记忆');
  },

  toggleMemoryLock: (threadId, id, locked) => {
    if (!threadId || !id) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.toggleLock', rawId, '', { threadId: rawId, id, locked });
    if (!sent) get().flash('主机当前未在线，无法修改锁定状态');
  },

  setMemoryItemStatus: (threadId, id, status) => {
    if (!threadId || !id) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    const sent = hostWS.send('memory.setStatus', rawId, '', { threadId: rawId, id, status });
    if (!sent) get().flash('主机当前未在线，无法更新记忆状态');
  },

  updateWorkspaceConfig: (payload) => {
    if (!payload.workspaceId) return;
    const sent = hostWS.send('workspace.updateConfig', '', '', payload as unknown as Record<string, unknown>);
    if (!sent) get().flash('主机当前未在线，无法保存空间隔离配置');
  },

  createWorkspace: (payload) => {
    if (!payload.rootPath) return;
    const sent = hostWS.send('workspace.create', '', '', payload as unknown as Record<string, unknown>);
    if (!sent) get().flash('主机当前未在线，无法创建隔离空间');
  },

  copyWorkspaceStyle: (payload) => {
    if (!payload.sourceWorkspaceId || !payload.targetWorkspaceId) return;
    const sent = hostWS.send('workspace.copyStyle', '', '', payload as unknown as Record<string, unknown>);
    if (!sent) get().flash('主机当前未在线，无法复制风格快照');
  },

  triggerContextHandoff: (threadId) => {
    if (!threadId) return;
    const rawId = resolveRawThreadId(get().threads, threadId);
    if (!rawId) return;
    clearHandoffTimer(threadId);
    set({ handoffLoading: { ...get().handoffLoading, [threadId]: true } });
    const sent = hostWS.send('memory.handoff', rawId, '', { threadId: rawId, reason: 'manual' });
    if (!sent) {
      set({ handoffLoading: { ...get().handoffLoading, [threadId]: false } });
      get().flash('主机当前未在线，暂时无法整理对话记忆');
      return;
    }
    handoffTimers[threadId] = window.setTimeout(() => {
      delete handoffTimers[threadId];
      if (get().handoffLoading[threadId]) {
        set({ handoffLoading: { ...get().handoffLoading, [threadId]: false } });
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
      ? { ...existing, health: { ...existing.health, autoHandoff: enabled } }
      : { threadId: rawId, items: [], epochs: [], health: { ...makeDefaultContextHealth(rawId), autoHandoff: enabled } };
    set({ threadMemories: { ...prevMemories, [threadId]: nextState } });
    const sent = hostWS.send('memory.setAutoHandoff', rawId, '', { threadId: rawId, enabled });
    if (!sent) {
      const rolledBack = { ...get().threadMemories };
      if (existing) rolledBack[threadId] = existing;
      else delete rolledBack[threadId];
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
    set({ skills: get().skills.map((s) => (s.name === name ? { ...s, enabled } : s)) });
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
      set({ skills: get().skills.filter((s) => !(s.name === name && s.source !== 'official' && !s.readonly)) });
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
        [hostId]: { phase: 'checking', targetVersion, currentVersion: host.nodeVersion, percent: 0, updatedAt: Date.now() },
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
    set({ dismissedUpgrades: { ...get().dismissedUpgrades, [hostId]: targetVersion } });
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
    set({ genesisByHost: { ...get().genesisByHost, [hostId]: initialSession } });

    const getLiveSession = (): GenesisSessionView | null => {
      const cur = get().genesisByHost[hostId];
      return cur && cur.genesisId === genesisId ? cur : null;
    };

    const uploadedFileIds: string[] = [];
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      const totalChunks = Math.max(1, Math.ceil(f.file.size / GENESIS_CHUNK_BYTES));
      for (let ci = 0; ci < totalChunks; ci++) {
        if (!getLiveSession()) return false;
        const dataBase64 = await fileToChunkBase64(f.file, ci, GENESIS_CHUNK_BYTES);
        if (!getLiveSession()) return false;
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
              [hostId]: { ...liveOnFail, status: 'error', errorCode: 'disconnected', message: '电脑连接已断开，请重连后再试。' },
            },
          });
          return false;
        }
        const ack = await ackPromise;
        const liveAfterAck = getLiveSession();
        if (!liveAfterAck) return false;
        if (!ack.ok) {
          set({
            genesisByHost: {
              ...get().genesisByHost,
              [hostId]: { ...liveAfterAck, status: 'error', errorCode: 'upload_failed', message: ack.error || '本地资料传输失败，请重试。' },
            },
          });
          return false;
        }
      }
      uploadedFileIds.push(f.id);
    }

    if (!getLiveSession()) return false;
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
    if (!liveAfterStart) return false;
    if (!ok) {
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: { ...liveAfterStart, status: 'error', errorCode: 'disconnected', message: '电脑未在线，无法启动创生。' },
        },
      });
      return false;
    }
    set({
      genesisByHost: {
        ...get().genesisByHost,
        [hostId]: { ...liveAfterStart, status: liveAfterStart.status === 'uploading' ? 'running' : liveAfterStart.status },
      },
    });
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
      set({ genesisByHost: { ...get().genesisByHost, [hostId]: { ...cur, status: 'confirming' } } });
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
    if (targetId) hostWS.send('agent.genesis.cancel', '', '', { genesisId: targetId });
  },

  setGenesisMinimized: (hostId, minimized) => {
    const cur = get().genesisByHost[hostId];
    if (!cur) return;
    set({ genesisByHost: { ...get().genesisByHost, [hostId]: { ...cur, minimized } } });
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
}));
