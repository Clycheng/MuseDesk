import type { ReadStateMap, ThreadReadCursor } from './threadAttention';

/**
 * Monotonically merges two read cursors for the same thread (MAX watermark semantics).
 * Guarantees a stale device cursor can never regress a newer read watermark on another device.
 */
export function mergeReadCursor(
  local: ThreadReadCursor | undefined,
  remote: ThreadReadCursor | undefined,
): ThreadReadCursor | undefined {
  if (!local) return remote ? { ...remote } : undefined;
  if (!remote) return { ...local };

  const localTs = typeof local.lastTs === 'number' && local.lastTs > 0 ? local.lastTs : 0;
  const remoteTs = typeof remote.lastTs === 'number' && remote.lastTs > 0 ? remote.lastTs : 0;
  const localMsgId = typeof local.lastReadMsgId === 'number' && local.lastReadMsgId > 0 ? local.lastReadMsgId : 0;
  const remoteMsgId = typeof remote.lastReadMsgId === 'number' && remote.lastReadMsgId > 0 ? remote.lastReadMsgId : 0;
  const maxMsgId = Math.max(localMsgId, remoteMsgId);
  const maxUpdatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);

  if (remoteTs > localTs) {
    return {
      countableCount: Math.max(0, remote.countableCount || 0),
      lastTs: remoteTs,
      ...(maxMsgId > 0 ? { lastReadMsgId: maxMsgId } : {}),
      updatedAt: maxUpdatedAt,
    };
  }
  if (remoteTs === localTs) {
    return {
      countableCount: Math.max(local.countableCount || 0, remote.countableCount || 0),
      lastTs: localTs,
      ...(maxMsgId > 0 ? { lastReadMsgId: maxMsgId } : {}),
      updatedAt: maxUpdatedAt,
    };
  }
  return {
    countableCount: Math.max(0, local.countableCount || 0),
    lastTs: localTs,
    ...(maxMsgId > 0 ? { lastReadMsgId: maxMsgId } : {}),
    updatedAt: maxUpdatedAt,
  };
}

/**
 * Merges a map of remote read cursors into a local ReadStateMap monotonically.
 */
export function reconcileRemoteReadCursors(localMap: ReadStateMap, remoteMap: ReadStateMap): ReadStateMap {
  const keys = Object.keys(remoteMap);
  if (keys.length === 0) return localMap;
  const next: ReadStateMap = { ...localMap };
  for (const tid of keys) {
    const merged = mergeReadCursor(next[tid], remoteMap[tid]);
    if (merged) next[tid] = merged;
  }
  return next;
}

/**
 * Parses a wire `readCursors` map or `cursors` array from `host.state` / `thread.read.updated`
 * into a host-scoped ReadStateMap.
 */
export function parseWireReadCursors(
  raw: unknown,
  scopeThreadId: (rawThreadId: string) => string,
): ReadStateMap {
  const out: ReadStateMap = {};
  const ingest = (fallbackTid: string, entry: unknown) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const rawTid = typeof obj.threadId === 'string' && obj.threadId.trim() ? obj.threadId.trim() : fallbackTid.trim();
    if (!rawTid) return;
    const lastTs = typeof obj.lastReadTs === 'number' && obj.lastReadTs > 0 ? obj.lastReadTs : 0;
    const lastReadMsgId = typeof obj.lastReadMsgId === 'number' && obj.lastReadMsgId > 0 ? obj.lastReadMsgId : 0;
    const countableCount = typeof obj.countableCount === 'number' && obj.countableCount > 0 ? obj.countableCount : 0;
    const updatedAt = typeof obj.updatedAt === 'number' && obj.updatedAt > 0 ? obj.updatedAt : Date.now();
    if (lastTs === 0 && lastReadMsgId === 0 && countableCount === 0) return;
    const scopedId = scopeThreadId(rawTid);
    const cursor: ThreadReadCursor = {
      countableCount,
      lastTs,
      ...(lastReadMsgId > 0 ? { lastReadMsgId } : {}),
      updatedAt,
    };
    const merged = mergeReadCursor(out[scopedId], cursor);
    if (merged) out[scopedId] = merged;
  };

  if (Array.isArray(raw)) {
    for (const item of raw) ingest('', item);
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) ingest(k, v);
  }
  return out;
}
