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

describe('Wave 7V-2 /vs & /zh/vs ComparePage routing & 5x5 verified matrix', () => {
  it('routes /zh/vs publicly through App and renders the locked 5x5 Chinese comparison table with zero banned jargon', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/zh/vs']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="compare-page"');
    expect(html).toContain('data-seo-locale="zh-CN"');
    expect(html).toContain('data-testid="compare-matrix"');
    expect(html).toContain('限流换模型');
    expect(html).toContain('双号独立库');
    expect(html).toContain('防膨胀清缓存');
    expect(html).toContain('手机与微信');
    expect(html).toContain('API / 代理');
    expect(html).toContain('PolyForm NC 1.0');
    expect(html).toContain('暂无原生 iOS App');
    expect(html).toContain('href="/zh/vs/cc-haha"');
    expect(html).not.toContain('0600');
    expect(html).not.toContain('1.4M');
    expect(html).not.toContain('Open-Source');
  });

  it('renders /vs in English with locked 5x5 matrix, visual cards, and Wave 7V-1 deep comparison links', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/vs']}>
        <ComparePage locale="en" />
      </MemoryRouter>,
    );

    expect(html).toContain('Rate-limit handoff');
    expect(html).toContain('Separate local DBs');
    expect(html).toContain('Auto cache cleanup');
    expect(html).toContain('Mobile &amp; WeChat');
    expect(html).toContain('API keys &amp; proxies');
    expect(html).toContain('data-testid="compare-visual-handoff"');
    expect(html).toContain('data-testid="compare-visual-mobile"');
    expect(html).toContain('href="/vs/amux"');
    expect(html).toContain('href="/vs/claude-code-remote-control"');
    expect(html).toContain('href="/vs/claude-swap"');
    expect(html).toContain('href="/vs/tailscale-tmux-ssh"');
  });
});

describe('HubShowcaseSection & LandingPage header/footer navigation integration', () => {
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

  it('exposes /vs, /use-cases, and /guides navigation links in both LandingPage header and footer', () => {
    const landingHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage locale="en" />
      </MemoryRouter>,
    );

    expect(landingHtml).toContain('data-testid="landing-page-v2"');
    expect(landingHtml).toContain('data-testid="real-workspace-hero-stage"');

    const headerMatch = landingHtml.match(/<header[\s\S]*?<\/header>/);
    const footerMatch = landingHtml.match(/<footer[\s\S]*?<\/footer>/);
    expect(headerMatch?.[0]).toContain('href="/vs"');
    expect(footerMatch?.[0]).toContain('href="/vs"');
    expect(headerMatch?.[0]).toContain('href="/use-cases"');
    expect(footerMatch?.[0]).toContain('href="/use-cases"');
    expect(headerMatch?.[0]).toContain('href="/guides"');
    expect(footerMatch?.[0]).toContain('href="/guides"');
    expect(headerMatch?.[0]).toContain('href="/faq"');
    expect(footerMatch?.[0]).toContain('href="/faq"');
    expect(headerMatch?.[0]).toContain('data-testid="public-locale-switch"');
    expect(headerMatch?.[0]).toContain('data-testid="public-mobile-subnav"');
  });
});
