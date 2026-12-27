import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import * as Haptics from 'expo-haptics';
import {
  blankUsage,
  EMPTY_ARCHIVE_STATS,
  ENG_TO_UI,
  getMuseDeskPlugins,
  GRADS,
  HostSocketClient,
  mapEngineList,
  parseQuotaToUsage,
  UI_TO_ENG,
  type Agent,
  type ApiHostDTO,
  type ArchivedSession,
  type ArchivePreviewMessage,
  type ArchivePreviewState,
  type ArchiveStats,
  type ChatMessage,
  type DocReaderState,
  type EngineInfo,
  type EngineKey,
  type Host,
  type RawQuotaPayload,
  type SessionIdentity,
  type SharedDoc,
  type Thread,
  type WorkspaceInfo,
  type WsConnectionStatus,
  type WsEnvelope,
} from '@musedesk/core';
import { notifyLocalEvent } from '../lib/notifications';

const STORE_SERVER_KEY = 'musedesk_server_url';
const STORE_TOKEN_KEY = 'musedesk_access_token';

const wsClient = new HostSocketClient();
const streamingMsgId: Record<string, string> = {};

interface MobileStore {
  booted: boolean;
  serverUrl: string;
  accessToken: string;
  identity: SessionIdentity | null;
  hosts: Host[];
  activeHostId: string;
  agents: Agent[];
  threads: Thread[];
  activeThreadId: string | null;
  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  archiveStats: ArchiveStats;
  archiveSessions: ArchivedSession[];
  archiveLoading: boolean;
  archivePreview: ArchivePreviewState;
  adoptingSessionId: string | null;
  sharedDocs: SharedDoc[];
  docReader: DocReaderState;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  toast: string | null;

  boot: () => Promise<void>;
  connectSelfHosted: (serverUrl: string, accessToken: string) => Promise<{ ok: boolean; error?: string }>;
  completeExternalAuth: (serverUrl: string, token: string, identity: SessionIdentity) => Promise<void>;
  disconnect: () => Promise<void>;
  syncHosts: (preferredHostId?: string) => Promise<void>;
  selectHost: (hostId: string) => void;
  selectThread: (threadId: string | null) => void;
  selectWorkspace: (wsId: string) => void;
  flash: (text: string) => void;

  sendMessage: (text: string) => void;
  answerPermission: (threadId: string, msgIndex: number, allow: boolean) => void;
  setAgentPermission: (agentId: string, mode: 'auto' | 'ask') => void;
  switchAgentEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  createAgent: (name: string, role: string, engine: EngineKey, workspacePath?: string) => boolean;
  refreshQuotas: () => void;

  listArchive: (workspaceId?: string, engine?: string, query?: string) => void;
  scanArchive: () => void;
  previewSession: (sessionId: string) => void;
  adoptSession: (sessionId: string, targetEngine: EngineKey, mode: 'native' | 'handoff') => boolean;
  readDoc: (docId: string) => void;
  clearDocReader: () => void;
  pinDoc: (docId: string, pinned: boolean) => void;
  saveDoc: (workspaceId: string, title: string, content: string, pinned: boolean) => boolean;

  handleEnvelope: (env: WsEnvelope) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

async function fetchJSON<T>(serverUrl: string, token: string, path: string): Promise<{ ok: boolean; data: T }> {
  const base = serverUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { headers });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, data };
}

export const useMobileStore = create<MobileStore>((set, get) => ({
  booted: false,
  serverUrl: '',
  accessToken: '',
  identity: null,
  hosts: [],
  activeHostId: '',
  agents: [],
  threads: [],
  activeThreadId: null,
  workspaces: [],
  selectedWorkspaceId: 'all',
  archiveStats: EMPTY_ARCHIVE_STATS,
  archiveSessions: [],
  archiveLoading: false,
  archivePreview: { loading: false, sessionId: '', session: null, messages: [] },
  adoptingSessionId: null,
  sharedDocs: [],
  docReader: { loading: false, docId: '', doc: null, content: '' },
  wsStatus: 'idle',
  probingEngines: false,
  toast: null,

  flash: (text) => {
    set({ toast: text });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },

  boot: async () => {
    try {
      const savedUrl = (await SecureStore.getItemAsync(STORE_SERVER_KEY)) || '';
      const savedToken = (await SecureStore.getItemAsync(STORE_TOKEN_KEY)) || '';
      if (savedUrl) {
        const identity = await getMuseDeskPlugins().auth.checkSession(savedUrl, savedToken);
        if (identity) {
          set({ serverUrl: savedUrl, accessToken: savedToken, identity });
          await get().syncHosts();
        } else {
          set({ serverUrl: savedUrl });
        }
      }
    } finally {
      set({ booted: true });
    }
  },

  connectSelfHosted: async (rawUrl, rawToken) => {
    const serverUrl = rawUrl.trim().replace(/\/+$/, '');
    const token = rawToken.trim();
    if (!serverUrl) return { ok: false, error: '请输入自托管服务器地址（如 https://your-relay.com）' };

    const auth = getMuseDeskPlugins().auth;
    let identity: SessionIdentity | null = null;
    if (token && auth.signInWithToken) {
      const res = await auth.signInWithToken(token, serverUrl);
      if (!res.ok || !res.identity) {
        return { ok: false, error: res.error || '访问令牌无效' };
      }
      identity = res.identity;
    } else {
      identity = await auth.checkSession(serverUrl, token);
      if (!identity) {
        return { ok: false, error: '该中继需要填写访问令牌（MUSEDESK_ACCESS_TOKEN）' };
      }
    }

    await SecureStore.setItemAsync(STORE_SERVER_KEY, serverUrl).catch(() => {});
    await SecureStore.setItemAsync(STORE_TOKEN_KEY, token).catch(() => {});
    set({ serverUrl, accessToken: token, identity });
    await get().syncHosts();
    return { ok: true };
  },

  completeExternalAuth: async (serverUrl, token, identity) => {
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    await SecureStore.setItemAsync(STORE_SERVER_KEY, cleanUrl).catch(() => {});
    await SecureStore.setItemAsync(STORE_TOKEN_KEY, token).catch(() => {});
    set({ serverUrl: cleanUrl, accessToken: token, identity });
    await get().syncHosts();
  },

  disconnect: async () => {
    const { serverUrl } = get();
    wsClient.disconnect();
    await getMuseDeskPlugins().auth.signOut(serverUrl || undefined);
    await SecureStore.deleteItemAsync(STORE_TOKEN_KEY).catch(() => {});
    set({
      accessToken: '',
      identity: null,
      hosts: [],
      activeHostId: '',
      agents: [],
      threads: [],
      activeThreadId: null,
      workspaces: [],
      archiveStats: EMPTY_ARCHIVE_STATS,
      archiveSessions: [],
      sharedDocs: [],
      wsStatus: 'idle',
    });
  },

  syncHosts: async (preferredHostId) => {
    const { serverUrl, accessToken } = get();
    if (!serverUrl) return;
    const res = await fetchJSON<{ hosts?: ApiHostDTO[] }>(serverUrl, accessToken, '/api/hosts');
    if (!res.ok) return;

    const prevMap = new Map(get().hosts.map((h) => [h.id, h]));
    const hosts: Host[] = (res.data.hosts ?? []).map((rh) => {
      const old = prevMap.get(rh.id);
      return {
        id: rh.id,
        name: rh.name,
        kind: rh.kind || 'mac',
        os: rh.os || '',
        arch: rh.arch || '',
        status: rh.status || 'offline',
        engines: mapEngineList(rh.engines),
        usage: old ? old.usage : blankUsage(),
      };
    });

    if (hosts.length === 0) {
      wsClient.disconnect();
      set({ hosts: [], activeHostId: '', agents: [], threads: [], activeThreadId: null });
      return;
    }

    const cur = get().activeHostId;
    const nextId =
      preferredHostId && hosts.some((h) => h.id === preferredHostId)
        ? preferredHostId
        : hosts.some((h) => h.id === cur)
          ? cur
          : hosts[0].id;

    set({ hosts, activeHostId: nextId });
    if (wsClient.currentHostId() !== nextId) {
      set({ probingEngines: true });
      wsClient.connect(
        nextId,
        (env) => get().handleEnvelope(env),
        (status) => set({ wsStatus: status }),
        { serverUrl, accessToken },
      );
    }
  },

  selectHost: (hostId) => {
    const { serverUrl, accessToken } = get();
    set({ activeHostId: hostId, activeThreadId: null, selectedWorkspaceId: 'all', probingEngines: true });
    wsClient.connect(
      hostId,
      (env) => get().handleEnvelope(env),
      (status) => set({ wsStatus: status }),
      { serverUrl, accessToken },
    );
  },

  selectThread: (threadId) => set({ activeThreadId: threadId }),
  selectWorkspace: (wsId) => set({ selectedWorkspaceId: wsId || 'all' }),

  sendMessage: (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const { activeThreadId, threads } = get();
    const t = threads.find((x) => x.id === activeThreadId);
    if (!t) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, from: 'user', text: trimmed };
    const sent = wsClient.send('thread.send', t.rawId || t.id, '', { threadId: t.rawId || t.id, text: trimmed });
    const extra: ChatMessage[] = sent
      ? []
      : [{ id: `sys_${Date.now()}`, from: 'system', text: '主机当前离线，连接恢复后请重试。' }];

    set({
      threads: threads.map((x) => (x.id === t.id ? { ...x, messages: [...x.messages, userMsg, ...extra] } : x)),
    });
  },

  answerPermission: (threadId, msgIndex, allow) => {
    const t = get().threads.find((x) => x.id === threadId);
    const msg = t?.messages[msgIndex];
    if (!t || !msg?.approval) return;
    Haptics.notificationAsync(
      allow ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    ).catch(() => {});
    wsClient.send('permission.answer', t.rawId || t.id, '', {
      requestId: msg.approval.reqId,
      allow,
    });
    set({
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
    get().flash(allow ? '已允许执行' : '已拒绝执行');
  },

  setAgentPermission: (agentId, mode) => {
    const a = get().agents.find((x) => x.id === agentId);
    if (!a) return;
    Haptics.selectionAsync().catch(() => {});
    wsClient.send('agent.setPermission', '', a.rawId, { agentId: a.rawId, permissionMode: mode });
    set({ agents: get().agents.map((x) => (x.id === agentId ? { ...x, permissionMode: mode } : x)) });
    get().flash(mode === 'auto' ? '已切换为自动执行' : '已切换为手动审批');
  },

  switchAgentEngine: (threadId, agentId, engine) => {
    const a = get().agents.find((x) => x.id === agentId);
    const t = get().threads.find((x) => x.id === threadId);
    if (!a || !t || a.engine === engine) return;
    Haptics.selectionAsync().catch(() => {});
    wsClient.send('agent.switchEngine', t.rawId || t.id, a.rawId, {
      agentId: a.rawId,
      engine: UI_TO_ENG[engine] || 'antigravity',
    });
    set({ agents: get().agents.map((x) => (x.id === agentId ? { ...x, engine } : x)) });
    get().flash(`已切换到 ${engine}`);
  },

  createAgent: (name, role, engine, workspacePath) => {
    const ok = wsClient.send('agent.create', '', '', {
      name,
      role,
      engine: UI_TO_ENG[engine] || 'antigravity',
      ...(workspacePath ? { workspacePath } : {}),
    });
    if (!ok) {
      get().flash('主机未在线');
      return false;
    }
    get().flash(`正在创建 ${name}…`);
    return true;
  },

  refreshQuotas: () => {
    set({ probingEngines: true });
    wsClient.send('quota.refresh', '', '', {});
    get().flash('正在刷新真实额度…');
  },

  listArchive: (workspaceId = 'all', engine = 'all', query = '') => {
    set({ archiveLoading: true });
    if (!wsClient.send('archive.list', '', '', { workspaceId, engine, query })) {
      set({ archiveLoading: false });
    }
  },

  scanArchive: () => {
    set({ archiveLoading: true });
    wsClient.send('archive.scan', '', '', {});
    get().flash('正在扫描本机历史会话与文档…');
  },

  previewSession: (sessionId) => {
    set({ archivePreview: { loading: true, sessionId, session: null, messages: [] } });
    wsClient.send('archive.preview', '', '', { sessionId });
  },

  adoptSession: (sessionId, targetEngine, mode) => {
    const ok = wsClient.send('archive.adopt', '', '', {
      sessionId,
      targetEngine: UI_TO_ENG[targetEngine] || 'antigravity',
      mode,
    });
    if (!ok) {
      get().flash('主机未在线');
      return false;
    }
    set({ adoptingSessionId: sessionId });
    return true;
  },

  readDoc: (docId) => {
    set({ docReader: { loading: true, docId, doc: null, content: '' } });
    wsClient.send('doc.read', '', '', { docId });
  },

  clearDocReader: () => set({ docReader: { loading: false, docId: '', doc: null, content: '' } }),

  pinDoc: (docId, pinned) => {
    Haptics.selectionAsync().catch(() => {});
    set({ sharedDocs: get().sharedDocs.map((d) => (d.id === docId ? { ...d, pinned } : d)) });
    wsClient.send('doc.pin', '', '', { docId, pinned });
    get().flash(pinned ? '已钉选为三引擎共享文档' : '已取消钉选');
  },

  saveDoc: (workspaceId, title, content, pinned) => {
    const ok = wsClient.send('doc.save', '', '', { workspaceId, title, content, pinned });
    if (!ok) {
      get().flash('主机未在线');
      return false;
    }
    return true;
  },

  handleEnvelope: (env) => {
    const hostId = env.hostId || wsClient.currentHostId();
    const b = (env.body ?? {}) as Record<string, unknown>;

    if (env.type === 'host.status') {
      const online = Boolean(b.online);
      set({ hosts: get().hosts.map((h) => (h.id === hostId ? { ...h, status: online ? 'online' : 'offline' } : h)) });
      if (online) wsClient.send('host.sync', '', '', {});
      return;
    }
    if (env.type === 'host.probing') {
      set({ probingEngines: Boolean(b.probing) });
      return;
    }
    if (env.type === 'host.capabilities' && Array.isArray(b.engines)) {
      set({
        hosts: get().hosts.map((h) => (h.id === hostId ? { ...h, engines: mapEngineList(b.engines as EngineInfo[]) } : h)),
        probingEngines: false,
      });
      return;
    }
    if (env.type === 'host.state') {
      const wsDefault = String(b.workspace || '主机工作区');
      const rawAgents = (b.agents as Array<Record<string, unknown>>) || [];
      const rawThreads = (b.threads as Array<Record<string, unknown>>) || [];
      const newAgents: Agent[] = rawAgents.map((a, idx) => ({
        id: `${hostId}:${String(a.id)}`,
        rawId: String(a.id),
        hostId,
        name: String(a.name || 'Agent'),
        role: String(a.role || '开发助手'),
        engine: ENG_TO_UI[String(a.engine)] || 'Antigravity',
        grad: idx % GRADS.length,
        workspace: String(a.workspacePath || wsDefault),
        permissionMode: a.permissionMode === 'ask' ? 'ask' : 'auto',
        status: (a.status as Agent['status']) || 'idle',
      }));
      const newThreads: Thread[] = rawThreads.map((t) => {
        const mapFrom = (f: string) => (f === 'user' || f === 'system' ? f : `${hostId}:${f}`);
        const rawMsgs = (t.messages as Array<Record<string, unknown>>) || [];
        return {
          id: `${hostId}:${String(t.id)}`,
          rawId: String(t.id),
          hostId,
          type: (t.type as 'dm' | 'group') || 'dm',
          name: String(t.name || ''),
          agentId: t.agentId ? `${hostId}:${String(t.agentId)}` : '',
          members: ((t.members as string[]) || []).map((m) => `${hostId}:${m}`),
          lead: t.leadAgentId ? `${hostId}:${String(t.leadAgentId)}` : '',
          workspaceId: t.workspaceId ? String(t.workspaceId) : undefined,
          workspace: String(t.workspacePath || wsDefault),
          changes: 0,
          writer: null,
          typing: [],
          messages: rawMsgs.map((m, idx) => ({
            id: `${String(t.id)}_m_${idx}`,
            from: mapFrom(String(m.from || 'system')),
            engine: ENG_TO_UI[String(m.engine || '')],
            text: String(m.text || ''),
            steps: m.steps ? String(m.steps) : undefined,
          })),
        };
      });
      set({
        agents: [...get().agents.filter((a) => a.hostId !== hostId), ...newAgents],
        threads: [...get().threads.filter((t) => t.hostId !== hostId), ...newThreads],
        workspaces: Array.isArray(b.workspaces) ? (b.workspaces as WorkspaceInfo[]) : get().workspaces,
        archiveStats: b.archiveStats && typeof b.archiveStats === 'object' ? (b.archiveStats as ArchiveStats) : get().archiveStats,
        sharedDocs: Array.isArray(b.docs) ? (b.docs as SharedDoc[]) : get().sharedDocs,
      });
      return;
    }
    if (env.type === 'archive.state') {
      set({
        archiveLoading: false,
        workspaces: Array.isArray(b.workspaces) ? (b.workspaces as WorkspaceInfo[]) : get().workspaces,
        archiveStats: b.stats && typeof b.stats === 'object' ? (b.stats as ArchiveStats) : get().archiveStats,
        sharedDocs: Array.isArray(b.docs) ? (b.docs as SharedDoc[]) : get().sharedDocs,
      });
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
      set({
        archivePreview: {
          loading: false,
          sessionId: String(b.sessionId || ''),
          session: (b.session as ArchivedSession) || null,
          messages: Array.isArray(b.messages) ? (b.messages as ArchivePreviewMessage[]) : [],
          error: b.ok === false ? String(b.error || '预览失败') : undefined,
        },
      });
      return;
    }
    if (env.type === 'archive.adopt.result') {
      set({ adoptingSessionId: null });
      const rawThread = b.thread as Record<string, unknown> | undefined;
      if (b.ok && rawThread?.id) {
        set({ activeThreadId: `${hostId}:${String(rawThread.id)}` });
        get().flash('已接管历史会话');
      } else if (!b.ok) {
        get().flash(`接管失败：${String(b.error || '')}`);
      }
      return;
    }
    if (env.type === 'doc.list.result' && Array.isArray(b.docs)) {
      set({ sharedDocs: b.docs as SharedDoc[] });
      return;
    }
    if (env.type === 'doc.read.result') {
      set({
        docReader: {
          loading: false,
          docId: String(b.docId || ''),
          doc: (b.doc as SharedDoc) || null,
          content: String(b.content || ''),
          error: b.ok === false ? String(b.error || '读取失败') : undefined,
        },
      });
      return;
    }
    if (env.type === 'doc.save.result') {
      if (Array.isArray(b.docs)) set({ sharedDocs: b.docs as SharedDoc[] });
      if (b.ok) get().flash('共享文档已保存');
      return;
    }
    if (env.type === 'agent.created' || env.type === 'group.created' || env.type === 'agent.updated') {
      wsClient.send('host.sync', '', '', {});
      return;
    }
    if (env.type !== 'agent.event') return;

    if (b.kind === 'quota.updated' && b.quota) {
      const q = b.quota as RawQuotaPayload;
      const ui = ENG_TO_UI[q.engine];
      if (!ui) return;
      const usage = parseQuotaToUsage(q);
      set({
        probingEngines: false,
        hosts: get().hosts.map((h) =>
          h.id === hostId
            ? {
                ...h,
                engines: {
                  ...h.engines,
                  [ui]: { logged: Boolean(q.loggedIn), installed: true, account: q.accountLabel || (q.loggedIn ? '已登录' : '') },
                },
                usage: { ...h.usage, [ui]: usage },
              }
            : h,
        ),
      });
      return;
    }

    const tid = `${hostId}:${env.threadId || ''}`;
    const aid = env.agentId ? `${hostId}:${env.agentId}` : '';
    const streamKey = `${tid}:${aid}`;
    const agent = aid ? get().agents.find((a) => a.id === aid) : undefined;

    if (b.kind === 'turn.started') {
      delete streamingMsgId[streamKey];
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'working' } : a)),
        threads: get().threads.map((t) =>
          t.id === tid && aid && !t.typing.includes(aid) ? { ...t, typing: [...t.typing, aid] } : t,
        ),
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
              messages: t.messages.map((m) => (m.id === existingId ? { ...m, text: m.text + delta } : m)),
            };
          }
          const newId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          streamingMsgId[streamKey] = newId;
          return {
            ...t,
            typing,
            messages: [...t.messages, { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: delta }],
          };
        }),
      });
    } else if (b.kind === 'permission.requested') {
      const cmd = String(b.command || b.action || '执行操作');
      void notifyLocalEvent(`${agent?.name || 'Agent'} 等你审批`, cmd);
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
                    id: `perm_${Date.now()}`,
                    from: aid || t.agentId,
                    engine: agent?.engine || 'Antigravity',
                    text: String(b.action || '请求确认执行命令'),
                    approval: { reqId: String(b.requestId || ''), cmd, done: false },
                  },
                ],
              }
            : t,
        ),
      });
    } else if (b.kind === 'turn.completed') {
      delete streamingMsgId[streamKey];
      set({
        agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'idle' } : a)),
        threads: get().threads.map((t) => (t.id === tid ? { ...t, typing: t.typing.filter((x) => x !== aid) } : t)),
      });
    }
  },
}));
