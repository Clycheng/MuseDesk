import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { LandingPage } from '@/pages/LandingPage';
import { InteractiveScenarioReplay } from './InteractiveScenarioReplay';
import {
  DEFAULT_REPLAY_SCENARIO_ID,
  REPLAY_SCENARIOS,
  clampReplayStep,
  getScenarioById,
  nextReplayStep,
} from './scenarioReplayData';

// In React 19 SSR (renderToStaticMarkup), Zustand reads getInitialState() instead of live setState().
// Bridge useT() to live store state in this test file so both zh-CN and en SSR renders are verified.
vi.mock('@/lib/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n')>();
  return {
    ...actual,
    useT: () => {
      const { locale, setLocale } = actual.useI18nStore.getState();
      const dict = actual.MESSAGES[locale] || actual.MESSAGES.en;
      const t = (key: string, vars?: Record<string, string>) => {
        let out = dict[key] ?? actual.MESSAGES.en[key] ?? key;
        if (vars) {
          for (const [k, v] of Object.entries(vars)) {
            out = out.replace(`{${k}}`, v);
          }
        }
        return out;
      };
      const pick = (zh: string, en: string, ja?: string, ko?: string) => {
        if (locale === 'zh-CN') return zh;
        if (locale === 'ja') return ja ?? en;
        if (locale === 'ko') return ko ?? en;
        return en;
      };
      return { t, pick, locale, setLocale };
    },
  };
});

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('US-03O1 scenarioReplayData', () => {
  it('defines 3 complete bilingual scenarios with at least 4 ordered steps each', () => {
    expect(REPLAY_SCENARIOS.map((item) => item.id)).toEqual([
      'one-sentence-team',
      'multi-agent-approval',
      'mobile-voice-wechat',
    ]);

    const seenStepIds = new Set<string>();
    for (const scenario of REPLAY_SCENARIOS) {
      expect(scenario.tabLabel.zh.trim().length).toBeGreaterThan(0);
      expect(scenario.tabLabel.en.trim().length).toBeGreaterThan(0);
      expect(scenario.summary.zh.trim().length).toBeGreaterThan(0);
      expect(scenario.summary.en.trim().length).toBeGreaterThan(0);
      expect(scenario.workspaceScope.zh.trim().length).toBeGreaterThan(0);
      expect(scenario.workspaceScope.en.trim().length).toBeGreaterThan(0);
      expect(scenario.isolationBadge.zh.trim().length).toBeGreaterThan(0);
      expect(scenario.isolationBadge.en.trim().length).toBeGreaterThan(0);
      expect(scenario.steps.length).toBeGreaterThanOrEqual(4);

      for (const step of scenario.steps) {
        expect(seenStepIds.has(step.id)).toBe(false);
        seenStepIds.add(step.id);

        for (const field of [
          step.actorName,
          step.badge,
          step.title,
          step.content,
          step.metricTag,
          step.workspaceTag,
        ]) {
          expect(field.zh.trim().length).toBeGreaterThan(0);
          expect(field.en.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('resolves scenarios by id and falls back safely for unknown ids', () => {
    expect(getScenarioById('multi-agent-approval').id).toBe('multi-agent-approval');
    expect(getScenarioById('mobile-voice-wechat').id).toBe('mobile-voice-wechat');
    expect(getScenarioById('unknown-id').id).toBe(DEFAULT_REPLAY_SCENARIO_ID);
  });

  it('clamps step indices across invalid, negative, fractional, and out-of-range inputs', () => {
    expect(clampReplayStep(-5, 5)).toBe(0);
    expect(clampReplayStep(0, 5)).toBe(0);
    expect(clampReplayStep(2.9, 5)).toBe(2);
    expect(clampReplayStep(99, 5)).toBe(4);
    expect(clampReplayStep(Number.NaN, 5)).toBe(0);
    expect(clampReplayStep(Number.POSITIVE_INFINITY, 5)).toBe(0);
    expect(clampReplayStep(2, 0)).toBe(0);
    expect(clampReplayStep(2, -3)).toBe(0);
  });

  it('advances replay steps cleanly with stop-at-end default and optional wrap mode', () => {
    expect(nextReplayStep(0, 5)).toEqual({ step: 1, reachedEnd: false });
    expect(nextReplayStep(3, 5)).toEqual({ step: 4, reachedEnd: true });
    expect(nextReplayStep(4, 5)).toEqual({ step: 4, reachedEnd: true });
    expect(nextReplayStep(4, 5, { wrap: true })).toEqual({ step: 0, reachedEnd: false });
    expect(nextReplayStep(0, 1)).toEqual({ step: 0, reachedEnd: true });
    expect(nextReplayStep(-2, 4)).toEqual({ step: 1, reachedEnd: false });
  });
});

describe('US-03O1 InteractiveScenarioReplay SSR', () => {
  it('renders tabs, timeline, playback controls, local-first messaging, and CTAs in zh-CN', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <InteractiveScenarioReplay />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="landing-scenario-replay"');
    expect(html).toContain('data-testid="replay-tab-one-sentence-team"');
    expect(html).toContain('data-testid="replay-tab-multi-agent-approval"');
    expect(html).toContain('data-testid="replay-tab-mobile-voice-wechat"');
    expect(html).toContain('data-testid="replay-timeline"');
    expect(html).toContain('data-testid="replay-play-toggle"');
    expect(html).toContain('data-testid="replay-next-step"');
    expect(html).toContain('data-testid="replay-reset"');
    expect(html).toContain('data-testid="replay-dot-0"');
    expect(html).toContain('data-testid="replay-dot-4"');
    expect(html).toContain('data-active="true"');

    expect(html).toContain('0 Token 交互场景回放');
    expect(html).toContain('0 Token 意图匹配');
    expect(html).toContain('本地文件与账号凭证始终留在你自己的电脑');
    expect(html).toContain('href="/app"');
    expect(html).toContain('立即进入工作台');
    expect(html).toContain('href="/demo"');
    expect(html).toContain('体验完整演示');
  });

  it('renders localized English copy cleanly when locale is en', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <InteractiveScenarioReplay initialScenarioId="multi-agent-approval" initialStep={4} />
      </MemoryRouter>,
    );

    expect(html).toContain('0-Token Interactive Scenario Replay');
    expect(html).toContain('Group Multi-Agent + Redline Approval');
    expect(html).toContain('Security Redline');
    expect(html).toContain('Local files and credentials always stay on your computer');
    expect(html).toContain('Open Workbench');
    expect(html).toContain('Try Full Demo');
    expect(html).toContain('href="/app"');
    expect(html).toContain('5 / 5');
  });

  it('renders mobile voice & WeChat scenario with safe-mode downgrade and local-only guarantee', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <InteractiveScenarioReplay initialScenarioId="mobile-voice-wechat" initialStep={4} />
      </MemoryRouter>,
    );

    expect(html).toContain('安卓 App / 手机对讲 + 微信联动');
    expect(html).toContain('强制降级只读/询问');
    expect(html).toContain('首屏 &lt;100 KB');
    expect(html).toContain('文件代码零上传');
  });

  it('links cleanly from LandingPage v2 to /use-cases and /demo without regressing replay route', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const landingHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(landingHtml).toContain('data-testid="landing-page-v2"');
    expect(landingHtml).toContain('data-testid="real-workspace-hero-stage"');
    expect(landingHtml).toContain('href="/zh/use-cases"');
    expect(landingHtml).toContain('href="/demo"');
  });
});
