import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { HUB_SQUAD_RECIPES } from '@/features/hub/hubCatalog';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { ComparePage } from '@/pages/ComparePage';
import { LandingPage } from '@/pages/LandingPage';
import { HubShowcaseSection } from './HubShowcaseSection';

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

describe('US-03O2 /vs ComparePage & public routing (AC-2)', () => {
  it('routes /vs publicly through App and renders all 4 objective architecture dimensions in zh-CN', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/vs']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="compare-page"');
    expect(html).toContain('data-testid="compare-matrix"');
    expect(html).toContain('data-testid="compare-dim-privacy"');
    expect(html).toContain('data-testid="compare-dim-memory"');
    expect(html).toContain('data-testid="compare-dim-mobile"');
    expect(html).toContain('data-testid="compare-dim-collab"');
    expect(html).toContain('为什么选 MuseDesk');
    expect(html).toContain('隐私与可审计');
    expect(html).toContain('多引擎防失忆');
    expect(html).toContain('极简上手与移动端');
    expect(html).toContain('轻量协作与资产复用');
    expect(html).toContain('0600');
    expect(html).toContain('FTS5');
    expect(html).toContain('1.4M');
    expect(html).toContain(`${HUB_SQUAD_RECIPES.length} 套配方`);
    expect(html).toContain('href="/use-cases"');
    expect(html).toContain('href="/app"');
    expect(html).toContain('href="/demo"');
    expect(html).toContain('href="https://github.com/Clycheng/MuseDesk"');
    expect(html).toContain('href="/"');
  });

  it('renders ComparePage in English cleanly with all 4 dimensions and CTAs', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/vs']}>
        <ComparePage />
      </MemoryRouter>,
    );

    expect(html).toContain('Why choose MuseDesk?');
    expect(html).toContain('Privacy &amp; Auditability');
    expect(html).toContain('Multi-Engine &amp; Anti-Amnesia');
    expect(html).toContain('Effortless UX &amp; Mobile');
    expect(html).toContain('Lightweight Collab &amp; Reuse');
    expect(html).toContain(`${HUB_SQUAD_RECIPES.length} one-click squad recipes`);
    expect(html).toContain('Open Workbench');
    expect(html).toContain('Try Live Demo');
    expect(html).toContain('View GitHub Source');
  });
});

describe('US-03O2 + US-03O3 HubShowcaseSection & LandingPage integration (AC-2, AC-4)', () => {
  it('renders all 7 HUB_SQUAD_RECIPES dynamically from hubCatalog in both zh-CN and en', () => {
    expect(HUB_SQUAD_RECIPES).toHaveLength(7);

    useI18nStore.setState({ locale: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(
      <MemoryRouter>
        <HubShowcaseSection />
      </MemoryRouter>,
    );
    expect(zhHtml).toContain('data-testid="landing-hub-showcase"');
    expect(zhHtml).toContain('共 7 套实盘编排');
    expect(zhHtml).toContain('href="/app"');
    expect(zhHtml).toContain('href="/vs"');
    for (const recipe of HUB_SQUAD_RECIPES) {
      expect(zhHtml).toContain(`data-testid="hub-showcase-card-${recipe.recipeId}"`);
      expect(zhHtml).toContain(recipe.nameZh);
      for (const step of recipe.steps) {
        expect(zhHtml).toContain(step.titleZh);
      }
      for (const slug of recipe.skillIds) {
        expect(zhHtml).toContain(slug);
      }
    }

    const escapeHtml = (s: string) => s.replaceAll('&', '&amp;');
    useI18nStore.setState({ locale: 'en' });
    const enHtml = renderToStaticMarkup(
      <MemoryRouter>
        <HubShowcaseSection />
      </MemoryRouter>,
    );
    expect(enHtml).toContain('7 Ready-to-Hire Recipes');
    for (const recipe of HUB_SQUAD_RECIPES) {
      expect(enHtml).toContain(escapeHtml(recipe.nameEn));
    }
  });

  it('mounts HubShowcaseSection inside LandingPage and exposes /vs and /use-cases links in both header and footer', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const landingHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(landingHtml).toContain('data-testid="landing-hub-showcase"');
    expect(landingHtml).toContain('data-testid="hub-showcase-card-hub-ideas-inbox"');
    expect(landingHtml).toContain('data-testid="hub-showcase-card-hub-startup-validation"');
    expect(landingHtml).toContain('老板想法收件箱');
    expect(landingHtml).toContain('创业选题与痛点验证群');

    const headerMatch = landingHtml.match(/<header[\s\S]*?<\/header>/);
    const footerMatch = landingHtml.match(/<footer[\s\S]*?<\/footer>/);
    expect(headerMatch?.[0]).toContain('href="/vs"');
    expect(footerMatch?.[0]).toContain('href="/vs"');
    expect(headerMatch?.[0]).toContain('href="/use-cases"');
    expect(footerMatch?.[0]).toContain('href="/use-cases"');
  });
});
