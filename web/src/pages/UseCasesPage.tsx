import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PublicSiteFooter, PublicSiteTopbar } from '@/components/PublicSiteChrome';
import type { SeoLocale } from '@/content/seoRegistry';
import {
  filterUseCaseStages,
  type StageCategory,
  USE_CASE_CATEGORIES,
} from '@/features/useCases/useCasesStageData';
import { UseCasesVisualStage } from '@/features/useCases/UseCasesVisualStage';
import { useT } from '@/lib/i18n';

export interface UseCasesPageProps {
  locale?: SeoLocale;
}

export function UseCasesPage({ locale }: UseCasesPageProps = {}) {
  const { locale: storeLocale } = useT();
  const effectiveLocale: SeoLocale = locale ?? (storeLocale === 'zh-CN' ? 'zh-CN' : 'en');
  const isZh = effectiveLocale === 'zh-CN';
  const [category, setCategory] = useState<StageCategory>('all');
  const visibleStages = filterUseCaseStages(category);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = isZh ? '9 大核心特性与使用场景 · MuseDesk' : '9 Core Capabilities & Use Cases · MuseDesk';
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
        <section className="max-w-[66ch]">
          <h1 className="text-[clamp(30px,4.4vw,48px)] leading-[1.1] font-extrabold tracking-[-0.038em] text-[var(--ink)] [text-wrap:balance]">
            {isZh ? '9 大核心特性，直接看日常怎么用' : '9 core capabilities, mapped to daily work.'}
          </h1>
          <p className="mt-3 text-[15.5px] leading-relaxed text-[var(--ink-2)]">
            {isZh
              ? '按场景分类点选，看每项能力怎么把重复工作交给 AI 团队跑完。'
              : 'Filter by category and step through how each capability runs real workflows locally.'}
          </p>
        </section>

        <div
          role="group"
          aria-label={isZh ? '按场景分类筛选' : 'Filter capabilities by category'}
          data-testid="use-cases-category-filter"
          className="mt-7 flex flex-wrap items-center gap-2"
        >
          {USE_CASE_CATEGORIES.map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-testid={`use-cases-filter-${item.id}`}
                onClick={() => setCategory(item.id)}
                className={`inline-flex h-9 items-center rounded-full border px-4 text-xs font-semibold transition ${
                  active
                    ? 'border-[#0055E5] bg-[#0055E5] text-white'
                    : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)] hover:border-[var(--ink-3)] hover:text-[var(--ink)]'
                }`}
              >
                {isZh ? item.label.zh : item.label.en}
              </button>
            );
          })}
        </div>

        <div className="mt-8 space-y-8">
          {visibleStages.map((stage) => (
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
              {isZh
                ? '源码公开（PolyForm NC 1.0）· 个人免费 · 代码和记录留本机'
                : 'Source-available (PolyForm NC 1.0) · Free for personal use · Code stays local'}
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
