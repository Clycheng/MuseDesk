import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { HUB_SQUAD_RECIPES } from '@/features/hub/hubCatalog';
import {
  clampUseCaseStep,
  DEFAULT_USE_CASE_ID,
  getUseCaseById,
  stepUseCase,
  USE_CASE_SCENARIOS,
} from '@/features/useCases/useCasesData';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { UseCasesPage } from '@/pages/UseCasesPage';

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
          for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, v);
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

describe('US-03O3 useCasesData pure helpers & bilingual completeness (AC-3)', () => {
  it('defines 4 differentiated bilingual scenarios with before/after comparison and ordered steps', () => {
    expect(USE_CASE_SCENARIOS.map((s) => s.id)).toEqual([
      'starter-squad',
      'multi-engine-memory',
      'mobile-ops-schedule',
      'team-n-spaces',
    ]);

    for (const sc of USE_CASE_SCENARIOS) {
      expect(sc.tabLabel.zh.trim().length).toBeGreaterThan(0);
      expect(sc.tabLabel.en.trim().length).toBeGreaterThan(0);
      expect(sc.painBefore.length).toBeGreaterThanOrEqual(3);
      expect(sc.musedeskAfter.length).toBeGreaterThanOrEqual(3);
      expect(sc.steps.length).toBeGreaterThanOrEqual(4);
      for (const st of sc.steps) {
        expect(st.title.zh.trim().length).toBeGreaterThan(0);
        expect(st.title.en.trim().length).toBeGreaterThan(0);
        expect(st.content.zh.trim().length).toBeGreaterThan(0);
        expect(st.content.en.trim().length).toBeGreaterThan(0);
      }
    }

    expect(getUseCaseById('mobile-ops-schedule').id).toBe('mobile-ops-schedule');
    expect(getUseCaseById('unknown-scenario').id).toBe(DEFAULT_USE_CASE_ID);
  });

  it('clamps and advances replay steps cleanly with stop-at-end and optional wrap', () => {
    expect(clampUseCaseStep(-2, 4)).toBe(0);
    expect(clampUseCaseStep(1.8, 4)).toBe(1);
    expect(clampUseCaseStep(99, 4)).toBe(3);
    expect(clampUseCaseStep(Number.NaN, 4)).toBe(0);

    expect(stepUseCase(0, 4, 1)).toEqual({ step: 1, reachedEnd: false });
    expect(stepUseCase(2, 4, 1)).toEqual({ step: 3, reachedEnd: true });
    expect(stepUseCase(3, 4, 1)).toEqual({ step: 3, reachedEnd: true });
    expect(stepUseCase(3, 4, 1, { wrap: true })).toEqual({ step: 0, reachedEnd: false });
    expect(stepUseCase(2, 4, -1)).toEqual({ step: 1, reachedEnd: false });
  });
});

describe('US-03O3 UseCasesPage routing, honest replay badge & 4 scenarios SSR (AC-3)', () => {
  it('routes /use-cases publicly via App in zh-CN with honest demo replay notice, before/after & CTAs', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/use-cases']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="use-cases-page"');
    expect(html).toContain('data-testid="use-cases-replay-badge"');
    expect(html).toContain('演示回放');
    expect(html).toContain('data-testid="use-case-tab-starter-squad"');
    expect(html).toContain('data-testid="use-case-tab-multi-engine-memory"');
    expect(html).toContain('data-testid="use-case-tab-mobile-ops-schedule"');
    expect(html).toContain('data-testid="use-case-tab-team-n-spaces"');
    expect(html).toContain('data-testid="use-case-before-after"');
    expect(html).toContain('传统做法痛点');
    expect(html).toContain('MuseDesk 实盘解法');
    expect(html).toContain('data-testid="use-case-replay-stage"');
    expect(html).toContain('data-testid="use-case-play-toggle"');
    expect(html).toContain('data-testid="use-case-next-step"');
    expect(html).toContain('data-testid="use-case-reset"');
    expect(html).toContain(`全部 ${HUB_SQUAD_RECIPES.length} 套配方`);
    expect(html).toContain('href="/demo"');
    expect(html).toContain('href="/vs"');
    expect(html).toContain('href="/#hub-recipes"');
    expect(html).toContain('href="/#deploy"');
  });

  it('renders all 4 differentiated scenarios cleanly in both zh-CN and English', () => {
    useI18nStore.setState({ locale: 'en' });
    const enHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/use-cases']}>
        <UseCasesPage initialScenarioId="multi-engine-memory" initialStep={3} />
      </MemoryRouter>,
    );
    expect(enHtml).toContain('Demo Replay');
    expect(enHtml).toContain('Traditional Pain Points');
    expect(enHtml).toContain('How MuseDesk Solves It');
    expect(enHtml).toContain('SQLite');
    expect(enHtml).toContain('4 / 4');

    useI18nStore.setState({ locale: 'zh-CN' });
    const mobileHtml = renderToStaticMarkup(
      <MemoryRouter>
        <UseCasesPage initialScenarioId="mobile-ops-schedule" initialStep={3} />
      </MemoryRouter>,
    );
    expect(mobileHtml).toContain('1.4M');
    expect(mobileHtml).toContain('data-testid="use-case-step-mo-4"');

    const collabHtml = renderToStaticMarkup(
      <MemoryRouter>
        <UseCasesPage initialScenarioId="team-n-spaces" initialStep={2} />
      </MemoryRouter>,
    );
    expect(collabHtml).toContain('isSharedMember');
    expect(collabHtml).toContain('data-testid="use-case-step-tn-3"');
  });
});
