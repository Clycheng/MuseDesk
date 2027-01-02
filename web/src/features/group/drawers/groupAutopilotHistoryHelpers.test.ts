import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { GroupAutopilotConstitutionPanel } from './GroupAutopilotConstitutionPanel';
import { resolveThreadAutopilot } from './groupAutopilotHelpers';
import {
  formatAutopilotWaveOutcome,
  formatAutopilotWaveTime,
  MAX_AUTOPILOT_RECENT_WAVES,
  parseAutopilotRecentWaves,
} from './groupAutopilotHistoryHelpers';
import { GroupAutopilotHistoryPanel } from './GroupAutopilotHistoryPanel';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 14C: groupAutopilotHistoryHelpers & panels (pure Node)', () => {
  it('parses recentWaves safely, clips to 10 items and 120-char reasons, and degrades legacy payloads', () => {
    expect(parseAutopilotRecentWaves(undefined)).toBeUndefined();
    expect(parseAutopilotRecentWaves(null)).toBeUndefined();
    expect(parseAutopilotRecentWaves([])).toBeUndefined();
    expect(parseAutopilotRecentWaves('bad')).toBeUndefined();

    const longReason = 'x'.repeat(150);
    const raw = [
      { waveIndex: 0, outcome: 'completed', turns: 8, signalCount: 2, finishedAtMs: 1735800000000, reason: `  ${longReason}  ` },
      { waveIndex: 2, outcome: 'invalid_enum', turns: 1, signalCount: 0, finishedAtMs: 1735800001000 },
      null,
      ...Array.from({ length: 12 }, (_, i) => ({
        waveIndex: i + 3,
        outcome: i % 2 === 0 ? 'budget_exhausted' : 'resource_guard',
        turns: i + 1,
        signalCount: i,
        finishedAtMs: 1735800002000 + i * 1000,
      })),
    ];

    const parsed = parseAutopilotRecentWaves(raw);
    expect(parsed?.length).toBe(MAX_AUTOPILOT_RECENT_WAVES);
    expect(parsed?.[0]).toEqual({
      waveIndex: 1,
      outcome: 'completed',
      turns: 8,
      signalCount: 2,
      finishedAtMs: 1735800000000,
      reason: 'x'.repeat(120),
    });
    expect(parsed?.[1]?.waveIndex).toBe(3);
  });

  it('formats all 4 wave outcomes (EN 0 CJK) and timestamps safely', () => {
    for (const outcome of ['completed', 'budget_exhausted', 'stalled', 'resource_guard'] as const) {
      const zh = formatAutopilotWaveOutcome(outcome, true);
      const en = formatAutopilotWaveOutcome(outcome, false);
      expect(zh.label.length).toBeGreaterThan(0);
      expect(en.label.length).toBeGreaterThan(0);
      expect(en.label).not.toMatch(/[\u4e00-\u9fff]/);
    }
    expect(formatAutopilotWaveTime(0)).toBe('');
    expect(formatAutopilotWaveTime(Number.NaN)).toBe('');
    expect(formatAutopilotWaveTime(Date.UTC(2027, 0, 2, 12, 30))).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('renders GroupAutopilotHistoryPanel and constitution init button cleanly in ZH and EN (0 CJK)', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const emptyZh = renderToStaticMarkup(createElement(GroupAutopilotHistoryPanel, { recentWaves: undefined }));
    expect(emptyZh).toContain('data-testid="group-autopilot-history-empty"');
    expect(emptyZh).toContain('暂无演进历史');

    const records = [
      { waveIndex: 4, outcome: 'completed' as const, turns: 12, signalCount: 1, finishedAtMs: Date.UTC(2027, 0, 2, 9, 5), reason: 'Wave 4 done' },
      { waveIndex: 3, outcome: 'stalled' as const, turns: 6, signalCount: 2, finishedAtMs: Date.UTC(2027, 0, 2, 8, 0), reason: 'Stalled guard' },
    ];
    const listZh = renderToStaticMarkup(createElement(GroupAutopilotHistoryPanel, { recentWaves: records }));
    expect(listZh).toContain('data-testid="group-autopilot-history-item-4-0"');
    expect(listZh).toContain('已完成');
    expect(listZh).toContain('12 轮 · 1 信号');

    useI18nStore.setState({ locale: 'en' });
    const listEn = renderToStaticMarkup(createElement(GroupAutopilotHistoryPanel, { recentWaves: records }));
    expect(listEn).toContain('Recent Wave History');
    expect(listEn).toContain('Completed');
    expect(listEn).toContain('12t · 1 sig');
    expect(listEn).not.toMatch(/[\u4e00-\u9fff]/);

    // Constitution init button shown only when found === false
    const missingAp = { ...resolveThreadAutopilot(undefined), constitutionFound: false };
    const initEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: missingAp,
        initialized: true,
        hostOffline: false,
        onSaveConstitutionPath: () => {},
        onInitConstitution: () => true,
      }),
    );
    expect(initEn).toContain('data-testid="group-autopilot-constitution-init"');
    expect(initEn).toContain('Create Default Template');
    expect(initEn).not.toMatch(/[\u4e00-\u9fff]/);

    const mountedEn = renderToStaticMarkup(
      createElement(GroupAutopilotConstitutionPanel, {
        autopilot: { ...missingAp, constitutionFound: true },
        initialized: true,
        hostOffline: false,
        onSaveConstitutionPath: () => {},
        onInitConstitution: () => true,
      }),
    );
    expect(mountedEn).not.toContain('data-testid="group-autopilot-constitution-init"');
  });

  it('Wave 16A: renders export buttons, filter pills, empty issues filter state, and expandable long reasons (ZH & EN 0 CJK)', () => {
    const longReason = 'Wave stalled because integration tests timed out while waiting for workspace lock release across two retries.';
    const ap = {
      ...resolveThreadAutopilot(undefined),
      enabled: true,
      constitutionFound: true,
      recentWaves: [
        { waveIndex: 5, outcome: 'completed' as const, turns: 10, signalCount: 0, finishedAtMs: Date.UTC(2027, 0, 2, 11, 0), reason: 'Short ok' },
        { waveIndex: 4, outcome: 'stalled' as const, turns: 6, signalCount: 2, finishedAtMs: Date.UTC(2027, 0, 2, 10, 0), reason: longReason },
      ],
    };

    useI18nStore.setState({ locale: 'zh-CN' });
    const zh = renderToStaticMarkup(
      createElement(GroupAutopilotHistoryPanel, { recentWaves: ap.recentWaves, groupName: '研发群', autopilot: ap }),
    );
    expect(zh).toContain('data-testid="group-autopilot-report-copy"');
    expect(zh).toContain('复制演进日报');
    expect(zh).toContain('data-testid="group-autopilot-report-download"');
    expect(zh).toContain('下载 .md');
    expect(zh).toContain('全部 (2)');
    expect(zh).toContain('仅异常 (1)');
    expect(zh).not.toContain('data-testid="group-autopilot-history-reason-toggle-5-0"');
    expect(zh).toContain('data-testid="group-autopilot-history-reason-toggle-4-1"');

    useI18nStore.setState({ locale: 'en' });
    const en = renderToStaticMarkup(
      createElement(GroupAutopilotHistoryPanel, { recentWaves: ap.recentWaves, groupName: 'Core', autopilot: ap }),
    );
    expect(en).toContain('Copy Wave Report');
    expect(en).toContain('Download .md');
    expect(en).toContain('All (2)');
    expect(en).toContain('Issues Only (1)');
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);

    // Empty issues-only filter state shows Show All action button (EN 0 CJK)
    const onlyCompleted = [ap.recentWaves[0]];
    const filterEmptyEn = renderToStaticMarkup(
      createElement(GroupAutopilotHistoryPanel, {
        recentWaves: onlyCompleted,
        groupName: 'Core',
        autopilot: { ...ap, recentWaves: onlyCompleted },
        initialFilter: 'issues',
      }),
    );
    expect(filterEmptyEn).toContain('data-testid="group-autopilot-history-filter-empty"');
    expect(filterEmptyEn).toContain('data-testid="group-autopilot-history-show-all"');
    expect(filterEmptyEn).toContain('Show All');
    expect(filterEmptyEn).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
