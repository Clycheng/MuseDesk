import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { PublicSiteFooter, PublicSiteTopbar } from '@/components/PublicSiteChrome';
import type { SeoLocale } from '@/content/seoRegistry';
import { USE_CASE_VISUAL_STAGES } from '@/features/useCases/useCasesStageData';
import { UseCasesVisualStage } from '@/features/useCases/UseCasesVisualStage';
import { useT } from '@/lib/i18n';

export interface UseCasesPageProps {
  locale?: SeoLocale;
}

export function UseCasesPage({ locale }: UseCasesPageProps = {}) {
  const { locale: storeLocale } = useT();
  const effectiveLocale: SeoLocale = locale ?? (storeLocale === 'zh-CN' ? 'zh-CN' : 'en');
  const isZh = effectiveLocale === 'zh-CN';

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = isZh ? '真实使用场景 · MuseDesk' : 'Real Workflows · MuseDesk';
    document.documentElement.lang = effectiveLocale;
  }, [effectiveLocale, isZh]);

  return (
    <div
      data-testid="use-cases-page"
      data-seo-locale={effectiveLocale}
      className="min-h-screen bg-[var(--bg)] text-[var(--ink)] antialiased"
    >
      <PublicSiteTopbar locale={effectiveLocale} currentRoute="use-cases" />

      <main className="mx-auto max-w-[1120px] px-5 pt-12 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <section className="max-w-[64ch]">
          <h1 className="text-[clamp(30px,4.4vw,48px)] leading-[1.1] font-extrabold tracking-[-0.038em] text-[var(--ink)] [text-wrap:balance]">
            {isZh ? '3 个高频场景，直接看怎么跑' : '3 daily workflows, shown directly.'}
          </h1>
          <p className="mt-3 text-[15.5px] leading-relaxed text-[var(--ink-2)]">
            {isZh
              ? '点右侧短步骤切帧看画面；完整终端命令和排坑脚本都在每幕底部指南里。'
              : 'Click any step to preview each moment. Full terminal commands live in the guides below.'}
          </p>
        </section>

        <div className="mt-10 space-y-8">
          {USE_CASE_VISUAL_STAGES.map((stage) => (
            <UseCasesVisualStage key={stage.id} stage={stage} locale={effectiveLocale} />
          ))}
        </div>

        <section
          data-testid="use-cases-cta"
          className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] p-6 sm:p-7"
        >
          <div>
            <h2 className="text-lg font-bold text-[var(--ink)]">
              {isZh ? '先免登录点一遍，再装到自己电脑' : 'Try the interactive demo, then run locally.'}
            </h2>
            <p className="mt-1 text-xs text-[var(--ink-2)]">
              {isZh ? '源码公开（PolyForm NC 1.0）· 个人免费 · 代码和记录留本机' : 'Source-available (PolyForm NC 1.0) · Free for personal use · Code stays local'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/demo"
              data-testid="use-cases-cta-demo"
              className="inline-flex h-10 items-center rounded-full bg-[#0055E5] px-5 text-xs font-semibold text-white transition hover:brightness-110"
            >
              {isZh ? '在线体验' : 'Live Demo'}
            </Link>
            <Link
              to={isZh ? '/zh/vs' : '/vs'}
              data-testid="use-cases-cta-vs"
              className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--bg)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
            >
              {isZh ? '方案对比' : 'Compare'}
            </Link>
            <Link
              to={isZh ? '/zh/guides' : '/guides'}
              data-testid="use-cases-cta-guides"
              className="inline-flex h-10 items-center rounded-full border border-[var(--sep)] bg-[var(--bg)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
            >
              {isZh ? '全部指南' : 'All Guides'}
            </Link>
          </div>
        </section>
      </main>

      <PublicSiteFooter locale={effectiveLocale} currentRoute="use-cases" />
    </div>
  );
}
