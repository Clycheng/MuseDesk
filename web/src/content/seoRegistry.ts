import manifestRaw from './seo/manifest.json?raw';
import { SITE_ORIGIN } from '@/content/seoSchema';

export {
  HOME_SEO_META,
  OG_DEFAULT_IMAGE,
  SHOWCASE_SEO_META,
  SITE_ORIGIN,
  SITEMAP_STATIC_ROUTES,
  buildAlternateLinks,
  buildJsonLdGraphs,
  buildSoftwareApplicationSchema,
  extractFaqPairs,
  serializeJsonLdSafe,
} from '@/content/seoSchema';

export type SeoLocale = 'en' | 'zh-CN';
export type SeoKind = 'faq' | 'guide' | 'vs' | 'guides-index';
export type SeoReleaseWave = 'W1' | 'W2';

export interface SeoRouteMeta {
  path: string;
  locale: SeoLocale;
  alternatePath: string | null;
  title: string;
  description: string;
  primaryQuery?: string;
  schemaTypes: string[];
  lastModified: string;
  sourceFile: string;
  reviewStatus: string;
  releaseWave: SeoReleaseWave;
  kind: SeoKind;
}

export interface SeoAlternateLink {
  hreflang: string;
  href: string;
}

export interface SeoFaqPair {
  question: string;
  answer: string;
}

interface RawManifestRoute {
  path: string;
  locale: SeoLocale;
  alternatePath: string | null;
  title: string;
  description: string;
  primaryQuery?: string;
  schemaTypes: string[];
  lastModified: string;
  sourceFile: string;
  reviewStatus: string;
  releaseWave: SeoReleaseWave;
}

interface RawManifest {
  generatedAt: string;
  routes: RawManifestRoute[];
}

const rawMarkdownModules = import.meta.glob<string>('./seo/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const parsedManifest = JSON.parse(manifestRaw) as RawManifest;

function inferKind(routePath: string): SeoKind {
  if (routePath === '/faq' || routePath === '/zh/faq') return 'faq';
  if (routePath === '/guides' || routePath === '/zh/guides') return 'guides-index';
  if (routePath.includes('/vs/')) return 'vs';
  return 'guide';
}

const DOC_ROUTES: SeoRouteMeta[] = parsedManifest.routes.map((r) => ({
  ...r,
  kind: inferKind(r.path),
}));

const GUIDES_INDEX_ROUTES: SeoRouteMeta[] = [
  {
    path: '/guides',
    locale: 'en',
    alternatePath: '/zh/guides',
    title: 'MuseDesk Guides & Comparisons: Local Claude Code, Codex & Multi-Account Isolation',
    description:
      'Step-by-step engineering guides and honest tool comparisons for Claude Code rate-limit handoff, work/personal database isolation, disk cleanup, and mobile approvals.',
    schemaTypes: ['CollectionPage', 'BreadcrumbList'],
    lastModified: parsedManifest.generatedAt,
    sourceFile: '',
    reviewStatus: 'REVIEW_PASS',
    releaseWave: 'W1',
    kind: 'guides-index',
  },
  {
    path: '/zh/guides',
    locale: 'zh-CN',
    alternatePath: '/guides',
    title: 'MuseDesk 实战指南与工具对比：限流切模型、双号分库、清理缓存与微信远程指挥',
    description:
      '面向重度 AI 编程开发者的实战教程与客观对比：Claude Code 5 小时限流切 Codex、一台电脑公司/个人双号分库隔离、10GB 缓存清理与手机端远程审批。',
    schemaTypes: ['CollectionPage', 'BreadcrumbList'],
    lastModified: parsedManifest.generatedAt,
    sourceFile: '',
    reviewStatus: 'REVIEW_PASS',
    releaseWave: 'W1',
    kind: 'guides-index',
  },
];

export function normalizeSeoPath(pathname: string): string {
  const clean = pathname.split('?')[0].split('#')[0];
  if (clean.length > 1 && clean.endsWith('/')) return clean.slice(0, -1);
  return clean || '/';
}

export function getSeoDocRoutes(wave: 'all' | 'W1' = 'all'): SeoRouteMeta[] {
  return wave === 'W1' ? DOC_ROUTES.filter((r) => r.releaseWave === 'W1') : [...DOC_ROUTES];
}

export function getAllSeoRoutes(wave: 'all' | 'W1' = 'all'): SeoRouteMeta[] {
  return [...getSeoDocRoutes(wave), ...GUIDES_INDEX_ROUTES];
}

export function findSeoRoute(pathname: string): SeoRouteMeta | undefined {
  const normalized = normalizeSeoPath(pathname);
  return [...DOC_ROUTES, ...GUIDES_INDEX_ROUTES].find((r) => r.path === normalized);
}

export function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '').trim();
}

export function extractFaqSectionMarkdown(raw: string, locale: SeoLocale): string {
  const body = stripFrontmatter(raw);
  const enMarker = '## English Version (`/faq`)';
  const zhMarker = '## 中文版（`/zh/faq`）';
  const enStart = body.indexOf(enMarker);
  const zhStart = body.indexOf(zhMarker);
  if (locale === 'en' && enStart >= 0) {
    const slice = (zhStart > enStart ? body.slice(enStart + enMarker.length, zhStart) : body.slice(enStart + enMarker.length)).trim();
    return `# MuseDesk FAQ\n\n${slice.replace(/\n+---\s*$/, '')}`;
  }
  if (locale === 'zh-CN' && zhStart >= 0) {
    const slice = body.slice(zhStart + zhMarker.length).trim();
    return `# MuseDesk 常见问题（FAQ）\n\n${slice}`;
  }
  return body;
}

export function getSeoMarkdown(route: SeoRouteMeta): string {
  if (!route.sourceFile) return '';
  const raw = rawMarkdownModules[`./seo/${route.sourceFile}`] ?? '';
  if (!raw) return '';
  if (route.kind === 'faq') return extractFaqSectionMarkdown(raw, route.locale);
  return stripFrontmatter(raw);
}

export function buildLlmsFullMarkdown(routes: SeoRouteMeta[] = DOC_ROUTES): string {
  const header = [
    '# MuseDesk — Full Machine-Readable Documentation Bundle',
    '',
    `> Canonical Origin: ${SITE_ORIGIN}`,
    `> Generated: ${parsedManifest.generatedAt}`,
    `> Routes Included: ${routes.length}`,
  ].join('\n');

  const sections = routes.map((r) => {
    const md = getSeoMarkdown(r);
    return `\n\n---\n\n<!-- URL: ${SITE_ORIGIN}${r.path} | Locale: ${r.locale} -->\n\n${md}`;
  });
  return `${header}${sections.join('')}\n`;
}
