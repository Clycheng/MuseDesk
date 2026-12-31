import { hostWS } from '@/lib/ws';
import { resolveRawThreadId } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import {
  clearAfterChainForHost,
  getMaxDbId,
  handleMessagesPageEnvelope,
  messageLazyKey,
} from '@/stores/slices/wsDispatchMessagesPageHandlers';
import type { ChatMessage } from '@/types/musedesk';

export { getMaxDbId, handleMessagesPageEnvelope, messageLazyKey };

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
  clearAfterChainForHost(hostId);
  if (older.changed || steps.changed || body.changed) {
    set({
      ...(older.changed ? { loadingOlderByThread: older.next } : {}),
      ...(steps.changed ? { loadingStepsByMsg: steps.next } : {}),
      ...(body.changed ? { loadingBodyByMsg: body.next } : {}),
    });
  }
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
