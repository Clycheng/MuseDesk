import { Check, Laptop, Moon, Sparkles, Sun, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { DemoPrototypeSpec, DemoPrototypeVariant } from './demoTypes';

export interface DemoPrototypePreviewModalProps {
  open: boolean;
  spec: DemoPrototypeSpec | undefined;
  variant: DemoPrototypeVariant;
  onChangeVariant: (next: DemoPrototypeVariant) => void;
  onClose: () => void;
  pick: (zh: string, en: string) => string;
}

export function DemoPrototypePreviewModal({
  open,
  spec,
  variant,
  onChangeVariant,
  onClose,
  pick,
}: DemoPrototypePreviewModalProps) {
  if (!open || !spec) return null;
  const isDark = variant === 'dark_contrast';
  const isCompact = variant === 'compact_cta';

  return (
    <div
      data-testid="demo-prototype-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 backdrop-blur-sm sm:p-5"
    >
      <div className="flex max-h-[88dvh] w-full max-w-[740px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-2xl ring-1 ring-black/10 dark:ring-white/12">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Laptop size={16} className="text-[var(--accent)]" />
            <span className="text-sm font-bold text-[var(--ink)]">{pick('交互原型实时预览（安全纯组件渲染）', 'Interactive Prototype Preview (Safe React Sandbox)')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {([
              ['clean', pick('清爽浅色', 'Clean Light'), Sun],
              ['dark_contrast', pick('深色高对比', 'Dark Contrast'), Moon],
              ['compact_cta', pick('单主按钮版', 'Single CTA'), Sparkles],
            ] as const).map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                data-testid={`proto-variant-${v}`}
                onClick={() => onChangeVariant(v)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  variant === v
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <Icon size={11} />
                <span>{label}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={onClose}
              aria-label={pick('关闭', 'Close')}
              className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div
            data-variant={variant}
            className={`rounded-3xl border p-6 transition ${
              isDark
                ? 'border-zinc-700 bg-zinc-950 text-zinc-50'
                : 'border-[var(--sep)] bg-gradient-to-b from-slate-50 to-white text-slate-900'
            }`}
          >
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${
                isDark ? 'bg-blue-500/20 text-blue-300' : 'bg-blue-600/10 text-blue-700'
              }`}
            >
              <Sparkles size={11} />
              {spec.badge}
            </span>
            <h3 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">{spec.title}</h3>
            <p className={`mt-2 max-w-[52ch] text-sm leading-relaxed ${isDark ? 'text-zinc-300' : 'text-slate-600'}`}>
              {spec.subtitle}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Link
                to="/app"
                className="inline-flex h-10 items-center rounded-full bg-[#0071e3] px-5 text-xs font-semibold text-white shadow-sm hover:brightness-110"
              >
                {spec.primaryCta}
              </Link>
              {!isCompact && (
                <button
                  type="button"
                  onClick={onClose}
                  className={`inline-flex h-10 items-center rounded-full px-4 text-xs font-semibold ${
                    isDark ? 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700' : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                  }`}
                >
                  {spec.secondaryCta}
                </button>
              )}
            </div>

            <div className="mt-6 grid grid-cols-3 gap-2.5">
              {spec.metrics.map((m) => (
                <div
                  key={m.label}
                  className={`rounded-2xl p-3 ${isDark ? 'bg-zinc-900 ring-1 ring-white/10' : 'bg-white ring-1 ring-black/6'}`}
                >
                  <div className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>{m.label}</div>
                  <div className="mt-0.5 text-sm font-bold">{m.value}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--fill-2)] p-4">
            <div className="text-xs font-bold text-[var(--ink)]">{pick('毒舌评审验收清单', 'Design Critique Checklist')}</div>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
              {spec.checklist.map((item) => (
                <div key={item} className="flex items-center gap-1.5 text-xs text-[var(--ink-2)]">
                  <Check size={13} className="shrink-0 text-[#34c759]" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
