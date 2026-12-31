import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import {
  HOME_SEO_META,
  OG_DEFAULT_IMAGE,
  SITE_ORIGIN,
  SITEMAP_STATIC_ROUTES,
  buildAlternateLinks,
  buildJsonLdGraphs,
  buildLlmsFullMarkdown,
  buildSoftwareApplicationSchema,
  findSeoRoute,
  getAllSeoRoutes,
  getSeoDocRoutes,
  getSeoMarkdown,
  normalizeSeoPath,
  serializeJsonLdSafe,
  type SeoAlternateLink,
  type SeoLocale,
} from '@/content/seoRegistry';
import { GuidesIndexPage } from '@/pages/GuidesIndexPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { SeoDocPage } from '@/pages/SeoDocPage';

export interface PrerenderResult {
  path: string;
  html: string;
  title: string;
  description: string;
  canonical: string;
  ogImage: string;
  alternates: SeoAlternateLink[];
  jsonLd: Record<string, unknown>[];
  robots: string;
  lang: SeoLocale;
}

export function renderSeoRoute(urlPath: string): PrerenderResult {
  const normalized = normalizeSeoPath(urlPath);

  if (normalized === '/' || normalized === '/zh') {
    const meta = HOME_SEO_META[normalized];
    return {
      path: normalized,
      html: '',
      title: meta.title,
      description: meta.description,
      canonical: `${SITE_ORIGIN}${normalized}`,
      ogImage: OG_DEFAULT_IMAGE,
      alternates: buildAlternateLinks(normalized, meta.locale, normalized === '/' ? '/zh' : '/'),
      jsonLd: [buildSoftwareApplicationSchema(meta.locale, `${SITE_ORIGIN}${normalized}`)],
      robots: 'index, follow',
      lang: meta.locale,
    };
  }

  if (normalized === '/404') {
    const html = renderToString(<StaticRouter location="/404"><NotFoundPage locale="en" /></StaticRouter>);
    return {
      path: '/404',
      html,
      title: 'Page Not Found — MuseDesk',
      description: 'The requested page does not exist on musedesk.cc.',
      canonical: `${SITE_ORIGIN}/404`,
      ogImage: OG_DEFAULT_IMAGE,
      alternates: [],
      jsonLd: [],
      robots: 'noindex, nofollow',
      lang: 'en',
    };
  }

  const route = findSeoRoute(normalized);
  if (!route) return renderSeoRoute('/404');

  const markdown = getSeoMarkdown(route);
  const element = route.kind === 'guides-index'
    ? <GuidesIndexPage locale={route.locale} />
    : <SeoDocPage path={route.path} locale={route.locale} />;
  const html = renderToString(<StaticRouter location={route.path}>{element}</StaticRouter>);

  return {
    path: route.path,
    html,
    title: route.title,
    description: route.description,
    canonical: `${SITE_ORIGIN}${route.path}`,
    ogImage: OG_DEFAULT_IMAGE,
    alternates: buildAlternateLinks(route.path, route.locale, route.alternatePath),
    jsonLd: buildJsonLdGraphs(route, markdown),
    robots: 'index, follow',
    lang: route.locale,
  };
}

export function getPrerenderRoutes(wave: 'all' | 'W1' = 'all') {
  return getAllSeoRoutes(wave);
}

export function getSitemapRoutes(wave: 'all' | 'W1' = 'all') {
  return { homeRoutes: SITEMAP_STATIC_ROUTES, seoRoutes: getAllSeoRoutes(wave) };
}

export function buildLlmsFullText(wave: 'all' | 'W1' = 'all'): string {
  return buildLlmsFullMarkdown(getSeoDocRoutes(wave));
}

export { buildAlternateLinks, serializeJsonLdSafe };
