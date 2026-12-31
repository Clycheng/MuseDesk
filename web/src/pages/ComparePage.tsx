import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicSiteFooter, PublicSiteTopbar } from '@/components/PublicSiteChrome';
import type { SeoLocale } from '@/content/seoRegistry';
import {
  COMPARE_COLUMNS,
  COMPARE_HONEST_FOOTNOTE,
  COMPARE_MATRIX_ROWS,
  DEEP_COMPARE_LINKS,
} from '@/features/compare/compareMatrixData';
import { CompareVisualCards } from '@/features/compare/CompareVisualCards';
import { useT } from '@/lib/i18n';

export interface ComparePageProps {
  locale?: SeoLocale;
}

export function ComparePage({ locale }: ComparePageProps = {}) {
  const { locale: storeLocale } = useT();
  const effectiveLocale: SeoLocale = locale ?? (storeLocale === 'zh-CN' ? 'zh-CN' : 'en');
  const isZh = effectiveLocale === 'zh-CN';
  const columns = COMPARE_COLUMNS[effectiveLocale];
  const deepLinks = DEEP_COMPARE_LINKS[effectiveLocale];

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = isZh ? 'MuseDesk 方案对比 · 实测对照表' : 'MuseDesk Comparison · Side-by-Side Matrix';
    document.documentElement.lang = effectiveLocale;
  }, [effectiveLocale, isZh]);

  const tx = (v: { zh: string; en: string }) => (isZh ? v.zh : v.en);

  return (
    <div
      data-testid="compare-page"
      data-seo-locale={effectiveLocale}
      className="min-h-screen bg-[var(--bg)] text-[var(--ink)] antialiased"
    >
      <PublicSiteTopbar locale={effectiveLocale} currentRoute="vs" />

      <main className="mx-auto max-w-[1120px] px-5 pt-12 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <section className="max-w-[66ch]">
          <h1 className="text-[clamp(30px,4.4vw,48px)] leading-[1.1] font-extrabold tracking-[-0.038em] text-[var(--ink)] [text-wrap:balance]">
            {isZh ? '5 个维度，直接对照怎么选' : 'Honest side-by-side comparison.'}
          </h1>
          <p className="mt-3 text-[15.5px] leading-relaxed text-[var(--ink-2)]">
            {isZh
              ? '只列 2026-12-30 实测核对的真实差异，如实写明对手优势与 MuseDesk 当前边界。'
              : 'Verified capabilities side by side—including where alternatives win today and where MuseDesk fits best.'}
          </p>
        </section>

        {/* Top 5x5 Verified Short-Word Matrix */}
        <section aria-label={isZh ? '5 行短词对照表' : '5-row comparison matrix'} data-testid="compare-matrix" className="mt-8">
          <div className="overflow-x-auto rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-xs">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--sep)] bg-[var(--sidebar)] text-xs font-bold text-[var(--ink-2)]">
                  {columns.map((col, idx) => (
                    <th
                      key={col}
                      className={`px-4 py-3.5 ${idx === 1 ? 'bg-[#0055E5]/8 text-[#0055E5]' : ''} ${idx > 0 ? 'text-center' : ''}`}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sep)]">
                {COMPARE_MATRIX_ROWS.map((row) => (
                  <tr key={row.id} data-testid={`compare-row-${row.id}`}>
                    <td className="px-4 py-3.5 font-semibold text-[var(--ink)]">{tx(row.need)}</td>
                    <td className="bg-[#0055E5]/6 px-4 py-3.5 text-center font-semibold text-[var(--ink)]">{tx(row.musedesk)}</td>
                    <td className="px-4 py-3.5 text-center text-[var(--ink-2)]">{tx(row.officialRc)}</td>
                    <td className="px-4 py-3.5 text-center text-[var(--ink-2)]">{tx(row.claudeSwap)}</td>
                    <td className="px-4 py-3.5 text-center text-[var(--ink-2)]">{tx(row.ccHaha)}</td>
                    <td className="px-4 py-3.5 text-center text-[var(--ink-2)]">{tx(row.amux)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p data-testid="compare-honest-footnote" className="mt-3 text-xs leading-relaxed text-[var(--ink-2)]">
            {COMPARE_HONEST_FOOTNOTE[effectiveLocale]}
          </p>
        </section>

        {/* Middle 2 Visual Side-by-Side Comparison Cards */}
        <CompareVisualCards locale={effectiveLocale} />

        {/* Bottom Deep Comparison Links (100% aligned with Wave 7V-1 manifest routes) */}
        <section data-testid="compare-deep-links" className="mt-10">
          <h2 className="text-lg font-bold text-[var(--ink)]">
            {isZh ? '深度实测对比与指南' : 'In-depth comparisons & guides'}
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {deepLinks.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                className="flex flex-col justify-between rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4 transition hover:border-[#0055E5]/60"
              >
                <div>
                  <div className="text-sm font-bold text-[var(--ink)]">{item.label}</div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{item.note}</p>
                </div>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#0055E5]">
                  <span>{isZh ? '查看详情' : 'Read comparison'}</span>
                  <ArrowRight size={12} />
                </span>
              </Link>
            ))}
          </div>
        </section>
      </main>

      <PublicSiteFooter locale={effectiveLocale} currentRoute="vs" />
    </div>
  );
}
