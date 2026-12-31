import {
  parseWireReadCursors,
  reconcileCommittedUserMessages,
  reconcileRemoteReadCursors,
} from '@musedesk/core';
import {
  clearHandoffTimer,
  saveHostReadState,
  scopedThreadKey,
} from '@/stores/slices/storeHelpers';
import { makeDefaultContextHealth, mergeContextHealth } from '@/stores/slices/wireMappers';
import type { QueuedMessageItem, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { ContextHealth, InjectedDocSummary, MemoryItem, SessionEpoch, WsEnvelope } from '@/types/musedesk';

export function handleMemoryAndThreadEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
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
      const workspaceId = typeof stateObj.workspaceId === 'string' ? stateObj.workspaceId : prev?.workspaceId;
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
    return true;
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
    return true;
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
    get().flash(b.ok ? '已整理记忆，保留重点并开启新一轮对话' : `整理失败：${String(b.error || b.message || '未知错误')}`);
    return true;
  }

  if (env.type === 'thread.read.updated') {
    const remoteMap = parseWireReadCursors(b.cursors, (rawTid) => scopedThreadKey(hostId, rawTid));
    if (Object.keys(remoteMap).length > 0 && get().activeHostId === hostId) {
      const merged = reconcileRemoteReadCursors(get().readState, remoteMap);
      set({ readState: merged });
      saveHostReadState(get().user?.id, hostId, merged);
    }
    return true;
  }

  if (env.type === 'thread.queue.updated') {
    const rawTid = String(b.threadId || env.threadId || '');
    if (rawTid) {
      const fullTid = `${hostId}:${rawTid}`;
      const items = Array.isArray(b.items) ? (b.items as QueuedMessageItem[]) : [];
      set({ queuedMessages: { ...get().queuedMessages, [fullTid]: items } });
    }
    return true;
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
          patch.threads = get().threads.map((t) => (t.id === fullTid ? { ...t, messages: res.nextMessages } : t));
        }
        if (res.queueChanged) {
          patch.queuedMessages = { ...get().queuedMessages, [fullTid]: res.nextQueue };
        }
        if (patch.threads || patch.queuedMessages) set(patch);
      }
    }
    return true;
  }

  return false;
}
