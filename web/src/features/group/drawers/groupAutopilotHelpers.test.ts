import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { GroupAutopilotConstitutionPanel } from './GroupAutopilotConstitutionPanel';
import {
  AUTOPILOT_MAX_TURNS_OPTIONS,
  AUTOPILOT_MAX_WAVES_OPTIONS,
  buildOptimisticAutopilotState,
  DEFAULT_AUTOPILOT_CONFIG,
  DEFAULT_AUTOPILOT_CONSTITUTION_PATH,
  formatAutopilotHeaderBadge,
  formatAutopilotMetrics,
  formatAutopilotNotice,
  normalizeAutopilotConfig,
  parseAutopilotSummaryNotice,
  resolveThreadAutopilot,
  validateAutopilotConstitutionPath,
} from './groupAutopilotHelpers';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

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
      constitutionPath: 'EVOLUTION.md',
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
      constitutionPath: 'EVOLUTION.md',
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
      constitutionPath: 'EVOLUTION.md',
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

  it('validates constitution paths strictly, preserves optimistic constitution fields, and renders panel cleanly in ZH/EN', () => {
    expect(DEFAULT_AUTOPILOT_CONSTITUTION_PATH).toBe('EVOLUTION.md');
    expect(validateAutopilotConstitutionPath('')).toEqual({ ok: true, value: 'EVOLUTION.md' });
    expect(validateAutopilotConstitutionPath('  ./docs/EVOLUTION.md  ')).toEqual({ ok: true, value: 'docs/EVOLUTION.md' });
    expect(validateAutopilotConstitutionPath('docs\\rules.md')).toEqual({ ok: true, value: 'docs/rules.md' });

    expect(validateAutopilotConstitutionPath('/etc/passwd')).toEqual({ ok: false, reason: 'absolute_path' });
    expect(validateAutopilotConstitutionPath('\\windows\\win.ini')).toEqual({ ok: false, reason: 'absolute_path' });
    expect(validateAutopilotConstitutionPath('C:\\secret.md')).toEqual({ ok: false, reason: 'absolute_path' });
    expect(validateAutopilotConstitutionPath('../EVOLUTION.md')).toEqual({ ok: false, reason: 'unsafe_segment' });
    expect(validateAutopilotConstitutionPath('docs/../../secret.md')).toEqual({ ok: false, reason: 'unsafe_segment' });
    expect(validateAutopilotConstitutionPath('file:///etc/passwd')).toEqual({ ok: false, reason: 'illegal_scheme' });
    expect(validateAutopilotConstitutionPath('docs/a\0b.md')).toEqual({ ok: false, reason: 'illegal_scheme' });
    expect(validateAutopilotConstitutionPath('a'.repeat(161))).toEqual({ ok: false, reason: 'too_long' });
    expect(validateAutopilotConstitutionPath('docs/')).toEqual({ ok: false, reason: 'trailing_slash' });
    expect(validateAutopilotConstitutionPath('docs/CON.md')).toEqual({ ok: false, reason: 'unsafe_segment' });

    // Sensitive files, directories, extensions, and trailing-dot/space bypasses (P1-1 parity with Go IsSensitiveLocalPath)
    for (const sensitive of [
      '.env',
      '.env.local',
      'config/prod.env',
      '.env. ',
      '.git/config',
      '.ssh/id_rsa',
      '.aws/credentials',
      '.gnupg/pubring.kbx',
      '.kube/config',
      '.musedesk/data/node.db',
      'keychains/login.keychain',
      'engines.json',
      'credentials.json',
      'node.db-wal',
      'certs/server.pem',
      'tls/private.key',
      'id_ed25519',
      '.npmrc',
    ]) {
      expect(validateAutopilotConstitutionPath(sensitive)).toEqual({ ok: false, reason: 'sensitive_path' });
    }
    expect(normalizeAutopilotConfig({ constitutionPath: '.env' }).constitutionPath).toBe('EVOLUTION.md');

    // Preserves constitutionFound/lastSignalCount on unrelated budget update; clears constitutionFound when path changes
    const cur = {
      ...resolveThreadAutopilot(undefined),
      enabled: true,
      constitutionFound: true,
      lastSignalCount: 3,
      config: { ...DEFAULT_AUTOPILOT_CONFIG, constitutionPath: 'docs/EVOLUTION.md' },
    };
    const samePath = buildOptimisticAutopilotState(cur, true, { maxWavesPerDay: 10 });
    expect(samePath.config.constitutionPath).toBe('docs/EVOLUTION.md');
    expect(samePath.nextState.constitutionFound).toBe(true);
    expect(samePath.nextState.lastSignalCount).toBe(3);

    const newPath = buildOptimisticAutopilotState(cur, true, { constitutionPath: 'PLAN.md' });
    expect(newPath.config.constitutionPath).toBe('PLAN.md');
    expect(newPath.nextState.constitutionFound).toBeUndefined();
    expect(newPath.nextState.lastSignalCount).toBe(3);

    // SSR renders mounted/uninitialized/legacy states and EN 0 CJK (P2-3)
    useI18nStore.setState({ locale: 'zh-CN' });
    const zhMounted = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, { autopilot: cur, initialized: true, hostOffline: false, onSaveConstitutionPath: () => {} }),
    );
    expect(zhMounted).toContain('已挂载 docs/EVOLUTION.md');
    expect(zhMounted).toContain('启动前巡检信号：3 条');

    const zhUninit = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: resolveThreadAutopilot(undefined),
        initialized: false,
        hostOffline: false,
        onSaveConstitutionPath: () => {},
      }),
    );
    expect(zhUninit).toContain('保存或开启后探测');
    expect(zhUninit).not.toContain('旧版节点未上报');

    useI18nStore.setState({ locale: 'en' });
    const enLegacy = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: resolveThreadAutopilot(undefined),
        initialized: true,
        hostOffline: false,
        onSaveConstitutionPath: () => {},
      }),
    );
    expect(enLegacy).toContain('Not reported by legacy node');
    expect(enLegacy).toContain('Pre-wave patrol signals: idle');
    expect(enLegacy).not.toMatch(/[\u4e00-\u9fff]/);

    const enUninit = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: resolveThreadAutopilot(undefined),
        initialized: false,
        hostOffline: false,
        onSaveConstitutionPath: () => {},
      }),
    );
    expect(enUninit).toContain('Probed after save/enable');
    expect(enUninit).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
