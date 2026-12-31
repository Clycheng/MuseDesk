import { hostWS } from '@/lib/ws';
import { parseNotifyLevel } from '@musedesk/core';
import {
  NOTIFY_LEVEL_STORAGE_KEY,
  safeSetLocalStorage,
  saveHostReadState,
  saveHostSelectedWorkspaceId,
  streamingMsgId,
  viewerState,
} from '@/stores/slices/storeHelpers';
import {
  buildClearedThreadState,
  buildInterruptedThreadState,
  canEmitMarkReadToHost,
  collectReadStateUpdates,
  shouldFetchInitialThreadPage,
  type CollectReadStateUpdatesResult,
  type ReadCursorEntry,
} from '@/stores/slices/threadsHelpers';
import { buildClearedThreadMemory } from '@/stores/slices/wireMappers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { ThreadMemoryState } from '@/types/musedesk';

export type ThreadsSlice = Pick<
  WorkspaceStore,
  | 'selectThread' | 'selectWorkspace' | 'setNotifyLevel'
  | 'markThreadRead' | 'markThreadsRead' | 'markAllThreadsRead'
  | 'setViewerReadingState' | 'requestJumpToThread' | 'clearPendingJump'
  | 'deleteGroup' | 'clearThread' | 'interruptThread' | 'requestDiff' | 'commitWorkspace'
>;

function emitMarkReadIfOwner(get: StoreGet, hostId: string, entries: ReadCursorEntry[]) {
  if (!hostId || entries.length === 0) return;
  const st = get();
  if (!canEmitMarkReadToHost(st.wsStatus, st.hosts.find((h) => h.id === hostId))) return;
  hostWS.send('thread.mark_read', entries[0].rawThreadId, '', {
    cursors: entries.map(({ rawThreadId, cursor }) => ({
      threadId: rawThreadId,
      lastReadMsgId: cursor.lastReadMsgId ?? 0,
      lastReadTs: cursor.lastTs,
      countableCount: cursor.countableCount,
    })),
  });
}

function commitReadState(set: StoreSet, get: StoreGet, hostId: string, result: CollectReadStateUpdatesResult): number {
  if (result.clearedCount === 0) return 0;
  set({ readState: result.nextMap });
  saveHostReadState(get().user?.id, hostId, result.nextMap);
  emitMarkReadIfOwner(get, hostId, result.changedEntries);
  return result.clearedCount;
}

export function createThreadsSlice(set: StoreSet, get: StoreGet): ThreadsSlice {
  return {
    selectThread: (threadId) => {
      set({ activeThreadId: threadId });
      if (!threadId) return;
      const thread = get().threads.find((t) => t.id === threadId);
      if (shouldFetchInitialThreadPage(thread)) get().fetchThreadMessages(threadId, { limit: 30 });
      if (get().wsStatus === 'connected') get().fetchThreadMemory(threadId);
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
      const { threads, readState, activeHostId } = get();
      const thread = threads.find((t) => t.id === threadId);
      if (!thread) return;
      const result = collectReadStateUpdates({ threads: [thread], readState });
      commitReadState(set, get, thread.hostId || activeHostId || '', result);
    },

    markThreadsRead: (threadIds) => {
      const { threads, activeHostId, readState } = get();
      if (!activeHostId || threadIds.length === 0) return 0;
      const result = collectReadStateUpdates({ threads, readState, hostId: activeHostId, threadIds, now: Date.now() });
      return commitReadState(set, get, activeHostId, result);
    },

    markAllThreadsRead: () => {
      const { threads, activeHostId, readState } = get();
      if (!activeHostId) return;
      const result = collectReadStateUpdates({ threads, readState, hostId: activeHostId, now: Date.now() });
      commitReadState(set, get, activeHostId, result);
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
      if (!hostWS.send('thread.clear', rawId, '', { threadId: rawId })) {
        get().flash('主机当前未在线，无法清空对话记录');
        return;
      }
      const nextMemories: Record<string, ThreadMemoryState> = {
        ...get().threadMemories,
        [threadId]: buildClearedThreadMemory(rawId, get().threadMemories[threadId]),
      };
      const nextRecovery = { ...(get().runtimeRecoveryByThread || {}) };
      delete nextRecovery[threadId];
      set({
        threads: get().threads.map((x) => (x.id === threadId ? buildClearedThreadState(x) : x)),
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
      const { affectedAgentIds, nextThread } = buildInterruptedThreadState(t);
      for (const k of Object.keys(streamingMsgId)) {
        if (k.startsWith(`${threadId}:`)) delete streamingMsgId[k];
      }
      set({
        agents: get().agents.map((a) => (affectedAgentIds.has(a.id) ? { ...a, status: 'idle' } : a)),
        threads: get().threads.map((x) => (x.id === threadId ? nextThread : x)),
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
