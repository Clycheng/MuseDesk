import type { SeoAlternateLink, SeoFaqPair, SeoLocale, SeoRouteMeta } from '@/content/seoRegistry';

export const SITE_ORIGIN = 'https://musedesk.cc';
export const OG_DEFAULT_IMAGE = `${SITE_ORIGIN}/og-default.png`;

export const HOME_SEO_META: Record<'/' | '/zh', { locale: SeoLocale; title: string; description: string }> = {
  '/': {
    locale: 'en',
    title: 'MuseDesk — Run your local AI team on autopilot',
    description:
      'Mix Claude Code, Codex, and API models in one local workspace, run automated workflows on your machine, and approve key steps from your phone.',
  },
  '/zh': {
    locale: 'zh-CN',
    title: 'MuseDesk — 把复杂工作，交给本地 AI 团队自动跑',
    description:
      '多模型混编不失忆，电脑自动跑流程，手机和微信随时拍板。源码公开（PolyForm NC 1.0），数据与密钥始终留在本机。',
  },
};

export const SHOWCASE_SEO_META: Record<
  '/use-cases' | '/zh/use-cases' | '/vs' | '/zh/vs',
  { locale: SeoLocale; alternatePath: string; title: string; description: string }
> = {
  '/use-cases': {
    locale: 'en',
    alternatePath: '/zh/use-cases',
    title: 'MuseDesk Use Cases: 9 Core Capabilities Mapped to Daily Work',
    description:
      'Explore 9 core local-first capabilities: AI teams, automated pipelines, A2A cross-group relays, shared context, multi-engine switching, multi-device sync, isolated spaces, schedules, and auto cleanup.',
  },
  '/zh/use-cases': {
    locale: 'zh-CN',
    alternatePath: '/use-cases',
    title: 'MuseDesk 9 大核心特性与日常使用场景',
    description:
      '按场景看清 MuseDesk 9 大核心特性：AI 团队分工、自动化流程、A2A 跨群接力、共享上下文、多 AI 引擎混编、多端同步、多空间隔离、定时巡检与本机自动清理。',
  },
  '/vs': {
    locale: 'en',
    alternatePath: '/zh/vs',
    title: 'MuseDesk Comparison: vs Official /rc, claude-swap, cc-haha & amux (2026)',
    description:
      'Honest 5-row side-by-side comparison of MuseDesk against Official /rc, claude-swap, cc-haha, and amux across mid-thread handoff, local DB isolation, cache cleanup, mobile, and API keys.',
  },
  '/zh/vs': {
    locale: 'zh-CN',
    alternatePath: '/vs',
    title: 'MuseDesk 方案对比：与官方 /rc、claude-swap、cc-haha、amux 实测对照',
    description:
      '5 个核心维度客观对照 MuseDesk 与官方 /rc、claude-swap、cc-haha、amux：限流换模型、双号独立库、防膨胀清缓存、手机与微信及 API 代理支持。',
  },
};

export const SITEMAP_STATIC_ROUTES: Array<{
  path: string;
  locale: SeoLocale;
  alternatePath: string | null;
  lastModified: string;
}> = [
  { path: '/', locale: 'en', alternatePath: '/zh', lastModified: '2026-12-30' },
  { path: '/zh', locale: 'zh-CN', alternatePath: '/', lastModified: '2026-12-30' },
  { path: '/use-cases', locale: 'en', alternatePath: '/zh/use-cases', lastModified: '2026-12-30' },
  { path: '/zh/use-cases', locale: 'zh-CN', alternatePath: '/use-cases', lastModified: '2026-12-30' },
  { path: '/vs', locale: 'en', alternatePath: '/zh/vs', lastModified: '2026-12-30' },
  { path: '/zh/vs', locale: 'zh-CN', alternatePath: '/vs', lastModified: '2026-12-30' },
  { path: '/demo', locale: 'en', alternatePath: null, lastModified: '2026-12-30' },
];

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractFaqPairs(markdown: string): SeoFaqPair[] {
  const pairs: SeoFaqPair[] = [];
  const lines = markdown.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const h4 = lines[i].match(/^####\s+(?:\d+\.\s+)?(.+)$/);
    if (h4) {
      const answerLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^#{2,4}\s+|^---\s*$/.test(lines[j])) break;
        if (lines[j].trim()) answerLines.push(lines[j].trim());
      }
      if (answerLines.length > 0) {
        pairs.push({ question: stripInlineMarkdown(h4[1]), answer: stripInlineMarkdown(answerLines.join(' ')) });
      }
    }
  }
  if (pairs.length > 0) return pairs;

  const faqHeadingIdx = lines.findIndex((l) => /^##\s+(?:Quick FAQ|FAQ|常见追问|常见问题)/i.test(l.trim()));
  if (faqHeadingIdx < 0) return pairs;

  for (let i = faqHeadingIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    const boldQ = lines[i].trim().match(/^\*\*(.+?)\*\*$/);
    if (boldQ) {
      const answerLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const t = lines[j].trim();
        if (!t || /^\*\*.+?\*\*$/.test(t) || /^##/.test(t)) break;
        answerLines.push(t);
      }
      if (answerLines.length > 0) {
        pairs.push({ question: stripInlineMarkdown(boldQ[1]), answer: stripInlineMarkdown(answerLines.join(' ')) });
      }
    }
  }
  return pairs;
}

export function buildAlternateLinks(
  routePath: string,
  locale: SeoLocale,
  alternatePath: string | null,
): SeoAlternateLink[] {
  if (!alternatePath) return [];
  const enPath = locale === 'en' ? routePath : alternatePath;
  const zhPath = locale === 'zh-CN' ? routePath : alternatePath;
  return [
    { hreflang: 'en', href: `${SITE_ORIGIN}${enPath}` },
    { hreflang: 'zh-Hans', href: `${SITE_ORIGIN}${zhPath}` },
    { hreflang: 'x-default', href: `${SITE_ORIGIN}${enPath}` },
  ];
}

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
