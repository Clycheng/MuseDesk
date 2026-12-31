import { Link } from 'react-router-dom';
import type { SeoLocale } from '@/content/seoRegistry';

export interface NotFoundPageProps {
  locale?: SeoLocale;
}

export function NotFoundPage({ locale = 'en' }: NotFoundPageProps) {
  const isZh = locale === 'zh-CN';
  const homePath = isZh ? '/zh' : '/';
  const faqPath = isZh ? '/zh/faq' : '/faq';
  const guidesPath = isZh ? '/zh/guides' : '/guides';

  return (
    <div
      data-testid="not-found-page"
      className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-6 py-16 text-center text-[var(--ink)]"
    >
      <p className="font-mono text-xs font-semibold tracking-widest text-[var(--accent)] uppercase">
        HTTP 404
      </p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
        {isZh ? '页面不存在' : 'Page not found'}
      </h1>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-[var(--ink-2)]">
        {isZh
          ? '你访问的链接可能已移除或拼写有误。可以直接返回首页，或查看常见问题与实战指南。'
          : 'The URL you requested does not exist on musedesk.cc. Return home or browse the FAQ and engineering guides.'}
      </p>
      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        <Link
          to={homePath}
          className="inline-flex h-10 items-center rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white transition hover:opacity-95"
        >
          {isZh ? '返回首页' : 'Back to Home'}
        </Link>
        <Link
          to={faqPath}
          className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--fill)]"
        >
          {isZh ? '常见问题' : 'FAQ'}
        </Link>
        <Link
          to={guidesPath}
          className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--fill)]"
        >
          {isZh ? '实战指南' : 'Guides'}
        </Link>
        <Link
          to="/demo"
          className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--fill)]"
        >
          {isZh ? '在线体验' : 'Live Demo'}
        </Link>
      </div>
    </div>
  );
}
