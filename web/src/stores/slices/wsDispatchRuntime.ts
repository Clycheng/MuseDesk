import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { RuntimeRecoveryCard, ThreadRunMode, WsEnvelope } from '@/types/musedesk';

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
      const nextStatus =
        typeof b.runStatus === 'string' && b.runStatus.trim()
          ? b.runStatus.trim()
          : typeof b.status === 'string' && b.status.trim()
            ? b.status.trim()
            : undefined;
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
      const nextStatus = typeof b.status === 'string' && b.status.trim() ? b.status.trim() : 'waiting_approval';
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
