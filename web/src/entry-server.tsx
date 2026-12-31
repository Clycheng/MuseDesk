import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import {
  HOME_SEO_META,
  OG_DEFAULT_IMAGE,
  SHOWCASE_SEO_META,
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
import { setSsrLocaleOverride, useI18nStore } from '@/lib/i18n';
import { ComparePage } from '@/pages/ComparePage';
import { GuidesIndexPage } from '@/pages/GuidesIndexPage';
import { LandingPage } from '@/pages/LandingPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { SeoDocPage } from '@/pages/SeoDocPage';
import { UseCasesPage } from '@/pages/UseCasesPage';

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

function renderWithLocale(location: string, locale: SeoLocale, element: ReactElement): string {
  const prevStore = useI18nStore.getState().locale;
  const prevOverride = setSsrLocaleOverride(locale);
  useI18nStore.setState({ locale });
  try {
    return renderToString(<StaticRouter location={location}>{element}</StaticRouter>);
  } finally {
    setSsrLocaleOverride(prevOverride);
    useI18nStore.setState({ locale: prevStore });
  }
}

export function renderSeoRoute(urlPath: string): PrerenderResult {
  const normalized = normalizeSeoPath(urlPath);

  if (normalized === '/' || normalized === '/zh') {
    const meta = HOME_SEO_META[normalized];
    return {
      path: normalized,
      html: renderWithLocale(normalized, meta.locale, <LandingPage locale={meta.locale} />),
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

  if (normalized === '/use-cases' || normalized === '/zh/use-cases' || normalized === '/vs' || normalized === '/zh/vs') {
    const meta = SHOWCASE_SEO_META[normalized];
    const element = normalized.includes('use-cases')
      ? <UseCasesPage locale={meta.locale} />
      : <ComparePage locale={meta.locale} />;
    return {
      path: normalized,
      html: renderWithLocale(normalized, meta.locale, element),
      title: meta.title,
      description: meta.description,
      canonical: `${SITE_ORIGIN}${normalized}`,
      ogImage: OG_DEFAULT_IMAGE,
      alternates: buildAlternateLinks(normalized, meta.locale, meta.alternatePath),
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: meta.title,
          description: meta.description,
          inLanguage: meta.locale,
          url: `${SITE_ORIGIN}${normalized}`,
        },
      ],
      robots: 'index, follow',
      lang: meta.locale,
    };
  }

  if (normalized === '/404') {
    return {
      path: '/404',
      html: renderWithLocale('/404', 'en', <NotFoundPage locale="en" />),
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

  return {
    path: route.path,
    html: renderWithLocale(route.path, route.locale, element),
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
