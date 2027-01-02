import type { SeoAlternateLink, SeoFaqPair, SeoLocale } from '@/content/seoRegistry';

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

export function stripInlineMarkdown(text: string): string {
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
