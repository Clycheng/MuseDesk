import { hostWS } from '@/lib/ws';
import {
  buildReadCursor,
  mergeReadCursor,
  parseNotifyLevel,
  type ReadStateMap,
  type ThreadReadCursor,
} from '@musedesk/core';
import {
  NOTIFY_LEVEL_STORAGE_KEY,
  safeSetLocalStorage,
  saveHostReadState,
  saveHostSelectedWorkspaceId,
  streamingMsgId,
  viewerState,
} from '@/stores/slices/storeHelpers';
import { buildClearedThreadMemory } from '@/stores/slices/wireMappers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { ThreadMemoryState } from '@/types/musedesk';

export type ThreadsSlice = Pick<
  WorkspaceStore,
  | 'selectThread'
  | 'selectWorkspace'
  | 'setNotifyLevel'
  | 'markThreadRead'
  | 'markThreadsRead'
  | 'markAllThreadsRead'
  | 'setViewerReadingState'
  | 'requestJumpToThread'
  | 'clearPendingJump'
  | 'deleteGroup'
  | 'clearThread'
  | 'interruptThread'
  | 'requestDiff'
  | 'commitWorkspace'
>;

function emitMarkReadIfOwner(
  get: StoreGet,
  hostId: string,
  entries: Array<{ rawThreadId: string; cursor: ThreadReadCursor }>,
) {
  if (!hostId || entries.length === 0) return;
  const st = get();
  if (st.wsStatus !== 'connected') return;
  const host = st.hosts.find((h) => h.id === hostId);
  if (host?.accessRole === 'member' && host?.accessMode !== 'isolated_tenant') return;
  const wireCursors = entries.map(({ rawThreadId, cursor }) => ({
    threadId: rawThreadId,
    lastReadMsgId: cursor.lastReadMsgId ?? 0,
    lastReadTs: cursor.lastTs,
    countableCount: cursor.countableCount,
  }));
  hostWS.send('thread.mark_read', entries[0].rawThreadId, '', { cursors: wireCursors });
}

export function createThreadsSlice(set: StoreSet, get: StoreGet): ThreadsSlice {
  return {
    selectThread: (threadId) => {
      set({ activeThreadId: threadId });
      if (threadId) {
        const thread = get().threads.find((t) => t.id === threadId);
        if (
          thread &&
          thread.historyPaged === true &&
          thread.messages.filter((m) => !m.streaming).length === 0 &&
          (thread.totalMessages ?? 0) > 0
        ) {
          get().fetchThreadMessages(threadId, { limit: 30 });
        }
        if (get().wsStatus === 'connected') {
          get().fetchThreadMemory(threadId);
        }
      }
    },

    selectWorkspace: (wsId) => {
      const next = wsId || 'all';
      const hostId = get().activeHostId;
      if (hostId) saveHostSelectedWorkspaceId(hostId, next);
      set({ selectedWorkspaceId: next });
    },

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
      const built: ThreadReadCursor = buildReadCursor(thread);
      const prev = readState[threadId];
      const cursor = mergeReadCursor(prev, built) ?? built;
      if (
        prev &&
        prev.countableCount === cursor.countableCount &&
        prev.lastTs === cursor.lastTs &&
        (prev.lastReadMsgId ?? 0) === (cursor.lastReadMsgId ?? 0)
      ) {
        return;
      }
      const nextMap: ReadStateMap = { ...readState, [threadId]: cursor };
      const targetHostId = thread.hostId || activeHostId || '';
      set({ readState: nextMap });
      saveHostReadState(user?.id, targetHostId, nextMap);
      emitMarkReadIfOwner(get, targetHostId, [{ rawThreadId: thread.rawId || thread.id, cursor }]);
    },

    markThreadsRead: (threadIds) => {
      const { threads, activeHostId, user, readState } = get();
      if (!activeHostId || threadIds.length === 0) return 0;
      const targetSet = new Set(threadIds);
      const now = Date.now();
      const nextMap: ReadStateMap = { ...readState };
      const changedEntries: Array<{ rawThreadId: string; cursor: ThreadReadCursor }> = [];
      let clearedCount = 0;
      for (const t of threads) {
        if (t.hostId !== activeHostId || !targetSet.has(t.id)) continue;
        const built = buildReadCursor(t, now);
        const prev = nextMap[t.id];
        const cursor = mergeReadCursor(prev, built) ?? built;
        if (
          !prev ||
          prev.countableCount !== cursor.countableCount ||
          prev.lastTs !== cursor.lastTs ||
          (prev.lastReadMsgId ?? 0) !== (cursor.lastReadMsgId ?? 0)
        ) {
          nextMap[t.id] = cursor;
          changedEntries.push({ rawThreadId: t.rawId || t.id, cursor });
          clearedCount += 1;
        }
      }
      if (clearedCount === 0) return 0;
      set({ readState: nextMap });
      saveHostReadState(user?.id, activeHostId, nextMap);
      emitMarkReadIfOwner(get, activeHostId, changedEntries);
      return clearedCount;
    },

    markAllThreadsRead: () => {
      const { threads, activeHostId, user, readState } = get();
      if (!activeHostId) return;
      const now = Date.now();
      const nextMap: ReadStateMap = { ...readState };
      const changedEntries: Array<{ rawThreadId: string; cursor: ThreadReadCursor }> = [];
      for (const t of threads) {
        if (t.hostId !== activeHostId) continue;
        const built = buildReadCursor(t, now);
        const prev = nextMap[t.id];
        const cursor = mergeReadCursor(prev, built) ?? built;
        if (
          !prev ||
          prev.countableCount !== cursor.countableCount ||
          prev.lastTs !== cursor.lastTs ||
          (prev.lastReadMsgId ?? 0) !== (cursor.lastReadMsgId ?? 0)
        ) {
          nextMap[t.id] = cursor;
          changedEntries.push({ rawThreadId: t.rawId || t.id, cursor });
        }
      }
      if (changedEntries.length === 0) return;
      set({ readState: nextMap });
      saveHostReadState(user?.id, activeHostId, nextMap);
      emitMarkReadIfOwner(get, activeHostId, changedEntries);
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

    deleteGroup: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId && x.type === 'group');
      if (!t) return;
      hostWS.send('group.delete', t.rawId || t.id, '', { threadId: t.rawId || t.id });
      const remainingThreads = get().threads.filter((x) => x.id !== threadId);
      const nextRecovery = { ...(get().runtimeRecoveryByThread || {}) };
      delete nextRecovery[threadId];
      set({
        threads: remainingThreads,
        runtimeRecoveryByThread: nextRecovery,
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
      const nextRecovery = { ...(get().runtimeRecoveryByThread || {}) };
      delete nextRecovery[threadId];
      set({
        threads: get().threads.map((x) =>
          x.id === threadId
            ? {
                ...x,
                typing: [],
                runStatus: 'idle',
                runPausedReason: '',
                runHasSideEffect: false,
                hasMoreBefore: false,
                totalMessages: 0,
                lastMessageId: undefined,
                lastMessageFrom: undefined,
                lastMessagePreview: undefined,
                lastMessageAt: undefined,
                messages: [{ id: `sys_${Date.now()}`, from: 'system', text: '对话记录已清空，开启全新话题。' }],
              }
            : x,
        ),
        threadMemories: nextMemories,
        runtimeRecoveryByThread: nextRecovery,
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
  };
}
