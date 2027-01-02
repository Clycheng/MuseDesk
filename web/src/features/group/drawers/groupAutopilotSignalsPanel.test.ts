import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import { resolveThreadAutopilot } from './groupAutopilotHelpers';
import {
  MAX_AUTOPILOT_PRE_WAVE_SIGNALS,
  MAX_AUTOPILOT_SIGNAL_RUNES,
  parseAutopilotLastSignals,
} from './groupAutopilotHistoryHelpers';
import { GroupAutopilotSignalsPanel, isCriticalAutopilotSignal } from './GroupAutopilotSignalsPanel';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 15D: parseAutopilotLastSignals & GroupAutopilotSignalsPanel (pure Node)', () => {
  it('parses, trims, deduplicates, clips to 160 runes, caps at 5, and degrades legacy payloads', () => {
    expect(parseAutopilotLastSignals(undefined)).toBeUndefined();
    expect(parseAutopilotLastSignals(null)).toBeUndefined();
    expect(parseAutopilotLastSignals([])).toBeUndefined();
    expect(parseAutopilotLastSignals('invalid')).toBeUndefined();
    expect(parseAutopilotLastSignals(['   ', '', 123, null])).toBeUndefined();

    const longSignal = `[critical] ${'汉'.repeat(200)}`;
    const parsed = parseAutopilotLastSignals([
      `  ${longSignal}  `,
      longSignal,
      '  [high] Failing login test  ',
      '[high] Failing login test',
      'signal-3',
      'signal-4',
      'signal-5',
      'signal-6-dropped',
    ]);
    expect(parsed?.length).toBe(MAX_AUTOPILOT_PRE_WAVE_SIGNALS);
    expect(Array.from(parsed?.[0] ?? '').length).toBe(MAX_AUTOPILOT_SIGNAL_RUNES);
    expect(parsed?.[1]).toBe('[high] Failing login test');
    expect(parsed).not.toContain('signal-6-dropped');
  });

  it('detects [critical] prefix case-insensitively', () => {
    expect(isCriticalAutopilotSignal('[critical] DB lock timeout')).toBe(true);
    expect(isCriticalAutopilotSignal('  [CRITICAL] Crash loop')).toBe(true);
    expect(isCriticalAutopilotSignal('[warning] Slow build')).toBe(false);
    expect(isCriticalAutopilotSignal('Normal signal')).toBe(false);
  });

  it('renders signals list (with [critical] highlight), empty state, idle/legacy state, and offline guard in ZH & EN (0 CJK)', () => {
    const baseAp = resolveThreadAutopilot(undefined);

    // 1. Signals present (ZH + EN)
    useI18nStore.setState({ locale: 'zh-CN' });
    const withSignalsZh = renderToStaticMarkup(
      createElement(GroupAutopilotSignalsPanel, {
        autopilot: {
          ...baseAp,
          lastSignalCount: 2,
          lastSignals: ['[critical] Payment test failed', 'Docs link 404'],
        },
        hostOffline: false,
        defaultExpanded: true,
        onPreviewSignals: () => true,
      }),
    );
    expect(withSignalsZh).toContain('data-testid="group-autopilot-signal-count"');
    expect(withSignalsZh).toContain('启动前巡检信号：2 条');
    expect(withSignalsZh).toContain('刷新信号');
    expect(withSignalsZh).toContain('data-testid="group-autopilot-signals-list"');
    expect(withSignalsZh).toContain('data-testid="group-autopilot-signal-item-0"');
    expect(withSignalsZh).toContain('bg-red-500/10');
    expect(withSignalsZh).toContain('bg-amber-500/8');

    useI18nStore.setState({ locale: 'en' });
    const withSignalsEn = renderToStaticMarkup(
      createElement(GroupAutopilotSignalsPanel, {
        autopilot: {
          ...baseAp,
          lastSignalCount: 2,
          lastSignals: ['[critical] Payment test failed', 'Docs link 404'],
        },
        hostOffline: true,
        defaultExpanded: true,
        onPreviewSignals: () => true,
      }),
    );
    expect(withSignalsEn).toContain('Pre-wave patrol signals: 2');
    expect(withSignalsEn).toContain('Refresh Signals');
    expect(withSignalsEn).toContain('data-testid="group-autopilot-signals-refresh" disabled=""');
    expect(withSignalsEn).not.toMatch(/[\u4e00-\u9fff]/);

    // 2. Scanned 0 signals empty state (ZH + EN 0 CJK)
    useI18nStore.setState({ locale: 'zh-CN' });
    const emptyZh = renderToStaticMarkup(
      createElement(GroupAutopilotSignalsPanel, {
        autopilot: { ...baseAp, lastSignalCount: 0, lastSignals: undefined },
        hostOffline: false,
        defaultExpanded: true,
        onPreviewSignals: () => true,
      }),
    );
    expect(emptyZh).toContain('data-testid="group-autopilot-signals-empty"');
    expect(emptyZh).toContain('当前工作区未检出待修异常');

    useI18nStore.setState({ locale: 'en' });
    const emptyEn = renderToStaticMarkup(
      createElement(GroupAutopilotSignalsPanel, {
        autopilot: { ...baseAp, lastSignalCount: 0, lastSignals: undefined },
        hostOffline: false,
        defaultExpanded: true,
        onPreviewSignals: () => true,
      }),
    );
    expect(emptyEn).toContain('data-testid="group-autopilot-signals-empty"');
    expect(emptyEn).toContain('No open issues found in this workspace');
    expect(emptyEn).not.toMatch(/[\u4e00-\u9fff]/);

    // 3. Idle / legacy node state (ZH + EN 0 CJK)
    const idleEn = renderToStaticMarkup(
      createElement(GroupAutopilotSignalsPanel, {
        autopilot: { ...baseAp, lastSignalCount: undefined, lastSignals: undefined },
        hostOffline: false,
        defaultExpanded: true,
        onPreviewSignals: () => true,
      }),
    );
    expect(idleEn).toContain('Pre-wave patrol signals: idle');
    expect(idleEn).toContain('data-testid="group-autopilot-signals-idle"');
    expect(idleEn).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
