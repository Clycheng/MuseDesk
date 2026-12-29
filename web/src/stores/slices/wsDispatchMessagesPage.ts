import { hostWS } from '@/lib/ws';
import { isCountableUnreadMessage } from '@musedesk/core';
import {
  resolveRawThreadId,
  saveHostReadState,
  scopedThreadKey,
} from '@/stores/slices/storeHelpers';
import { mapWireMessage } from '@/stores/slices/wireMappers';
import { mergeAfterPage, mergeInitialPage, mergeOlderPage } from '@/stores/slices/wsDispatchMessagesPageMerge';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { ChatMessage, Thread, WsEnvelope } from '@/types/musedesk';

export type MessagesPageSlice = Pick<
  WorkspaceStore,
  | 'loadingOlderByThread'
  | 'loadingStepsByMsg'
  | 'loadingBodyByMsg'
  | 'fetchThreadMessages'
  | 'fetchMessageSteps'
  | 'fetchMessageBody'
>;

export const EMPTY_MESSAGES_PAGE_STATE: Pick<
  WorkspaceStore,
  'loadingOlderByThread' | 'loadingStepsByMsg' | 'loadingBodyByMsg'
> = {
  loadingOlderByThread: {},
  loadingStepsByMsg: {},
  loadingBodyByMsg: {},
};

const MAX_AFTER_CHAIN_PAGES = 5;
const afterChainCountByThread = new Map<string, number>();

export function clearLoadingMapsForHost(hostId: string, get: StoreGet, set: StoreSet): void {
  if (!hostId) return;
  const prefix = `${hostId}:`;
  const prune = (
    map: Record<string, boolean> | undefined,
  ): { next: Record<string, boolean>; changed: boolean } => {
    if (!map) return { next: {}, changed: false };
    let changed = false;
    const next: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(map)) {
      if (k.startsWith(prefix)) {
        changed = true;
      } else {
        next[k] = v;
      }
    }
    return { next: changed ? next : map, changed };
  };
  const older = prune(get().loadingOlderByThread);
  const steps = prune(get().loadingStepsByMsg);
  const body = prune(get().loadingBodyByMsg);
  for (const key of afterChainCountByThread.keys()) {
    if (key.startsWith(prefix)) afterChainCountByThread.delete(key);
  }
  if (older.changed || steps.changed || body.changed) {
    set({
      ...(older.changed ? { loadingOlderByThread: older.next } : {}),
      ...(steps.changed ? { loadingStepsByMsg: steps.next } : {}),
      ...(body.changed ? { loadingBodyByMsg: body.next } : {}),
    });
  }
}

export function messageLazyKey(fullTid: string, dbId: number): string {
  return `${fullTid}:${dbId}`;
}

export function getMinDbId(messages: ChatMessage[]): number {
  let min = 0;
  for (const m of messages) {
    if (typeof m.dbId === 'number' && m.dbId > 0 && (min === 0 || m.dbId < min)) {
      min = m.dbId;
    }
  }
  return min;
}

export function getMaxDbId(messages: ChatMessage[]): number {
  let max = 0;
  for (const m of messages) {
    if (typeof m.dbId === 'number' && m.dbId > max) {
      max = m.dbId;
    }
  }
  return max;
}

export function createMessagesPageSlice(set: StoreSet, get: StoreGet): MessagesPageSlice {
  return {
    loadingOlderByThread: {},
    loadingStepsByMsg: {},
    loadingBodyByMsg: {},

    fetchThreadMessages: (fullTid, opts) => {
      if (!fullTid) return false;
      const rawTid = resolveRawThreadId(get().threads, fullTid);
      if (!rawTid) return false;
      const beforeId =
        typeof opts?.beforeId === 'number' && Number.isFinite(opts.beforeId) && opts.beforeId > 0
          ? Math.floor(opts.beforeId)
          : undefined;
      const afterId =
        typeof opts?.afterId === 'number' && Number.isFinite(opts.afterId) && opts.afterId > 0
          ? Math.floor(opts.afterId)
          : undefined;
      if (beforeId !== undefined && get().loadingOlderByThread[fullTid]) {
        return false;
      }
      const body: Record<string, unknown> = {
        threadId: rawTid,
        limit: opts?.limit ?? (afterId !== undefined ? 50 : 30),
        ...(beforeId !== undefined ? { beforeId } : {}),
        ...(afterId !== undefined ? { afterId } : {}),
      };
      const sent = hostWS.send('thread.messages.fetch', rawTid, '', body);
      if (sent && beforeId !== undefined) {
        set({
          loadingOlderByThread: { ...get().loadingOlderByThread, [fullTid]: true },
        });
      }
      return sent;
    },

    fetchMessageSteps: (fullTid, dbId) => {
      if (!fullTid || !Number.isFinite(dbId) || dbId <= 0) return false;
      const cleanId = Math.floor(dbId);
      const key = messageLazyKey(fullTid, cleanId);
      if (get().loadingStepsByMsg[key]) return false;
      const rawTid = resolveRawThreadId(get().threads, fullTid);
      if (!rawTid) return false;
      const sent = hostWS.send('message.steps.fetch', rawTid, '', {
        threadId: rawTid,
        messageId: cleanId,
      });
      if (sent) {
        set({ loadingStepsByMsg: { ...get().loadingStepsByMsg, [key]: true } });
      }
      return sent;
    },

    fetchMessageBody: (fullTid, dbId) => {
      if (!fullTid || !Number.isFinite(dbId) || dbId <= 0) return false;
      const cleanId = Math.floor(dbId);
      const key = messageLazyKey(fullTid, cleanId);
      if (get().loadingBodyByMsg[key]) return false;
      const rawTid = resolveRawThreadId(get().threads, fullTid);
      if (!rawTid) return false;
      const sent = hostWS.send('message.body.fetch', rawTid, '', {
        threadId: rawTid,
        messageId: cleanId,
      });
      if (sent) {
        set({ loadingBodyByMsg: { ...get().loadingBodyByMsg, [key]: true } });
      }
      return sent;
    },
  };
}

function clearMapKey(map: Record<string, boolean>, key: string): Record<string, boolean> {
  if (!map[key]) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

export function handleMessagesPageEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'thread.messages.page') {
    const rawTid = String(b.threadId || env.threadId || '').trim();
    if (!rawTid) return true;
    const fullTid = scopedThreadKey(hostId, rawTid);
    const mode =
      b.mode === 'before' || b.mode === 'older' ? 'older' : b.mode === 'after' ? 'after' : 'initial';
    const rawMsgs = Array.isArray(b.messages) ? (b.messages as Array<Record<string, unknown>>) : [];
    const incoming = rawMsgs.map((m, idx) => mapWireMessage(hostId, rawTid, m, idx));
    const hasMoreBefore = typeof b.hasMoreBefore === 'boolean' ? b.hasMoreBefore : undefined;
    const hasMoreAfter = b.hasMoreAfter === true;
    const newestId = typeof b.newestId === 'number' && b.newestId > 0 ? b.newestId : getMaxDbId(incoming);
    const totalMessages = typeof b.totalMessages === 'number' ? b.totalMessages : undefined;
    const nextLoadingOlder =
      mode === 'older' || mode === 'initial'
        ? clearMapKey(get().loadingOlderByThread, fullTid)
        : get().loadingOlderByThread;

    const prevThread = get().threads.find((t) => t.id === fullTid);
    if (!prevThread) {
      if (nextLoadingOlder !== get().loadingOlderByThread) {
        set({ loadingOlderByThread: nextLoadingOlder });
      }
      return true;
    }

    let nextMessages: ChatMessage[];
    let prepended: ChatMessage[] = [];
    if (mode === 'older') {
      const merged = mergeOlderPage(prevThread.messages, incoming);
      nextMessages = merged.messages;
      prepended = merged.prepended;
    } else if (mode === 'after') {
      nextMessages = mergeAfterPage(prevThread.messages, incoming);
    } else {
      nextMessages = mergeInitialPage(prevThread.messages, incoming);
    }

    const updatedThread: Thread = {
      ...prevThread,
      ...(hasMoreBefore !== undefined && mode !== 'after' ? { hasMoreBefore } : {}),
      ...(totalMessages !== undefined ? { totalMessages } : {}),
      messages: nextMessages,
    };

    const patch: Partial<WorkspaceStore> = {
      threads: get().threads.map((t) => (t.id === fullTid ? updatedThread : t)),
      ...(nextLoadingOlder !== get().loadingOlderByThread ? { loadingOlderByThread: nextLoadingOlder } : {}),
    };

    const prevCursor = get().readState[fullTid];
    if (prevCursor) {
      if (mode === 'initial' && prevCursor.countableCount === 0 && prevCursor.lastTs > 0) {
        let readCount = 0;
        for (let i = 0; i < nextMessages.length; i += 1) {
          const msg = nextMessages[i];
          if (isCountableUnreadMessage(updatedThread, msg, i) && typeof msg.ts === 'number' && msg.ts <= prevCursor.lastTs) {
            readCount += 1;
          }
        }
        if (readCount > 0) {
          const nextReadState = {
            ...get().readState,
            [fullTid]: { ...prevCursor, countableCount: readCount },
          };
          patch.readState = nextReadState;
          saveHostReadState(get().user?.id, hostId, nextReadState);
        }
      } else if (mode === 'older' && prepended.length > 0) {
        let prependedCountable = 0;
        for (let i = 0; i < prepended.length; i += 1) {
          if (isCountableUnreadMessage(updatedThread, nextMessages[i], i)) {
            prependedCountable += 1;
          }
        }
        if (prependedCountable > 0) {
          const nextReadState = {
            ...get().readState,
            [fullTid]: { ...prevCursor, countableCount: prevCursor.countableCount + prependedCountable },
          };
          patch.readState = nextReadState;
          saveHostReadState(get().user?.id, hostId, nextReadState);
        }
      }
    }

    set(patch);
    if (mode === 'after') {
      if (hasMoreAfter && newestId > 0) {
        const prevChain = afterChainCountByThread.get(fullTid) ?? 0;
        if (prevChain < MAX_AFTER_CHAIN_PAGES) {
          afterChainCountByThread.set(fullTid, prevChain + 1);
          get().fetchThreadMessages(fullTid, { afterId: newestId, limit: 50 });
        } else {
          afterChainCountByThread.delete(fullTid);
        }
      } else {
        afterChainCountByThread.delete(fullTid);
      }
    }
    return true;
  }

  if (env.type === 'message.steps.result') {
    const rawTid = String(b.threadId || env.threadId || '').trim();
    const dbId = Number(b.messageId ?? b.dbId ?? b.id ?? 0);
    if (!rawTid || !Number.isFinite(dbId) || dbId <= 0) return true;
    const cleanId = Math.floor(dbId);
    const fullTid = scopedThreadKey(hostId, rawTid);
    const key = messageLazyKey(fullTid, cleanId);
    const nextLoading = clearMapKey(get().loadingStepsByMsg, key);
    const rawSteps =
      typeof b.steps === 'string'
        ? b.steps
        : Array.isArray(b.steps)
          ? JSON.stringify(b.steps)
          : undefined;
    if (b.ok === false || rawSteps === undefined) {
      set({ loadingStepsByMsg: nextLoading });
      if (b.error) get().flash(`加载步骤失败：${String(b.error)}`);
      return true;
    }
    set({
      loadingStepsByMsg: nextLoading,
      threads: get().threads.map((t) =>
        t.id === fullTid
          ? {
              ...t,
              messages: t.messages.map((m) => (m.dbId === cleanId ? { ...m, steps: rawSteps } : m)),
            }
          : t,
      ),
    });
    return true;
  }

  if (env.type === 'message.body.result') {
    const rawTid = String(b.threadId || env.threadId || '').trim();
    const dbId = Number(b.messageId ?? b.dbId ?? b.id ?? 0);
    if (!rawTid || !Number.isFinite(dbId) || dbId <= 0) return true;
    const cleanId = Math.floor(dbId);
    const fullTid = scopedThreadKey(hostId, rawTid);
    const key = messageLazyKey(fullTid, cleanId);
    const nextLoading = clearMapKey(get().loadingBodyByMsg, key);
    const fullText =
      typeof b.text === 'string' ? b.text : typeof b.body === 'string' ? b.body : undefined;
    if (b.ok === false || fullText === undefined) {
      set({ loadingBodyByMsg: nextLoading });
      if (b.error) get().flash(`加载完整内容失败：${String(b.error)}`);
      return true;
    }
    set({
      loadingBodyByMsg: nextLoading,
      threads: get().threads.map((t) =>
        t.id === fullTid
          ? {
              ...t,
              messages: t.messages.map((m) =>
                m.dbId === cleanId ? { ...m, text: fullText, textTruncated: false } : m,
              ),
            }
          : t,
      ),
    });
    return true;
  }

  return false;
}
