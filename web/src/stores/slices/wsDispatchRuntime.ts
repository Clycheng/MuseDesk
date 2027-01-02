import { parseAutopilotConstitutionDoc } from '@/features/group/drawers/autopilotConstitutionHelpers';
import { normalizeAutopilotConfig } from '@/features/group/drawers/groupAutopilotHelpers';
import { parseAutopilotLastSignals, parseAutopilotRecentWaves } from '@/features/group/drawers/groupAutopilotHistoryHelpers';
import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type {
  RuntimeRecoveryCard,
  ThreadAutopilotConfig,
  ThreadAutopilotState,
  ThreadRunMode,
  ThreadRunStatus,
  WsEnvelope,
} from '@/types/musedesk';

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

function nonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

export function parseThreadAutopilot(raw: unknown): ThreadAutopilotState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const rawCfg =
    obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)
      ? (obj.config as Partial<ThreadAutopilotConfig>)
      : undefined;
  const wavesDayKey = typeof obj.wavesDayKey === 'string' && obj.wavesDayKey.trim() ? obj.wavesDayKey.trim() : undefined;
  const cooldownUntilMs =
    typeof obj.cooldownUntilMs === 'number' && Number.isFinite(obj.cooldownUntilMs) && obj.cooldownUntilMs > 0
      ? Math.floor(obj.cooldownUntilMs)
      : undefined;
  const lastStopReason =
    typeof obj.lastStopReason === 'string' && obj.lastStopReason.trim() ? obj.lastStopReason.trim() : undefined;
  const constitutionFound = typeof obj.constitutionFound === 'boolean' ? obj.constitutionFound : undefined;
  const lastSignalCount =
    typeof obj.lastSignalCount === 'number' && Number.isFinite(obj.lastSignalCount) && obj.lastSignalCount >= 0
      ? Math.floor(obj.lastSignalCount)
      : undefined;
  const lastSignals = parseAutopilotLastSignals(obj.lastSignals);
  const recentWaves = parseAutopilotRecentWaves(obj.recentWaves);
  return {
    enabled: Boolean(obj.enabled),
    config: normalizeAutopilotConfig(rawCfg),
    waveIndex: nonNegInt(obj.waveIndex),
    wavesToday: nonNegInt(obj.wavesToday),
    ...(wavesDayKey ? { wavesDayKey } : {}),
    waveTurns: nonNegInt(obj.waveTurns),
    consecutiveFailures: nonNegInt(obj.consecutiveFailures),
    handoffStreak: nonNegInt(obj.handoffStreak),
    ...(cooldownUntilMs !== undefined ? { cooldownUntilMs } : {}),
    ...(lastStopReason ? { lastStopReason } : {}),
    ...(constitutionFound !== undefined ? { constitutionFound } : {}),
    ...(lastSignalCount !== undefined ? { lastSignalCount } : {}),
    ...(lastSignals ? { lastSignals } : {}),
    ...(recentWaves ? { recentWaves } : {}),
  };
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
      const nextAutopilot = parseThreadAutopilot(b.autopilot);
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
                ...(nextAutopilot ? { autopilot: nextAutopilot } : {}),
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

  if (env.type === 'runtime.autopilotConstitution') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    if (fullTid) {
      const prevTs = get().autopilotConstitutionByThread?.[fullTid]?.updatedAtMs ?? 0;
      const doc = parseAutopilotConstitutionDoc(b, fullTid, Math.max(Date.now(), prevTs + 1));
      if (doc) {
        set({
          autopilotConstitutionByThread: {
            ...(get().autopilotConstitutionByThread ?? {}),
            [fullTid]: doc,
          },
        });
      }
    }
    return true;
  }

  return false;
}
