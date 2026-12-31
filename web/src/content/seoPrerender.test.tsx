import { describe, expect, it } from 'vitest';
import { buildJsonLdGraphs, findSeoRoute, getSeoMarkdown, serializeJsonLdSafe } from '@/content/seoRegistry';
import { getSitemapRoutes, renderSeoRoute } from '@/entry-server';

const BANNED_RE = /0600|1\.4M|Open-Source|闭环|赋能|沉淀|交付物|全链路|抓手|方法论|一站式|全面升级/;

describe('Wave 7V-2 6-entry SSR prerender, locale isolation, and bidirectional hreflang (pure Node)', () => {
  it('renders real non-empty SSR HTML across all 6 showcase entries with strict locale isolation and bidirectional hreflang', () => {
    const homeEn = renderSeoRoute('/');
    const homeZh = renderSeoRoute('/zh');
    const ucEn = renderSeoRoute('/use-cases');
    const ucZh = renderSeoRoute('/zh/use-cases');
    const vsEn = renderSeoRoute('/vs');
    const vsZh = renderSeoRoute('/zh/vs');

    // Home EN vs ZH (rendered sequentially in the same Node process — zero locale bleed across all 5 screens!)
    expect(homeEn.lang).toBe('en');
    expect(homeEn.html.length).toBeGreaterThan(2000);
    expect(homeEn.html).toContain('One local workspace for Claude Code &amp; Codex.');
    expect(homeEn.html).toContain('Just speak to your secretary');
    expect(homeEn.html).not.toContain('/downloads/MuseDesk-android.apk');
    expect(homeEn.alternates.map((a) => `${a.hreflang}:${a.href}`)).toEqual([
      'en:https://musedesk.cc/',
      'zh-Hans:https://musedesk.cc/zh',
      'x-default:https://musedesk.cc/',
    ]);

    expect(homeZh.lang).toBe('zh-CN');
    expect(homeZh.html.length).toBeGreaterThan(2000);
    expect(homeZh.html).toContain('出门发微信改代码，公司私活不串号');
    expect(homeZh.html).toContain('不用打字，跟秘书说一声就行');
    expect(homeZh.html).toContain('带一群 AI员工，像拉微信群一样顺手');
    expect(homeZh.html).toContain('代码和聊天，一个字都不上云');
    expect(homeZh.html).toContain('连上已有 AI 账号，立即开始');
    expect(homeZh.html).not.toContain('Just speak to your secretary');
    expect(homeZh.alternates.map((a) => `${a.hreflang}:${a.href}`)).toEqual([
      'en:https://musedesk.cc/',
      'zh-Hans:https://musedesk.cc/zh',
      'x-default:https://musedesk.cc/',
    ]);

    // /use-cases & /zh/use-cases
    expect(ucEn.lang).toBe('en');
    expect(ucEn.html).toContain('Hit a 5h limit? Keep going in Codex.');
    expect(ucEn.html).toContain('Tap Approve—your machine finishes');
    expect(ucEn.alternates.map((a) => `${a.hreflang}:${a.href}`)).toEqual([
      'en:https://musedesk.cc/use-cases',
      'zh-Hans:https://musedesk.cc/zh/use-cases',
      'x-default:https://musedesk.cc/use-cases',
    ]);

    expect(ucZh.lang).toBe('zh-CN');
    expect(ucZh.html).toContain('撞 5 小时限流，换模型接着写');
    expect(ucZh.html).toContain('点一下确认，电脑继续跑完');

    // /vs & /zh/vs
    expect(vsEn.lang).toBe('en');
    expect(vsEn.html).toContain('Rate-limit handoff');
    expect(vsEn.html).toContain('Auto cache cleanup');
    expect(vsEn.alternates.map((a) => `${a.hreflang}:${a.href}`)).toEqual([
      'en:https://musedesk.cc/vs',
      'zh-Hans:https://musedesk.cc/zh/vs',
      'x-default:https://musedesk.cc/vs',
    ]);

    expect(vsZh.lang).toBe('zh-CN');
    expect(vsZh.html).toContain('限流换模型');
    expect(vsZh.html).toContain('防膨胀清缓存');

    for (const page of [homeEn, homeZh, ucEn, ucZh, vsEn, vsZh]) {
      expect(page.html).not.toMatch(BANNED_RE);
      expect(page.html).not.toContain('/media/');
      expect(serializeJsonLdSafe(page.jsonLd)).not.toContain('aggregateRating');
    }
  });

  it('includes /zh/vs & /zh/use-cases in sitemap routes and fixes Chinese /zh/vs breadcrumb URL', () => {
    const { homeRoutes } = getSitemapRoutes('all');
    const paths = homeRoutes.map((r) => r.path);
    expect(paths).toContain('/zh/vs');
    expect(paths).toContain('/zh/use-cases');

    const ccHaha = findSeoRoute('/zh/vs/cc-haha')!;
    const graphs = buildJsonLdGraphs(ccHaha, getSeoMarkdown(ccHaha));
    const json = serializeJsonLdSafe(graphs);
    expect(json).toContain('https://musedesk.cc/zh/vs');
  });
});
