import { describe, expect, it } from 'vitest';
import { resolvePublicAlternatePath } from '@/components/PublicSiteChrome';
import {
  buildAlternateLinks,
  buildJsonLdGraphs,
  buildLlmsFullMarkdown,
  extractFaqPairs,
  findSeoRoute,
  getAllSeoRoutes,
  getSeoDocRoutes,
  getSeoMarkdown,
  serializeJsonLdSafe,
} from '@/content/seoRegistry';
import { renderSeoRoute } from '@/entry-server';

describe('seoRegistry & pure-Node SSR prerender (Wave 7V-1)', () => {
  it('loads all 19 reviewed doc routes + 2 guides index routes with complete descriptions and markdown bodies', () => {
    const docs = getSeoDocRoutes('all');
    expect(docs).toHaveLength(19);
    expect(getAllSeoRoutes('all')).toHaveLength(21);

    const w1Docs = getSeoDocRoutes('W1');
    expect(w1Docs.length).toBeGreaterThanOrEqual(12);
    expect(w1Docs.length).toBeLessThan(19);

    for (const doc of docs) {
      expect(doc.reviewStatus).toBe('REVIEW_PASS');
      expect(doc.title.trim().length).toBeGreaterThan(8);
      expect(doc.description.trim().length).toBeGreaterThan(30);
      expect(doc.description).not.toMatch(/^"/);
      const md = getSeoMarkdown(doc);
      expect(md.length).toBeGreaterThan(200);
    }

    const fixedRoute = findSeoRoute('/zh/guides/yiji-duozhanghao-claude-code-geli');
    expect(fixedRoute).toBeDefined();
    expect(fixedRoute?.description).toContain('#101264');
    expect(fixedRoute?.description).toContain('CLAUDE_CONFIG_DIR');
  });

  it('enforces symmetric bidirectional hreflang and omits hreflang on single-language pages', () => {
    const all = getAllSeoRoutes('all');
    const byPath = new Map(all.map((r) => [r.path, r]));

    for (const route of all) {
      const alts = buildAlternateLinks(route.path, route.locale, route.alternatePath);
      if (route.alternatePath === null) {
        expect(alts).toEqual([]);
      } else {
        const peer = byPath.get(route.alternatePath);
        expect(peer).toBeDefined();
        expect(peer?.alternatePath).toBe(route.path);
        expect(alts.map((a) => a.hreflang)).toEqual(['en', 'zh-Hans', 'x-default']);
        const enHref = alts.find((a) => a.hreflang === 'en')?.href;
        const xDefaultHref = alts.find((a) => a.hreflang === 'x-default')?.href;
        expect(enHref).toBe(xDefaultHref);
      }
    }

    // Single-language /vs/* routes strictly emit 0 hreflang links
    for (const vsPath of ['/vs/amux', '/vs/claude-code-remote-control', '/vs/claude-swap', '/vs/tailscale-tmux-ssh', '/zh/vs/cc-haha']) {
      const rendered = renderSeoRoute(vsPath);
      expect(rendered.alternates).toEqual([]);
    }
  });

  it('escapes < in JSON-LD to prevent </script> injection and never emits fabricated aggregateRating', () => {
    const payload = { text: '</script><script>alert(1)</script>' };
    const serialized = serializeJsonLdSafe(payload);
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script>');

    for (const route of getAllSeoRoutes('all')) {
      const md = getSeoMarkdown(route);
      const graphs = buildJsonLdGraphs(route, md);
      const json = serializeJsonLdSafe(graphs);
      expect(json).not.toContain('aggregateRating');
      expect(json).not.toContain('</script>');
    }

    for (const homePath of ['/', '/zh']) {
      const home = renderSeoRoute(homePath);
      const json = serializeJsonLdSafe(home.jsonLd);
      expect(json).toContain('SoftwareApplication');
      expect(json).not.toContain('aggregateRating');
    }
  });

  it('renders /faq (en) and /zh/faq (zh-CN) with isolated locale, visible body, 16 Q&As, and valid FAQPage JSON-LD', () => {
    const enFaq = renderSeoRoute('/faq');
    const zhFaq = renderSeoRoute('/zh/faq');

    expect(enFaq.lang).toBe('en');
    expect(enFaq.canonical).toBe('https://musedesk.cc/faq');
    expect(enFaq.alternates.some((a) => a.hreflang === 'zh-Hans' && a.href === 'https://musedesk.cc/zh/faq')).toBe(true);
    expect(enFaq.title).toBe('MuseDesk FAQ: Engines, Local Privacy, iOS Status & Licensing');
    expect(enFaq.html).toContain('MuseDesk FAQ');
    expect(enFaq.html).toContain('data-testid="faq-accordion-section"');
    expect(enFaq.html).toContain('data-testid="faq-group-pills"');
    expect(enFaq.html).toContain('Engines &amp; Mid-Task Handoff');
    expect(enFaq.html).toContain('5-hour rate limit');
    expect(enFaq.html).not.toContain('Group 1');
    expect(enFaq.html).not.toContain('1. Which');
    expect(enFaq.html).not.toContain('GEO Writing Rule');
    expect(enFaq.html).not.toContain('中文版');
    expect(enFaq.html).toContain('data-testid="faq-q-16"');

    expect(zhFaq.lang).toBe('zh-CN');
    expect(zhFaq.canonical).toBe('https://musedesk.cc/zh/faq');
    expect(zhFaq.title).toBe('MuseDesk 常见问题：多引擎、本地隐私、iOS 现状与授权边界');
    expect(zhFaq.alternates.some((a) => a.hreflang === 'en' && a.href === 'https://musedesk.cc/faq')).toBe(true);
    expect(zhFaq.html).toContain('MuseDesk 常见问题');
    expect(zhFaq.html).toContain('多引擎与换模型');
    expect(zhFaq.html).toContain('5 小时限流');
    expect(zhFaq.html).not.toContain('一、限流换模型');
    expect(zhFaq.html).not.toContain('1. MuseDesk');
    expect(zhFaq.html).not.toContain('English Version');
    expect(zhFaq.html).toContain('data-testid="faq-q-16"');

    // Unified Header exposes FAQ + locale switcher across doc/guides/single-language pages
    expect(enFaq.html).toContain('data-testid="public-locale-switch"');
    expect(enFaq.html).toContain('href="/zh/faq"');
    expect(zhFaq.html).toContain('href="/faq"');

    const amuxPage = renderSeoRoute('/vs/amux');
    expect(amuxPage.html).toContain('data-testid="public-locale-switch"');
    expect(amuxPage.html).toContain('href="/zh/vs"');
    expect(amuxPage.html).toContain('href="/faq"');

    const ccHahaPage = renderSeoRoute('/zh/vs/cc-haha');
    expect(ccHahaPage.html).toContain('data-testid="public-locale-switch"');
    expect(ccHahaPage.html).toContain('href="/vs"');
    expect(ccHahaPage.html).toContain('href="/zh/faq"');

    expect(resolvePublicAlternatePath('/', 'en')).toBe('/zh');
    expect(resolvePublicAlternatePath('/zh', 'zh-CN')).toBe('/');
    expect(resolvePublicAlternatePath('/faq', 'en', '/zh/faq')).toBe('/zh/faq');
    expect(resolvePublicAlternatePath('/vs/amux', 'en', null)).toBe('/zh/vs');
    expect(resolvePublicAlternatePath('/zh/vs/cc-haha', 'zh-CN', null)).toBe('/vs');
    expect(resolvePublicAlternatePath('/guides/custom', 'en', null)).toBe('/zh/guides');
    expect(resolvePublicAlternatePath('/zh/guides/custom', 'zh-CN', null)).toBe('/guides');

    const enFaqSchema = enFaq.jsonLd.find((g) => g['@type'] === 'FAQPage') as { mainEntity: unknown[] } | undefined;
    const zhFaqSchema = zhFaq.jsonLd.find((g) => g['@type'] === 'FAQPage') as { mainEntity: unknown[] } | undefined;
    expect(enFaqSchema?.mainEntity).toHaveLength(16);
    expect(zhFaqSchema?.mainEntity).toHaveLength(16);

    // Guides index & 404 render cleanly with zero locale bleed
    const guidesEn = renderSeoRoute('/guides');
    const guidesZh = renderSeoRoute('/zh/guides');
    expect(guidesEn.lang).toBe('en');
    expect(guidesEn.html).toContain('Claude Code &amp; Codex Field Guides');
    expect(guidesEn.html).toContain('Problem-Solving Guides');
    expect(guidesZh.lang).toBe('zh-CN');
    expect(guidesZh.html).toContain('Claude Code 与 Codex 实战指南与客观对比');
    expect(guidesZh.html).toContain('问题解决指南');

    const notFound = renderSeoRoute('/guides/non-existent-404-check');
    expect(notFound.robots).toBe('noindex, nofollow');
    expect(notFound.html).toContain('HTTP 404');

    // VS Quick FAQ extraction and llms-full.txt bundle
    const amuxRoute = findSeoRoute('/vs/amux')!;
    expect(extractFaqPairs(getSeoMarkdown(amuxRoute)).length).toBeGreaterThanOrEqual(2);

    const llmsFull = buildLlmsFullMarkdown();
    expect(llmsFull).toContain('https://musedesk.cc/faq');
    expect(llmsFull).toContain('https://musedesk.cc/zh/vs/cc-haha');
  });
});
