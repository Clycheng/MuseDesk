import { Check, Copy, Smartphone, Terminal } from 'lucide-react';
import { EnginePill } from '@/components/Avatar';
import type { SeoLocale } from '@/content/seoRegistry';
import { HERO_ENGINE_INFO } from '@/features/landing/landingStageData';

export function CompareVisualCards({ locale }: { locale: SeoLocale }) {
  const isZh = locale === 'zh-CN';

  return (
    <section aria-label={isZh ? '真画面对比' : 'Visual side-by-side comparison'} className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-2">
      {/* Compare A: Handoff */}
      <article
        data-testid="compare-visual-handoff"
        className="overflow-hidden rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-xs"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--sep)] bg-[#14161f] p-3.5 text-slate-200">
            <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-rose-400">
              <Terminal size={12} />
              <span>5h limit reached</span>
            </div>
            <div className="my-3 space-y-1 font-mono text-[10.5px] text-slate-400">
              <div className="flex items-center gap-1 text-slate-300">
                <Copy size={10} />
                <span>pbcopy &lt; session.log</span>
              </div>
              <div># paste 400 lines…</div>
            </div>
            <span className="text-[11.5px] font-semibold text-slate-200">
              {isZh ? '限流后翻终端复制重讲' : 'Copy logs & re-explain'}
            </span>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-[#0055E5]/45 bg-[#0055E5]/6 p-3.5">
            <div className="flex items-center justify-between gap-1">
              <EnginePill engine="Codex" info={HERO_ENGINE_INFO.Codex} />
              <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                {isZh ? '已同步' : 'Synced'}
              </span>
            </div>
            <div className="my-3 rounded-xl border border-emerald-500/30 bg-[var(--surface-solid)] px-2.5 py-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <span className="inline-flex items-center gap-1">
                <Check size={11} />
                <span>{isZh ? '原对话继续改码' : 'Continues same thread'}</span>
              </span>
            </div>
            <span className="text-[11.5px] font-semibold text-[var(--ink)]">
              {isZh ? '同对话切 Codex 接着改' : 'Switch to Codex mid-thread'}
            </span>
          </div>
        </div>
      </article>

      {/* Compare B: Mobile */}
      <article
        data-testid="compare-visual-mobile"
        className="overflow-hidden rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-xs"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--sep)] bg-[#14161f] p-3.5 text-slate-200">
            <div className="font-mono text-[10px] text-amber-400">ssh dev@mac · tmux [0]</div>
            <div className="my-3 space-y-1 font-mono text-[9.5px] leading-tight text-slate-400">
              <div>connection reset by peer</div>
              <div className="flex gap-1 pt-1">
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">Ctrl</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">Esc</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">Tab</span>
              </div>
            </div>
            <span className="text-[11.5px] font-semibold text-slate-200">
              {isZh ? '小屏敲 SSH 易断联' : 'Tiny SSH keys on mobile'}
            </span>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-[#0055E5]/45 bg-[#0055E5]/6 p-3.5">
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ink)]">
              <Smartphone size={12} className="text-[#0055E5]" />
              <span>auth.ts</span>
            </div>
            <div className="my-2.5 space-y-1.5">
              <div className="rounded-lg bg-[#0f172a] px-2 py-1.5 font-mono text-[10px]">
                <div className="text-rose-400">- retry(0)</div>
                <div className="text-emerald-400">+ retry(3)</div>
              </div>
              <div className="inline-flex w-full items-center justify-center gap-1 rounded-full bg-emerald-600 py-1 text-[10.5px] font-semibold text-white">
                <Check size={11} />
                <span>{isZh ? '确认' : 'Approve'}</span>
              </div>
            </div>
            <span className="text-[11.5px] font-semibold text-[var(--ink)]">
              {isZh ? '看清改动，点一下确认' : 'Inspect diff, tap Approve'}
            </span>
          </div>
        </div>
      </article>
    </section>
  );
}
