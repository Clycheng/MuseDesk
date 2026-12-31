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
  /沉淀|留存|赋能|方法论|核验|归档|入库|拉起|交棒|采纳|交付物|全链路|闭环|抓手|拆解|0600|1\.4M|Open-Source|worktree|老板派活|毒舌主编|不吹牛|割韭菜|神器|没有套路|绝不标假价|不说天书|不讲虚概念|绝不坑你|一站式|全面升级|私活|串号/;

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 7V-2 Stage-First Real-UI Landing G1 Alignment & Logo v4', () => {
  it('AC-1: renders Chinese /zh LandingPage with G1 locked Hero, 5 screens, Android APK link, and zero banned jargon', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/zh']}>
        <LandingPage locale="zh-CN" />
      </MemoryRouter>,
    );

    expect(html).toContain('把复杂工作，交给本地 AI 团队自动跑');
    expect(html).toContain('多模型混编不失忆，电脑自动跑流程，手机和微信随时拍板。');
    expect(html).toContain('查看 9 大特性与使用场景');
    expect(html).toContain('不用打字，跟秘书说一声就行');
    expect(html).toContain('带一群 AI员工，像拉微信群一样顺手');
    expect(html).toContain('代码和聊天，一个字都不上云');
    expect(html).toContain('连上已有 AI 账号，立即开始');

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
    expect(html).toContain('data-testid="privacy-fact-table"');

    // Chinese landing keeps Android APK download & honest iOS disclosure
    expect(html).toContain('/downloads/MuseDesk-android.apk');
    expect(html).toContain('https://github.com/Clycheng/MuseDesk/releases/latest');
    expect(html).toContain('href="/zh/guides"');
    expect(html).toContain('href="/zh/faq"');
    expect(html).toContain('href="/zh/use-cases"');
    expect(html).toContain('href="/zh/vs"');

    expect(html).not.toContain('animate-orb-a');
    expect(html).not.toContain('ScrollRulerRail');

    const visibleText = stripHtmlTags(html);
    expect(visibleText.match(P0_BANNED_JARGON_RE)).toBeNull();
  });

  it('AC-1: renders English / LandingPage with G1 Hero, PolyForm NC 1.0, Guides link, and ZERO Android APK push', () => {
    useI18nStore.setState({ locale: 'en' });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage locale="en" />
      </MemoryRouter>,
    );

    expect(html).toContain('Run your local AI team on autopilot.');
    expect(html).toContain('Mix Claude Code, Codex, and API models in one local workspace, and approve key steps from your phone.');
    expect(html).toContain('Explore all 9 capabilities &amp; workflows');
    expect(html).toContain('PolyForm NC 1.0');
    expect(html).toContain('Android APK · iPhone Safari Web/PWA · WeChat. No native iOS app yet.');
    expect(html).toContain('Just speak to your secretary');
    expect(html).toContain('Lead AI agents like a group chat');
    expect(html).toContain('Code and chats never leave your machine');
    expect(html).toContain('Connect your AI accounts and start');

    // English landing strictly removes Android APK download links from topbar, Hero, and start card
    expect(html).not.toContain('/downloads/MuseDesk-android.apk');
    expect(html).toContain('href="/demo"');
    expect(html).toContain('href="/use-cases"');
    expect(html).toContain('href="/vs"');
    expect(html).toContain('href="/guides"');
    expect(html).toContain('href="/faq"');
    expect(html).toContain('href="/zh"');
    expect(html).toContain('href="/app"');

    const visibleText = stripHtmlTags(html);
    expect(visibleText.match(P0_BANNED_JARGON_RE)).toBeNull();
  });

  it('AC-2: ships brand-blue favicon v2, sw.js v3 cache bust, and Scheme 4 brand SVG logo in web/public', () => {
    const publicDir = path.resolve(__dirname, '../../../public');
    const webDir = path.resolve(__dirname, '../../..');
    const logoSvg = fs.readFileSync(path.join(publicDir, 'logo.svg'), 'utf8');
    const faviconSvg = fs.readFileSync(path.join(publicDir, 'favicon.svg'), 'utf8');
    const swJs = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');

    expect(logoSvg).toContain('viewBox="0 0 64 64"');
    expect(logoSvg).toContain('#0055E5');
    expect(logoSvg).toContain('md-v4-mask-brand');
    expect(faviconSvg).toContain('viewBox="0 0 32 32"');
    expect(faviconSvg).toContain('#0055E5');
    expect(faviconSvg).toContain('#2563EB');
    expect(faviconSvg).toContain('prefers-color-scheme: dark');
    expect(faviconSvg).toContain('md-v4-mask-fav');
    expect(faviconSvg).not.toContain('#0B0D12');
    expect(indexHtml).toContain('href="/favicon.svg?v=2"');
    expect(indexHtml).toContain('href="/apple-touch-icon.png"');
    expect(swJs).toContain('musedesk-shell-v4');
    expect(swJs).toContain('/favicon.svg?v=2');
    expect(swJs).toContain('/apple-touch-icon.png');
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
