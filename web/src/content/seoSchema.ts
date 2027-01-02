import type { SeoLocale, SeoRouteMeta } from '@/content/seoRegistry';
import { extractFaqPairs, HOME_SEO_META, OG_DEFAULT_IMAGE, SITE_ORIGIN, stripInlineMarkdown } from './seoSchemaMeta';

export {
  buildAlternateLinks, extractFaqPairs, HOME_SEO_META, OG_DEFAULT_IMAGE,
  SHOWCASE_SEO_META, SITE_ORIGIN, SITEMAP_STATIC_ROUTES, stripInlineMarkdown,
} from './seoSchemaMeta';

export function buildSoftwareApplicationSchema(locale: SeoLocale, url: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'MuseDesk',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'macOS, Linux, Windows (WSL2), Android, Web',
    url,
    image: OG_DEFAULT_IMAGE,
    inLanguage: locale,
    license: 'https://polyformproject.org/licenses/noncommercial/1.0.0/',
    description: HOME_SEO_META[locale === 'zh-CN' ? '/zh' : '/'].description,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
}

export function buildJsonLdGraphs(route: SeoRouteMeta, markdown: string): Record<string, unknown>[] {
  const url = `${SITE_ORIGIN}${route.path}`;
  const graphs: Record<string, unknown>[] = [];
  const isZh = route.locale === 'zh-CN';

  if (route.schemaTypes.includes('FAQPage')) {
    const pairs = extractFaqPairs(markdown);
    if (pairs.length > 0) {
      graphs.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: pairs.map((p) => ({
          '@type': 'Question',
          name: p.question,
          acceptedAnswer: { '@type': 'Answer', text: p.answer },
        })),
      });
    }
  }

  if (route.schemaTypes.includes('TechArticle') || route.schemaTypes.includes('Article')) {
    graphs.push({
      '@context': 'https://schema.org',
      '@type': route.schemaTypes.includes('TechArticle') ? 'TechArticle' : 'Article',
      headline: route.title,
      description: route.description,
      inLanguage: route.locale,
      dateModified: route.lastModified,
      datePublished: route.lastModified,
      mainEntityOfPage: url,
      image: OG_DEFAULT_IMAGE,
      author: { '@type': 'Organization', name: 'MuseDesk', url: SITE_ORIGIN },
      publisher: { '@type': 'Organization', name: 'MuseDesk', url: SITE_ORIGIN },
    });
  }

  if (route.schemaTypes.includes('HowTo')) {
    const stepMatches = markdown
      .split(/\r?\n/)
      .map((l) => l.match(/^###\s+(.+)$/)?.[1]?.trim())
      .filter((s): s is string => Boolean(s))
      .slice(0, 8);
    if (stepMatches.length > 0) {
      graphs.push({
        '@context': 'https://schema.org',
        '@type': 'HowTo',
        name: route.title,
        description: route.description,
        step: stepMatches.map((name, idx) => ({
          '@type': 'HowToStep',
          position: idx + 1,
          name: stripInlineMarkdown(name),
        })),
      });
    }
  }

  if (route.schemaTypes.includes('BreadcrumbList')) {
    const homeUrl = isZh ? `${SITE_ORIGIN}/zh` : `${SITE_ORIGIN}/`;
    const items: Array<{ '@type': string; position: number; name: string; item: string }> = [
      { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: homeUrl },
    ];
    if (route.kind === 'guide' || route.kind === 'vs') {
      items.push({
        '@type': 'ListItem',
        position: 2,
        name: route.kind === 'vs' ? (isZh ? '对比' : 'Compare') : isZh ? '指南' : 'Guides',
        item: route.kind === 'vs'
          ? `${SITE_ORIGIN}${isZh ? '/zh/vs' : '/vs'}`
          : `${SITE_ORIGIN}${isZh ? '/zh/guides' : '/guides'}`,
      });
    }
    items.push({ '@type': 'ListItem', position: items.length + 1, name: route.title, item: url });
    graphs.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items });
  }

  return graphs;
}

export function serializeJsonLdSafe(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
