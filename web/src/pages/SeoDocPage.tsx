import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Globe } from 'lucide-react';
import {
  findSeoRoute,
  getSeoDocRoutes,
  getSeoMarkdown,
  type SeoLocale,
} from '@/content/seoRegistry';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { SeoMarkdownBlocks } from '@/pages/SeoMarkdownBlocks';

export interface SeoDocPageProps {
  path?: string;
  locale?: SeoLocale;
}

export function SeoDocPage({ path, locale }: SeoDocPageProps) {
  const location = useLocation();
  const resolvedPath = path ?? location.pathname;
  const route = findSeoRoute(resolvedPath);
  const effectiveLocale: SeoLocale = route?.locale ?? locale ?? (resolvedPath.startsWith('/zh') ? 'zh-CN' : 'en');
  const isZh = effectiveLocale === 'zh-CN';

  useEffect(() => {
    if (typeof document === 'undefined' || !route) return;
    document.title = route.title;
    document.documentElement.lang = route.locale;
  }, [route]);

  if (!route || !route.sourceFile) {
    return <NotFoundPage locale={effectiveLocale} />;
  }

  const markdown = getSeoMarkdown(route);
  const homePath = isZh ? '/zh' : '/';
  const guidesPath = isZh ? '/zh/guides' : '/guides';
  const faqPath = isZh ? '/zh/faq' : '/faq';
  const vsPath = isZh ? '/zh/vs' : '/vs';
  const related = getSeoDocRoutes()
    .filter((r) => r.locale === effectiveLocale && r.path !== route.path)
    .slice(0, 4);

  return (
    <div data-testid="seo-doc-page" data-seo-locale={effectiveLocale} className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--sep)] bg-[var(--surface-solid)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-5">
          <Link to={homePath} className="text-sm font-bold tracking-tight text-[var(--ink)]">
            MuseDesk
          </Link>
          <nav className="flex items-center gap-4 text-xs font-medium text-[var(--ink-2)]">
            <Link to={faqPath} className="hover:text-[var(--ink)]">
              {isZh ? '常见问题' : 'FAQ'}
            </Link>
            <Link to={guidesPath} className="hover:text-[var(--ink)]">
              {isZh ? '指南' : 'Guides'}
            </Link>
            <Link to={vsPath} className="hover:text-[var(--ink)]">
              {isZh ? '对比' : 'Compare'}
            </Link>
            {route.alternatePath && (
              <Link
                to={route.alternatePath}
                data-testid="seo-locale-switch"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--sep)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill)]"
              >
                <Globe size={12} />
                <span>{isZh ? 'English' : '中文'}</span>
              </Link>
            )}
            <Link
              to="/app"
              className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-95"
            >
              {isZh ? '打开工作台' : 'Open App'}
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pt-8 pb-16">
        <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-3)]">
          <Link to={homePath} className="hover:text-[var(--ink)]">
            {isZh ? '首页' : 'Home'}
          </Link>
          <span>/</span>
          {route.kind !== 'faq' && (
            <>
              <Link to={route.kind === 'vs' ? vsPath : guidesPath} className="hover:text-[var(--ink)]">
                {route.kind === 'vs' ? (isZh ? '对比' : 'Compare') : isZh ? '指南' : 'Guides'}
              </Link>
              <span>/</span>
            </>
          )}
          <span className="truncate text-[var(--ink-2)]">{route.title}</span>
        </nav>

        <article>
          <SeoMarkdownBlocks markdown={markdown} />
        </article>

        <section className="mt-12 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-6">
          <h2 className="text-base font-bold text-[var(--ink)]">
            {isZh ? '零上传，直接在本机试用 MuseDesk' : 'Try MuseDesk locally — your code stays on your machine'}
          </h2>
          <p className="mt-1.5 text-sm text-[var(--ink-2)]">
            {isZh
              ? '自带 Claude Code、Codex 或兼容 API 订阅，个人与非商用免费（PolyForm Noncommercial 1.0.0），也可先免登录体验在线 Demo。'
              : 'Bring your own Claude Code, Codex, or compatible API accounts. Free for personal & noncommercial use under PolyForm NC 1.0, or explore the zero-login live demo.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/demo"
              className="inline-flex h-9 items-center rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:opacity-95"
            >
              {isZh ? '免登录体验 Demo' : 'Explore Live Demo'}
            </Link>
            <a
              href="https://github.com/Clycheng/MuseDesk"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center rounded-full border border-[var(--sep)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill)]"
            >
              {isZh ? '查看 GitHub 源码' : 'Inspect Source on GitHub'}
            </a>
          </div>
        </section>

        {related.length > 0 && (
          <section className="mt-10 border-t border-[var(--sep)] pt-8">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--ink)]">
                {isZh ? '继续阅读' : 'Further Reading'}
              </h2>
              <Link to={guidesPath} className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline">
                <ArrowLeft size={12} />
                <span>{isZh ? '全部指南' : 'All guides'}</span>
              </Link>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {related.map((item) => (
                <Link
                  key={item.path}
                  to={item.path}
                  className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4 transition hover:border-[var(--accent)]/50"
                >
                  <div className="text-sm font-semibold text-[var(--ink)]">{item.title}</div>
                  <p className="mt-1 line-clamp-2 text-xs text-[var(--ink-2)]">{item.description}</p>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-[var(--sep)] py-8 text-center text-xs text-[var(--ink-3)]">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-4 px-5">
          <Link to={homePath} className="hover:text-[var(--ink)]">MuseDesk</Link>
          <Link to={faqPath} className="hover:text-[var(--ink)]">{isZh ? '常见问题' : 'FAQ'}</Link>
          <Link to={guidesPath} className="hover:text-[var(--ink)]">{isZh ? '实战指南' : 'Guides'}</Link>
          <Link to={vsPath} className="hover:text-[var(--ink)]">{isZh ? '方案对比' : 'Compare'}</Link>
          <a href="/llms.txt" className="hover:text-[var(--ink)]">llms.txt</a>
          <span>PolyForm Noncommercial 1.0.0 · Updated {route.lastModified}</span>
        </div>
      </footer>
    </div>
  );
}
