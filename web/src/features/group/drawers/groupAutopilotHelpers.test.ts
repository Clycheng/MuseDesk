import { describe, expect, it } from 'vitest';
import {
  AUTOPILOT_MAX_TURNS_OPTIONS,
  AUTOPILOT_MAX_WAVES_OPTIONS,
  buildOptimisticAutopilotState,
  DEFAULT_AUTOPILOT_CONFIG,
  formatAutopilotHeaderBadge,
  formatAutopilotMetrics,
  formatAutopilotNotice,
  normalizeAutopilotConfig,
  parseAutopilotSummaryNotice,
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

  it('formats header autopilot badge across disabled, active, cooldown, and expired-cooldown states', () => {
    expect(formatAutopilotHeaderBadge(undefined, 100_000, true)).toBeNull();
    expect(formatAutopilotHeaderBadge(resolveThreadAutopilot(undefined), 100_000, true)).toBeNull();

    const base = {
      ...resolveThreadAutopilot(undefined),
      enabled: true,
      wavesToday: 2,
      config: { ...DEFAULT_AUTOPILOT_CONFIG, maxWavesPerDay: 6 },
    };
    expect(formatAutopilotHeaderBadge(base, 100_000, true)).toEqual({
      kind: 'active',
      shortLabel: '2/6',
      fullLabel: '自动波次 2/6',
    });
    expect(formatAutopilotHeaderBadge(base, 100_000, false)).toEqual({
      kind: 'active',
      shortLabel: '2/6',
      fullLabel: 'Auto 2/6',
    });

    const cooling = { ...base, cooldownUntilMs: 100_000 + 44_200 };
    expect(formatAutopilotHeaderBadge(cooling, 100_000, true)).toEqual({
      kind: 'cooldown',
      shortLabel: '45s',
      fullLabel: '冷却中 45s',
      cooldownRemainingSec: 45,
    });
    expect(formatAutopilotHeaderBadge(cooling, 100_000, false)).toEqual({
      kind: 'cooldown',
      shortLabel: '45s',
      fullLabel: 'Cooldown 45s',
      cooldownRemainingSec: 45,
    });
    expect(formatAutopilotHeaderBadge(cooling, 150_000, true)?.kind).toBe('active');
  });

  it('parses Chinese and English daily wave summary notices and ignores unrelated system text', () => {
    expect(parseAutopilotSummaryNotice('普通系统提示')).toBeNull();
    expect(parseAutopilotSummaryNotice('')).toBeNull();

    const zhText =
      '【每日波次总结】日期：2027-01-02｜已完成波次：3/3｜下一波次：第 4 波｜收口原因：今日全自动进化已达预算上限（3/3 波），已自动停机等待次日重置或手动调整。';
    expect(parseAutopilotSummaryNotice(zhText)).toEqual({
      dayKey: '2027-01-02',
      wavesText: '3/3',
      nextWaveText: '第 4 波',
      reason: '今日全自动进化已达预算上限（3/3 波），已自动停机等待次日重置或手动调整。',
      rawText: zhText,
    });

    const enText =
      '[Daily Wave Summary] Date: 2027-01-02 | Completed Waves: 4/6 | Next Wave: Wave #5 | Stop Reason: Daily budget reached.';
    expect(parseAutopilotSummaryNotice(enText)).toEqual({
      dayKey: '2027-01-02',
      wavesText: '4/6',
      nextWaveText: 'Wave #5',
      reason: 'Daily budget reached.',
      rawText: enText,
    });

    expect(parseAutopilotSummaryNotice('【每日波次总结】今日全部波次已完成')).toEqual({
      dayKey: undefined,
      wavesText: undefined,
      nextWaveText: undefined,
      reason: '今日全部波次已完成',
      rawText: '【每日波次总结】今日全部波次已完成',
    });
  });
});
