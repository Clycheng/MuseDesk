import { hostWS } from '@/lib/ws';
import { isCountableUnreadMessage, mergeCommittedAttachments } from '@musedesk/core';
import {
  resolveRawThreadId,
  saveHostReadState,
  scopedThreadKey,
} from '@/stores/slices/storeHelpers';
import { mapWireMessage } from '@/stores/slices/wireMappers';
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

function mergeInitialPage(prevMessages: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const next: ChatMessage[] = [...incoming];
  const seenIds = new Set(next.map((m) => m.id));
  const seenDbIds = new Set(next.map((m) => m.dbId).filter((x): x is number => typeof x === 'number'));
  const seenApprovalReqIds = new Set(
    next.map((m) => m.approval?.reqId).filter((x): x is string => Boolean(x)),
  );
  for (const pm of prevMessages) {
    if (pm.streaming) {
      if (!seenIds.has(pm.id)) {
        next.push(pm);
        seenIds.add(pm.id);
      }
      continue;
    }
    if (pm.approval && (!pm.approval.done || pm.approval.kind === 'platform_admin_plan')) {
      const reqId = pm.approval.reqId || '';
      if (seenIds.has(pm.id)) continue;
      if (reqId && seenApprovalReqIds.has(reqId)) continue;
      if (typeof pm.dbId === 'number' && seenDbIds.has(pm.dbId)) continue;
      next.push(pm);
      seenIds.add(pm.id);
      if (reqId) seenApprovalReqIds.add(reqId);
    }
  }
  return next;
}

function mergeOlderPage(
  prevMessages: ChatMessage[],
  incoming: ChatMessage[],
): { messages: ChatMessage[]; prepended: ChatMessage[] } {
  const existingIds = new Set(prevMessages.map((m) => m.id));
  const existingDbIds = new Set(
    prevMessages.map((m) => m.dbId).filter((x): x is number => typeof x === 'number'),
  );
  const prepended: ChatMessage[] = [];
  for (const m of incoming) {
    if (existingIds.has(m.id)) continue;
    if (typeof m.dbId === 'number' && existingDbIds.has(m.dbId)) continue;
    existingIds.add(m.id);
    if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
    prepended.push(m);
  }
  return { messages: [...prepended, ...prevMessages], prepended };
}

function mergeAfterPage(prevMessages: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const nonStreaming: ChatMessage[] = [];
  const trailingStreaming: ChatMessage[] = [];
  for (const pm of prevMessages) {
    if (pm.streaming) trailingStreaming.push(pm);
    else nonStreaming.push(pm);
  }
  const existingIds = new Set(nonStreaming.map((m) => m.id));
  const existingDbIds = new Set(
    nonStreaming.map((m) => m.dbId).filter((x): x is number => typeof x === 'number'),
  );
  for (const m of incoming) {
    if (typeof m.dbId === 'number' && existingDbIds.has(m.dbId)) continue;
    if (existingIds.has(m.id)) continue;
    if (m.clientMsgId) {
      const cidIdx = nonStreaming.findIndex((x) => x.clientMsgId === m.clientMsgId);
      if (cidIdx >= 0) {
        const existing = nonStreaming[cidIdx];
        const mergedAtts = mergeCommittedAttachments(existing.attachments, m.attachments);
        nonStreaming[cidIdx] = {
          ...existing,
          ...m,
          id: existing.id,
          ...(mergedAtts && mergedAtts.length > 0 ? { attachments: mergedAtts } : {}),
        };
        if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
        continue;
      }
    }
    nonStreaming.push(m);
    existingIds.add(m.id);
    if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
  }
  return [...nonStreaming, ...trailingStreaming];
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
    const mode = b.mode === 'older' || b.mode === 'after' ? b.mode : 'initial';
    const rawMsgs = Array.isArray(b.messages) ? (b.messages as Array<Record<string, unknown>>) : [];
    const incoming = rawMsgs.map((m, idx) => mapWireMessage(hostId, rawTid, m, idx));
    const hasMoreBefore = typeof b.hasMoreBefore === 'boolean' ? b.hasMoreBefore : undefined;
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
