import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { LandingPage } from '@/pages/LandingPage';
import { resolveNextCapabilityTab, TeamCapabilitiesStage } from '@/features/landing/TeamCapabilitiesStage';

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

const P0_BANNED_JARGON_RE =
  /沉淀|留存|赋能|方法论|核验|归档|入库|拉起|交棒|采纳|交付物|全链路|闭环|抓手|拆解|0600|worktree|老板派活|毒舌主编|不吹牛|割韭菜|神器|没有套路|绝不标假价|不说天书|不讲虚概念|绝不坑你|一站式|全面升级/;

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 6J US-03O4 + US-03O5 Stage-First Real-UI Landing & Logo v4 (AC-1, AC-2)', () => {
  it('AC-1: renders all 5 Owner-locked verbatim headlines, real MuseDesk UI markers, APK + GitHub Release links, and zero P0 banned jargon', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage />
      </MemoryRouter>,
    );

    // 5 Owner-locked headlines verbatim
    expect(html).toContain('随时随地，管好你的 AI 团队');
    expect(html).toContain('不用打字，跟秘书说一声就行');
    expect(html).toContain('带一群 AI员工，像拉微信群一样顺手');
    expect(html).toContain('代码和聊天，一个字都不上云');
    expect(html).toContain('连上已有 AI 账号，立即开始');

    // Strictly 5 screens + real MuseDesk UI components (AgentAvatar circle, GroupAvatar squircle, EnginePill, MarkdownBody table)
    expect(html).toContain('data-testid="landing-screen-1"');
    expect(html).toContain('data-testid="landing-screen-2"');
    expect(html).toContain('data-testid="landing-screen-3"');
    expect(html).toContain('data-testid="landing-screen-4"');
    expect(html).toContain('data-testid="landing-screen-5"');
    expect(html).toContain('data-testid="real-workspace-hero-stage"');
    expect(html).toContain('data-avatar-shape="circle"');
    expect(html).toContain('data-avatar-shape="squircle"');
    expect(html).toContain('data-testid="hero-approve-btn"');
    expect(html).toContain('data-testid="mobile-secretary-stage"');
    expect(html).toContain('data-testid="mobile-android-4tabs"');
    expect(html).toContain('data-testid="team-capabilities-stage"');
    expect(html).toContain('data-testid="cap-tab-group"');
    expect(html).toContain('data-testid="cap-tab-swap"');
    expect(html).toContain('data-testid="cap-tab-cron"');
    expect(html).toContain('data-testid="privacy-fact-table"');

    // Prominent Android APK direct link + GitHub Release mirror
    expect(html).toContain('/downloads/MuseDesk-android.apk');
    expect(html).toContain('https://github.com/Clycheng/MuseDesk/releases/latest');

    // Zero scroll-jacking rail or giant ambient orbs
    expect(html).not.toContain('animate-orb-a');
    expect(html).not.toContain('ScrollRulerRail');

    // P0 copy-gate regex on rendered visible text: ZERO banned corporate/AI jargon
    const visibleText = stripHtmlTags(html);
    const match = visibleText.match(P0_BANNED_JARGON_RE);
    expect(match).toBeNull();
  });

  it('AC-1: renders English LandingPage cleanly with all 5 screens and links', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(html).toContain('Manage your AI team anywhere');
    expect(html).toContain('Just speak to your secretary');
    expect(html).toContain('Lead AI agents like a group chat');
    expect(html).toContain('Code and chats never leave your machine');
    expect(html).toContain('Connect your AI accounts and start');
    expect(html).toContain('/downloads/MuseDesk-android.apk');
    expect(html).toContain('href="/demo"');
    expect(html).toContain('href="/use-cases"');
    expect(html).toContain('href="/vs"');
    expect(html).toContain('href="/app"');
  });

  it('AC-2: ships Scheme 4 dual-ribbon brand SVG logo and adaptive favicon in web/public', () => {
    const publicDir = path.resolve(__dirname, '../../../public');
    const logoSvg = fs.readFileSync(path.join(publicDir, 'logo.svg'), 'utf8');
    const faviconSvg = fs.readFileSync(path.join(publicDir, 'favicon.svg'), 'utf8');

    expect(logoSvg).toContain('viewBox="0 0 64 64"');
    expect(logoSvg).toContain('#0055E5');
    expect(logoSvg).toContain('md-v4-mask-brand');
    expect(faviconSvg).toContain('viewBox="0 0 32 32"');
    expect(faviconSvg).toContain('prefers-color-scheme: dark');
    expect(faviconSvg).toContain('md-v4-mask-fav');
  });

  it('Wave 6K P2-2: exposes ARIA tablist/tabpanel associations and supports Arrow/Home/End keyboard navigation', () => {
    expect(resolveNextCapabilityTab('group', 'ArrowRight')).toBe('swap');
    expect(resolveNextCapabilityTab('swap', 'ArrowRight')).toBe('cron');
    expect(resolveNextCapabilityTab('cron', 'ArrowRight')).toBe('group');
    expect(resolveNextCapabilityTab('group', 'ArrowLeft')).toBe('cron');
    expect(resolveNextCapabilityTab('cron', 'Home')).toBe('group');
    expect(resolveNextCapabilityTab('group', 'End')).toBe('cron');
    expect(resolveNextCapabilityTab('group', 'Enter')).toBeNull();

    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <TeamCapabilitiesStage />
      </MemoryRouter>,
    );
    expect(html).toContain('id="cap-tab-group"');
    expect(html).toContain('aria-controls="cap-panel-group"');
    expect(html).toContain('id="cap-tab-swap"');
    expect(html).toContain('aria-controls="cap-panel-swap"');
    expect(html).toContain('id="cap-tab-cron"');
    expect(html).toContain('aria-controls="cap-panel-cron"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-labelledby="cap-tab-group"');

    const cronHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TeamCapabilitiesStage initialTab="cron" />
      </MemoryRouter>,
    );
    expect(cronHtml).toContain('id="cap-panel-cron"');
    expect(cronHtml).toContain('aria-labelledby="cap-tab-cron"');
    expect(cronHtml).toContain('role="switch"');
    expect(cronHtml).toContain('aria-label="切换定时任务：整理行业动态与竞品变动"');
  });
});
