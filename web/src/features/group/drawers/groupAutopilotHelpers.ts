import type { ThreadAutopilotConfig, ThreadAutopilotState } from '@/types/musedesk';

export const DEFAULT_AUTOPILOT_CONFIG: ThreadAutopilotConfig = {
  maxWavesPerDay: 6,
  maxTurnsPerWave: 30,
  maxConsecutiveFailures: 2,
  cooldownSec: 60,
};

export const AUTOPILOT_MAX_WAVES_OPTIONS = [2, 6, 10, 20] as const;
export const AUTOPILOT_MAX_TURNS_OPTIONS = [20, 30, 45] as const;

function clampBudget(v: unknown, defVal: number, minVal: number, maxVal: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return defVal;
  return Math.min(maxVal, Math.max(minVal, Math.floor(v)));
}

export function normalizeAutopilotConfig(raw?: Partial<ThreadAutopilotConfig> | null): ThreadAutopilotConfig {
  return {
    maxWavesPerDay: clampBudget(raw?.maxWavesPerDay, DEFAULT_AUTOPILOT_CONFIG.maxWavesPerDay, 1, 20),
    maxTurnsPerWave: clampBudget(raw?.maxTurnsPerWave, DEFAULT_AUTOPILOT_CONFIG.maxTurnsPerWave, 5, 60),
    maxConsecutiveFailures: clampBudget(raw?.maxConsecutiveFailures, DEFAULT_AUTOPILOT_CONFIG.maxConsecutiveFailures, 1, 5),
    cooldownSec: clampBudget(raw?.cooldownSec, DEFAULT_AUTOPILOT_CONFIG.cooldownSec, 10, 600),
  };
}

export function resolveThreadAutopilot(state?: ThreadAutopilotState | null): ThreadAutopilotState {
  if (!state) {
    return {
      enabled: false,
      config: { ...DEFAULT_AUTOPILOT_CONFIG },
      waveIndex: 0,
      wavesToday: 0,
      waveTurns: 0,
      consecutiveFailures: 0,
      handoffStreak: 0,
    };
  }
  return { ...state, config: normalizeAutopilotConfig(state.config) };
}

export function buildOptimisticAutopilotState(
  current: ThreadAutopilotState | undefined,
  enabled: boolean,
  configPatch?: Partial<ThreadAutopilotConfig>,
): { config: ThreadAutopilotConfig; nextState: ThreadAutopilotState } {
  const prev = resolveThreadAutopilot(current);
  const config = normalizeAutopilotConfig(configPatch ? { ...prev.config, ...configPatch } : prev.config);
  const nextState: ThreadAutopilotState = enabled
    ? { ...prev, enabled: true, config, waveIndex: Math.max(1, prev.waveIndex), consecutiveFailures: 0, handoffStreak: 0, lastStopReason: '' }
    : { ...prev, enabled: false, config };
  return { config, nextState };
}

export function formatAutopilotMetrics(state: ThreadAutopilotState, isZh: boolean): string {
  const cfg = normalizeAutopilotConfig(state.config);
  const waveNo = state.waveIndex > 0 ? state.waveIndex : state.enabled ? 1 : 0;
  return isZh
    ? `今日波次 ${state.wavesToday} / ${cfg.maxWavesPerDay} · 当前第 ${waveNo} 波 · 第 ${state.waveTurns}/${cfg.maxTurnsPerWave} 轮`
    : `Today ${state.wavesToday}/${cfg.maxWavesPerDay} waves · Wave #${waveNo} · Turn ${state.waveTurns}/${cfg.maxTurnsPerWave}`;
}

export function formatAutopilotNotice(
  state: ThreadAutopilotState,
  nowMs: number,
  isZh: boolean,
): { kind: 'cooldown' | 'stopped'; text: string } | null {
  if (typeof state.cooldownUntilMs === 'number' && state.cooldownUntilMs > nowMs) {
    const sec = Math.max(1, Math.ceil((state.cooldownUntilMs - nowMs) / 1000));
    return { kind: 'cooldown', text: isZh ? `波次冷却中，约 ${sec} 秒后自动继续` : `Cooling down, resuming in ~${sec}s` };
  }
  const reason = state.lastStopReason?.trim();
  return reason ? { kind: 'stopped', text: reason } : null;
}
