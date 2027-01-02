import type { WsConnectionStatus } from '@/lib/ws';
import type { Host, Thread } from '@/types/musedesk';
import {
  buildReadCursor,
  mergeReadCursor,
  type ReadStateMap,
  type ThreadReadCursor,
} from '@musedesk/core';

export interface ReadCursorEntry {
  rawThreadId: string;
  cursor: ThreadReadCursor;
}

export interface CollectReadStateUpdatesParams {
  threads: Thread[];
  readState: ReadStateMap;
  hostId?: string;
  threadIds?: string[];
  now?: number;
}

export interface CollectReadStateUpdatesResult {
  nextMap: ReadStateMap;
  changedEntries: ReadCursorEntry[];
  clearedCount: number;
}

export function hasReadCursorChanged(
  prev: ThreadReadCursor | undefined,
  next: ThreadReadCursor,
): boolean {
  return (
    !prev ||
    prev.countableCount !== next.countableCount ||
    prev.lastTs !== next.lastTs ||
    (prev.lastReadMsgId ?? 0) !== (next.lastReadMsgId ?? 0)
  );
}

export function collectReadStateUpdates({
  threads,
  readState,
  hostId,
  threadIds,
  now,
}: CollectReadStateUpdatesParams): CollectReadStateUpdatesResult {
  if (threadIds && threadIds.length === 0) {
    return { nextMap: readState, changedEntries: [], clearedCount: 0 };
  }
  const targetSet = threadIds ? new Set(threadIds) : null;
  const nextMap: ReadStateMap = { ...readState };
  const changedEntries: ReadCursorEntry[] = [];

  for (const thread of threads) {
    if (hostId && thread.hostId !== hostId) continue;
    if (targetSet && !targetSet.has(thread.id)) continue;
    const built = now === undefined ? buildReadCursor(thread) : buildReadCursor(thread, now);
    const prev = nextMap[thread.id];
    const cursor = mergeReadCursor(prev, built) ?? built;
    if (hasReadCursorChanged(prev, cursor)) {
      nextMap[thread.id] = cursor;
      changedEntries.push({ rawThreadId: thread.rawId || thread.id, cursor });
    }
  }

  return {
    nextMap: changedEntries.length > 0 ? nextMap : readState,
    changedEntries,
    clearedCount: changedEntries.length,
  };
}

export function canEmitMarkReadToHost(
  wsStatus: WsConnectionStatus | string,
  host: Pick<Host, 'accessRole' | 'accessMode'> | undefined,
): boolean {
  if (wsStatus !== 'connected') return false;
  if (host?.accessRole === 'member' && host?.accessMode !== 'isolated_tenant') return false;
  return true;
}

export function shouldFetchInitialThreadPage(thread: Thread | undefined): boolean {
  if (!thread || thread.historyPaged !== true) return false;
  if ((thread.totalMessages ?? 0) <= 0) return false;
  return thread.messages.filter((m) => !m.streaming).length === 0;
}

export function buildClearedThreadState(thread: Thread, now = Date.now()): Thread {
  return {
    ...thread,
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
    messages: [{ id: `sys_${now}`, from: 'system', text: '对话记录已清空，开启全新话题。' }],
  };
}

export function buildInterruptedThreadState(thread: Thread): {
  affectedAgentIds: Set<string>;
  nextThread: Thread;
} {
  const affectedAgentIds = new Set<string>([thread.agentId, ...thread.members, ...thread.typing].filter(Boolean));
  const nextThread: Thread = {
    ...thread,
    typing: [],
    ...(thread.autopilot?.enabled
      ? { autopilot: { ...thread.autopilot, enabled: false, lastStopReason: '用户已手动停止' } }
      : {}),
    messages: thread.messages.map((m) => {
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
  };
  return { affectedAgentIds, nextThread };
}
