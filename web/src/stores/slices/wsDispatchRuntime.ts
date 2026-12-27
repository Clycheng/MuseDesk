import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { RuntimeRecoveryCard, ThreadRunMode, ThreadRunStatus, WsEnvelope } from '@/types/musedesk';

const VALID_THREAD_RUN_STATUSES = new Set<ThreadRunStatus>([
  'idle',
  'running',
  'awaiting_approval',
  'stalled',
  'user_stopped',
  'completed',
]);

export function parseThreadRunStatus(raw: unknown): ThreadRunStatus | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim() as ThreadRunStatus;
  return VALID_THREAD_RUN_STATUSES.has(normalized) ? normalized : undefined;
}

export function handleRuntimeEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'runtime.state.updated') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    if (fullTid) {
      const nextMode: ThreadRunMode | undefined =
        b.runMode === 'execution' || b.runMode === 'discussion' ? b.runMode : undefined;
      const nextStatus = parseThreadRunStatus(b.runStatus) ?? parseThreadRunStatus(b.status);
      const hasPausedReason = Object.prototype.hasOwnProperty.call(b, 'pausedReason');
      const nextPausedReason = hasPausedReason ? String(b.pausedReason || '') : undefined;
      const nextHasSideEffect = typeof b.hasSideEffect === 'boolean' ? b.hasSideEffect : undefined;
      const shouldClearCard =
        nextStatus === 'running' ||
        nextStatus === 'idle' ||
        nextStatus === 'user_stopped' ||
        nextStatus === 'completed';

      set({
        threads: get().threads.map((t) =>
          t.id === fullTid
            ? {
                ...t,
                ...(nextMode ? { runMode: nextMode } : {}),
                ...(nextStatus ? { runStatus: nextStatus } : {}),
                ...(hasPausedReason ? { runPausedReason: nextPausedReason } : {}),
                ...(nextHasSideEffect !== undefined ? { runHasSideEffect: nextHasSideEffect } : {}),
              }
            : t,
        ),
        ...(shouldClearCard
          ? {
              runtimeRecoveryByThread: {
                ...get().runtimeRecoveryByThread,
                [fullTid]: null,
              },
            }
          : {}),
      });
    }
    return true;
  }

  if (env.type === 'runtime.recovery.card') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    if (fullTid) {
      const nextMode: ThreadRunMode | undefined =
        b.runMode === 'execution' || b.runMode === 'discussion' ? b.runMode : undefined;
      const nextStatus: ThreadRunStatus = parseThreadRunStatus(b.status) ?? 'awaiting_approval';
      const nextPausedReason = typeof b.pausedReason === 'string' ? b.pausedReason : '';
      const nextHasSideEffect = typeof b.hasSideEffect === 'boolean' ? b.hasSideEffect : undefined;
      const card: RuntimeRecoveryCard = {
        threadId: fullTid,
        ...(typeof b.workspaceId === 'string' && b.workspaceId ? { workspaceId: b.workspaceId } : {}),
        ...(nextMode ? { runMode: nextMode } : {}),
        status: nextStatus,
        ...(nextHasSideEffect !== undefined ? { hasSideEffect: nextHasSideEffect } : {}),
        ...(typeof b.leadAgentName === 'string' && b.leadAgentName ? { leadAgentName: b.leadAgentName } : {}),
        ...(nextPausedReason ? { pausedReason: nextPausedReason } : {}),
        ...(Array.isArray(b.actions)
          ? { actions: b.actions.map((x) => String(x || '').trim()).filter(Boolean) }
          : {}),
      };
      set({
        threads: get().threads.map((t) =>
          t.id === fullTid
            ? {
                ...t,
                ...(nextMode ? { runMode: nextMode } : {}),
                runStatus: nextStatus,
                runPausedReason: nextPausedReason,
                ...(nextHasSideEffect !== undefined ? { runHasSideEffect: nextHasSideEffect } : {}),
              }
            : t,
        ),
        runtimeRecoveryByThread: {
          ...get().runtimeRecoveryByThread,
          [fullTid]: card,
        },
      });
    }
    return true;
  }

  return false;
}
