import { describe, expect, it } from 'vitest';
import {
  AUTOPILOT_MAX_TURNS_OPTIONS,
  AUTOPILOT_MAX_WAVES_OPTIONS,
  buildOptimisticAutopilotState,
  DEFAULT_AUTOPILOT_CONFIG,
  formatAutopilotMetrics,
  formatAutopilotNotice,
  normalizeAutopilotConfig,
  resolveThreadAutopilot,
} from './groupAutopilotHelpers';

describe('groupAutopilotHelpers', () => {
  it('exposes spec budget options and normalizes out-of-range or invalid values safely', () => {
    expect(AUTOPILOT_MAX_WAVES_OPTIONS).toEqual([2, 6, 10, 20]);
    expect(AUTOPILOT_MAX_TURNS_OPTIONS).toEqual([20, 30, 45]);
    expect(normalizeAutopilotConfig()).toEqual(DEFAULT_AUTOPILOT_CONFIG);
    expect(
      normalizeAutopilotConfig({
        maxWavesPerDay: 0,
        maxTurnsPerWave: -5,
        maxConsecutiveFailures: Number.NaN,
        cooldownSec: 9999,
      }),
    ).toEqual({
      maxWavesPerDay: 6,
      maxTurnsPerWave: 30,
      maxConsecutiveFailures: 2,
      cooldownSec: 600,
    });
    expect(
      normalizeAutopilotConfig({
        maxWavesPerDay: 99,
        maxTurnsPerWave: 2,
        maxConsecutiveFailures: 9,
        cooldownSec: 3,
      }),
    ).toEqual({
      maxWavesPerDay: 20,
      maxTurnsPerWave: 5,
      maxConsecutiveFailures: 5,
      cooldownSec: 10,
    });
  });

  it('degrades legacy undefined autopilot safely and builds optimistic state without clobbering budgets', () => {
    const legacy = resolveThreadAutopilot(undefined);
    expect(legacy.enabled).toBe(false);
    expect(legacy.config).toEqual(DEFAULT_AUTOPILOT_CONFIG);
    expect(legacy.waveIndex).toBe(0);

    const enabled = buildOptimisticAutopilotState(
      {
        ...legacy,
        config: { maxWavesPerDay: 10, maxTurnsPerWave: 45, maxConsecutiveFailures: 3, cooldownSec: 90 },
        consecutiveFailures: 2,
        handoffStreak: 4,
        lastStopReason: '单波超限',
      },
      true,
      { maxWavesPerDay: 20 },
    );
    expect(enabled.config).toEqual({
      maxWavesPerDay: 20,
      maxTurnsPerWave: 45,
      maxConsecutiveFailures: 3,
      cooldownSec: 90,
    });
    expect(enabled.nextState.enabled).toBe(true);
    expect(enabled.nextState.waveIndex).toBe(1);
    expect(enabled.nextState.consecutiveFailures).toBe(0);
    expect(enabled.nextState.handoffStreak).toBe(0);
    expect(enabled.nextState.lastStopReason).toBe('');

    const disabled = buildOptimisticAutopilotState(
      { ...enabled.nextState, lastStopReason: '用户已手动停止' },
      false,
    );
    expect(disabled.nextState.enabled).toBe(false);
    expect(disabled.nextState.lastStopReason).toBe('用户已手动停止');
  });

  it('formats metrics and prioritizes active cooldown over lastStopReason', () => {
    const active = {
      ...resolveThreadAutopilot(undefined),
      enabled: true,
      waveIndex: 3,
      wavesToday: 2,
      waveTurns: 11,
      cooldownUntilMs: 100_000 + 24_100,
      lastStopReason: '旧停机原因',
    };
    expect(formatAutopilotMetrics(active, true)).toBe('今日波次 2 / 6 · 当前第 3 波 · 第 11/30 轮');
    expect(formatAutopilotMetrics(active, false)).toBe('Today 2/6 waves · Wave #3 · Turn 11/30');

    expect(formatAutopilotNotice(active, 100_000, true)).toEqual({
      kind: 'cooldown',
      text: '波次冷却中，约 25 秒后自动继续',
    });
    expect(formatAutopilotNotice(active, 100_000, false)).toEqual({
      kind: 'cooldown',
      text: 'Cooling down, resuming in ~25s',
    });
    expect(formatAutopilotNotice(active, 130_000, true)).toEqual({
      kind: 'stopped',
      text: '旧停机原因',
    });
    expect(formatAutopilotNotice({ ...active, cooldownUntilMs: undefined, lastStopReason: '  ' }, 100_000, true)).toBeNull();
  });
});
