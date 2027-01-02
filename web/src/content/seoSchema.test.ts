import { describe, expect, it } from 'vitest';
import type { SeoRouteMeta } from '@/content/seoRegistry';
import {
  buildAlternateLinks,
  buildJsonLdGraphs,
  buildSoftwareApplicationSchema,
  extractFaqPairs,
  serializeJsonLdSafe,
  SITE_ORIGIN,
} from './seoSchema';

describe('seoSchema & seoSchemaMeta (pure Node)', () => {
  it('extracts FAQ pairs from both #### and ## FAQ bold markdown formats', () => {
    const h4Md = '#### 1. Is **MuseDesk** local?\nYes, `[data](/docs)` stays on your machine.\n---';
    expect(extractFaqPairs(h4Md)).toEqual([
      { question: 'Is MuseDesk local?', answer: 'Yes, data stays on your machine.' },
    ]);

    const boldMd = '## 常见问题\n**支持手机吗？**\n支持 Android 和网页端。\n\n## Next';
    expect(extractFaqPairs(boldMd)).toEqual([
      { question: '支持手机吗？', answer: '支持 Android 和网页端。' },
    ]);
    expect(extractFaqPairs('# No FAQ here')).toEqual([]);
  });

  it('builds hreflang alternate links and SoftwareApplication schema cleanly', () => {
    expect(buildAlternateLinks('/demo', 'en', null)).toEqual([]);
    expect(buildAlternateLinks('/zh/vs', 'zh-CN', '/vs')).toEqual([
      { hreflang: 'en', href: `${SITE_ORIGIN}/vs` },
      { hreflang: 'zh-Hans', href: `${SITE_ORIGIN}/zh/vs` },
      { hreflang: 'x-default', href: `${SITE_ORIGIN}/vs` },
    ]);

    const sw = buildSoftwareApplicationSchema('zh-CN', `${SITE_ORIGIN}/zh`);
    expect(sw['@type']).toBe('SoftwareApplication');
    expect(sw.inLanguage).toBe('zh-CN');
    expect(String(sw.description)).toContain('本机');
  });

  it('builds all 4 JSON-LD graph types and escapes </script> and line separators safely', () => {
    const route: SeoRouteMeta = {
      path: '/guides/setup',
      locale: 'en',
      kind: 'guide',
      title: 'Setup Guide',
      description: 'How to set up MuseDesk',
      alternatePath: '/zh/guides/setup',
      lastModified: '2026-12-30',
      sourceFile: 'setup.md',
      reviewStatus: 'approved',
      releaseWave: 'W1',
      schemaTypes: ['FAQPage', 'TechArticle', 'HowTo', 'BreadcrumbList'],
    };
    const md = [
      '### Step 1: Install `musedesk`',
      '### Step 2: Connect phone',
      '#### Does it work offline?',
      'Yes, local SQLite stays available.',
    ].join('\n');

    const graphs = buildJsonLdGraphs(route, md);
    expect(graphs.map((g) => g['@type'])).toEqual(['FAQPage', 'TechArticle', 'HowTo', 'BreadcrumbList']);
    expect((graphs[2] as { step: Array<{ name: string }> }).step[0].name).toBe('Step 1: Install musedesk');
    expect((graphs[3] as { itemListElement: unknown[] }).itemListElement).toHaveLength(3);

    const safe = serializeJsonLdSafe({ html: '</script><img src=x>', sep: 'a\u2028b\u2029c' });
    expect(safe).not.toContain('</script>');
    expect(safe).toContain('\\u003c/script>');
    expect(safe).toContain('\\u2028');
    expect(safe).toContain('\\u2029');
  });
});
