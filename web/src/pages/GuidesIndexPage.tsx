import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Scale } from 'lucide-react';
import { PublicSiteFooter, PublicSiteTopbar } from '@/components/PublicSiteChrome';
import { getSeoDocRoutes, type SeoLocale } from '@/content/seoRegistry';

export interface GuidesIndexPageProps {
  locale: SeoLocale;
}

export function GuidesIndexPage({ locale }: GuidesIndexPageProps) {
  const isZh = locale === 'zh-CN';
  const homePath = isZh ? '/zh' : '/';
  const faqPath = isZh ? '/zh/faq' : '/faq';
  const currentPath = isZh ? '/zh/guides' : '/guides';
  const altPath = isZh ? '/guides' : '/zh/guides';
  const docs = getSeoDocRoutes().filter((r) => r.locale === locale);
  const guides = docs.filter((r) => r.kind === 'guide');
  const comparisons = docs.filter((r) => r.kind === 'vs');

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = isZh ? 'MuseDesk 实战指南与工具对比' : 'MuseDesk Guides & Comparisons';
    document.documentElement.lang = locale;
  }, [isZh, locale]);

  return (
    <div data-testid="guides-index-page" data-seo-locale={locale} className="min-h-screen bg-[var(--bg)] text-[var(--ink)] antialiased">
      <PublicSiteTopbar locale={locale} currentRoute="guides" currentPath={currentPath} alternatePath={altPath} />

      <main className="mx-auto max-w-[1120px] px-5 pt-10 pb-16 sm:px-6">
        <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-xs text-[var(--ink-3)]">
          <Link to={homePath} className="hover:text-[var(--ink)]">
            {isZh ? '首页' : 'Home'}
          </Link>
          <span>/</span>
          <span className="text-[var(--ink-2)]">{isZh ? '实战指南' : 'Guides'}</span>
        </nav>

        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          {isZh ? 'Claude Code 与 Codex 实战指南与客观对比' : 'Claude Code & Codex Field Guides'}
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--ink-2)]">
          {isZh
            ? '先给不装工具也能直接复制执行的开源/本机脚本方案，再说明什么时候需要独立本地数据库与多引擎工作台。'
            : 'Practical terminal workflows you can run with zero lock-in, plus honest side-by-side comparisons on local multi-agent workspaces.'}
        </p>

        <section className="mt-10">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
            <BookOpen size={18} className="text-[var(--accent)]" />
            <span>{isZh ? '问题解决指南' : 'Problem-Solving Guides'}</span>
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {guides.map((g) => (
              <Link
                key={g.path}
                to={g.path}
                className="flex flex-col justify-between rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 transition hover:border-[var(--accent)]/60"
              >
                <div>
                  <h3 className="text-base font-semibold text-[var(--ink)]">{g.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--ink-2)]">{g.description}</p>
                </div>
                <span className="mt-4 text-xs font-semibold text-[var(--accent)]">
                  {isZh ? '阅读全文 →' : 'Read guide →'}
                </span>
              </Link>
            ))}
          </div>
        </section>

        {comparisons.length > 0 && (
          <section className="mt-12">
            <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <Scale size={18} className="text-[var(--accent)]" />
              <span>{isZh ? '客观方案对比' : 'Honest Tool Comparisons'}</span>
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {comparisons.map((c) => (
                <Link
                  key={c.path}
                  to={c.path}
                  className="flex flex-col justify-between rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 transition hover:border-[var(--accent)]/60"
                >
                  <div>
                    <h3 className="text-base font-semibold text-[var(--ink)]">{c.title}</h3>
                    <p className="mt-2 text-xs leading-relaxed text-[var(--ink-2)]">{c.description}</p>
                  </div>
                  <span className="mt-4 text-xs font-semibold text-[var(--accent)]">
                    {isZh ? '查看对比 →' : 'Read comparison →'}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="mt-12 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-[var(--ink)]">
                {isZh ? '还有关于隐私、双号隔离或协议的疑问？' : 'Questions about privacy, multi-account isolation, or licensing?'}
              </h2>
              <p className="mt-1 text-xs text-[var(--ink-2)]">
                {isZh ? '16 条核心问题集中直答，含诚实的 iOS 与平台边界披露。' : '16 direct Q&As including honest iOS and platform disclosures.'}
              </p>
            </div>
            <Link
              to={faqPath}
              className="inline-flex h-9 items-center rounded-full bg-[#0055E5] px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              {isZh ? '查看全部 FAQ' : 'Read Full FAQ'}
            </Link>
          </div>
        </section>
      </main>

      <PublicSiteFooter locale={locale} currentRoute="guides" currentPath={currentPath} alternatePath={altPath} />
    </div>
  );
}
