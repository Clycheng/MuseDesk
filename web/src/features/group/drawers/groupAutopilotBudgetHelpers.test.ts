import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import type { Host, Thread } from '@/types/musedesk';
import {
  AUTOPILOT_COOLDOWN_OPTIONS,
  AUTOPILOT_FAILURE_LIMIT_OPTIONS,
  formatAutopilotCooldownOption,
  GroupAutopilotBudgetPanel,
  hasAutopilotBreakerTripped,
} from './GroupAutopilotBudgetPanel';
import { resolveThreadAutopilot } from './groupAutopilotHelpers';
import { GroupAutopilotSection } from './GroupAutopilotSection';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

function makeHost(status: Host['status'] = 'online'): Host {
  return {
    id: 'h1', name: 'Mac', kind: 'mac', os: 'darwin', arch: 'arm64',
    status, engines: {}, usage: {},
  };
}

function makeGroupThread(patch: Partial<Thread> = {}): Thread {
  return {
    id: 'h1:g_1', rawId: 'g_1', hostId: 'h1', type: 'group', name: '研发群',
    agentId: '', members: ['h1:a1'], lead: 'h1:a1', workspace: '/repo',
    changes: 0, writer: null, typing: [], messages: [],
    ...patch,
  };
}

describe('Wave 15C: GroupAutopilotBudgetPanel & Section trigger/breaker controls (pure Node)', () => {
  it('exposes failure/cooldown option presets and formats cooldown labels cleanly (EN 0 CJK)', () => {
    expect(AUTOPILOT_FAILURE_LIMIT_OPTIONS).toEqual([2, 3, 5]);
    expect(AUTOPILOT_COOLDOWN_OPTIONS).toEqual([30, 60, 120, 300]);
    expect(formatAutopilotCooldownOption(30, true)).toBe('30 秒');
    expect(formatAutopilotCooldownOption(60, true)).toBe('60 秒');
    expect(formatAutopilotCooldownOption(120, true)).toBe('2 分钟');
    expect(formatAutopilotCooldownOption(300, true)).toBe('5 分钟');
    for (const [sec, en] of [[30, '30s'], [60, '60s'], [120, '2m'], [300, '5m']] as const) {
      expect(formatAutopilotCooldownOption(sec, false)).toBe(en);
      expect(formatAutopilotCooldownOption(sec, false)).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('detects breaker-tripped conditions accurately across failures, streak, stop reason, and stalled status', () => {
    const clean = resolveThreadAutopilot(undefined);
    expect(hasAutopilotBreakerTripped(clean, 'idle')).toBe(false);
    expect(hasAutopilotBreakerTripped({ ...clean, consecutiveFailures: 1 }, 'idle')).toBe(true);
    expect(hasAutopilotBreakerTripped({ ...clean, handoffStreak: 2 }, 'idle')).toBe(true);
    expect(hasAutopilotBreakerTripped({ ...clean, lastStopReason: '连续失败熔断' }, 'idle')).toBe(true);
    expect(hasAutopilotBreakerTripped({ ...clean, lastStopReason: '   ' }, 'idle')).toBe(false);
    expect(hasAutopilotBreakerTripped(clean, 'stalled')).toBe(true);
  });

  it('renders all 4 guardrail chip groups in GroupAutopilotBudgetPanel (ZH & EN 0 CJK) and disables when offline', () => {
    const ap = resolveThreadAutopilot({
      enabled: true,
      config: { maxWavesPerDay: 10, maxTurnsPerWave: 30, maxConsecutiveFailures: 3, cooldownSec: 120 },
      waveIndex: 1, wavesToday: 1, waveTurns: 0, consecutiveFailures: 0, handoffStreak: 0,
    });

    useI18nStore.setState({ locale: 'zh-CN' });
    const zh = renderToStaticMarkup(
      createElement(GroupAutopilotBudgetPanel, { autopilot: ap, hostOffline: false, onUpdateConfig: () => {} }),
    );
    expect(zh).toContain('data-testid="group-autopilot-waves-10"');
    expect(zh).toContain('data-testid="group-autopilot-turns-30"');
    expect(zh).toContain('data-testid="group-autopilot-failures-3"');
    expect(zh).toContain('data-testid="group-autopilot-cooldown-120"');
    expect(zh).toContain('连续失败熔断阈值');
    expect(zh).toContain('2 分钟');

    useI18nStore.setState({ locale: 'en' });
    const en = renderToStaticMarkup(
      createElement(GroupAutopilotBudgetPanel, { autopilot: ap, hostOffline: true, onUpdateConfig: () => {} }),
    );
    expect(en).toContain('Failure Breaker Limit');
    expect(en).toContain('Wave Cooldown');
    expect(en).toContain('disabled=""');
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('renders Start Next Wave and Reset Breaker button visibility & disable guards cleanly in ZH & EN (0 CJK)', () => {
    const baseAp = resolveThreadAutopilot({
      enabled: true,
      config: { maxWavesPerDay: 6, maxTurnsPerWave: 30, maxConsecutiveFailures: 2, cooldownSec: 60 },
      waveIndex: 2, wavesToday: 1, waveTurns: 0, consecutiveFailures: 0, handoffStreak: 0,
    });

    // Enabled + idle + clean: trigger enabled, reset hidden
    useI18nStore.setState({ locale: 'zh-CN' });
    const idleZh = renderToStaticMarkup(
      createElement(GroupAutopilotSection, { host: makeHost('online'), thread: makeGroupThread({ autopilot: baseAp }) }),
    );
    expect(idleZh).toContain('data-testid="group-autopilot-trigger-btn"');
    expect(idleZh).toContain('立即开跑下一波');
    expect(idleZh).not.toContain('data-testid="group-autopilot-trigger-btn" disabled=""');
    expect(idleZh).not.toContain('data-testid="group-autopilot-reset-breaker-btn"');

    // Daily limit reached -> trigger disabled
    const exhaustedEn = renderToStaticMarkup(
      createElement(GroupAutopilotSection, {
        host: makeHost('online'),
        thread: makeGroupThread({ autopilot: { ...baseAp, wavesToday: 6 } }),
      }),
    );
    expect(exhaustedEn).toContain('data-testid="group-autopilot-trigger-btn" disabled=""');

    // Running -> trigger disabled & reset disabled when tripped
    useI18nStore.setState({ locale: 'en' });
    const runningTrippedEn = renderToStaticMarkup(
      createElement(GroupAutopilotSection, {
        host: makeHost('online'),
        thread: makeGroupThread({
          runStatus: 'running',
          autopilot: { ...baseAp, consecutiveFailures: 2, lastStopReason: 'Failure breaker tripped' },
        }),
      }),
    );
    expect(runningTrippedEn).toContain('data-testid="group-autopilot-trigger-btn" disabled=""');
    expect(runningTrippedEn).toContain('data-testid="group-autopilot-reset-breaker-btn" disabled=""');
    expect(runningTrippedEn).toContain('Start Next Wave');
    expect(runningTrippedEn).toContain('Reset Breaker');
    expect(runningTrippedEn).not.toMatch(/[\u4e00-\u9fff]/);

    // Offline -> both disabled
    const offlineEn = renderToStaticMarkup(
      createElement(GroupAutopilotSection, {
        host: makeHost('offline'),
        thread: makeGroupThread({
          runStatus: 'stalled',
          autopilot: { ...baseAp, consecutiveFailures: 1 },
        }),
      }),
    );
    expect(offlineEn).toContain('data-testid="group-autopilot-trigger-btn" disabled=""');
    expect(offlineEn).toContain('data-testid="group-autopilot-reset-breaker-btn" disabled=""');
    expect(offlineEn).not.toMatch(/[\u4e00-\u9fff]/);

    // Disabled autopilot + stalled -> trigger hidden, reset visible & enabled
    const resetOnlyEn = renderToStaticMarkup(
      createElement(GroupAutopilotSection, {
        host: makeHost('online'),
        thread: makeGroupThread({
          runStatus: 'stalled',
          autopilot: { ...baseAp, enabled: false, lastStopReason: 'Breaker tripped' },
        }),
      }),
    );
    expect(resetOnlyEn).not.toContain('data-testid="group-autopilot-trigger-btn"');
    expect(resetOnlyEn).toContain('data-testid="group-autopilot-reset-breaker-btn"');
    expect(resetOnlyEn).not.toContain('data-testid="group-autopilot-reset-breaker-btn" disabled=""');
    expect(resetOnlyEn).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
