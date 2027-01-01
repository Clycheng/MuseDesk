import { AnimatePresence, motion } from 'framer-motion';
import { Check, CheckCircle2, Copy, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type { ShowcaseScenario, ShowcaseTabId } from './showcaseData';
import { getShowcaseAccentClass, resolveShowcaseCopyLabel } from './showcaseState';

export interface ShowcaseStageCardProps {
  scenario: ShowcaseScenario;
  activeTab: ShowcaseTabId;
  isApproved: boolean;
  copiedId: ShowcaseTabId | null;
  onApprove: () => void;
  onReset: () => void;
  onCopyDeliverable: () => void;
}

export function ShowcaseStageCard({
  scenario, activeTab, isApproved, copiedId, onApprove, onReset, onCopyDeliverable,
}: ShowcaseStageCardProps) {
  return (
    <div className="rounded-[22px] p-3.5" style={{ background: 'var(--mood-block)' }}>
      <AnimatePresence mode="wait">
        <motion.div
          key={scenario.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={APPLE_SPRING}
          className="flex flex-col gap-2.5"
        >
          {scenario.messages.map((msg) =>
            msg.senderRole === 'user' ? (
              <div key={msg.id} className="flex flex-col items-end">
                <span className="mb-1 pr-1 text-[10.5px] font-semibold text-[var(--ink-2)]">{msg.author}</span>
                <div
                  className="max-w-[92%] rounded-2xl rounded-br-sm px-3.5 py-2.5 text-[12.5px] leading-relaxed font-medium text-white shadow-xs"
                  style={{ background: 'var(--mood-accent)' }}
                >
                  {msg.text}
                </div>
              </div>
            ) : (
              <div
                key={msg.id}
                className="rounded-2xl rounded-tl-sm p-3 text-[12.5px] leading-relaxed shadow-xs"
                style={{ background: 'var(--mood-surface)' }}
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                  <span className={`inline-flex items-center gap-1 text-[11.5px] font-bold ${getShowcaseAccentClass(msg.accent)}`}>
                    <Sparkles size={11} />
                    <span>{msg.author}</span>
                    {msg.roleTag && <span className="font-normal text-[var(--ink-2)]">· {msg.roleTag}</span>}
                  </span>
                  {msg.badge && (
                    <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {msg.badge}
                    </span>
                  )}
                </div>
                <p className="text-[var(--ink)]">{msg.text}</p>
              </div>
            ),
          )}

          <div
            className={`rounded-2xl border p-3 shadow-xs transition ${
              isApproved ? 'border-emerald-500/35 bg-emerald-500/8' : 'border-amber-500/40 bg-[var(--mood-surface)]'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-amber-600 dark:text-amber-400">
                  <ShieldCheck size={13} />
                  <span>{scenario.approval.title}</span>
                </div>
                <p className="mt-1 text-[12px] leading-snug text-[var(--ink-2)]">{scenario.approval.summary}</p>
              </div>

              {!isApproved ? (
                <button
                  type="button"
                  data-track="cta_showcase_approve"
                  onClick={onApprove}
                  className="tactile-pill inline-flex shrink-0 items-center gap-1.5 px-3.5 py-2 text-[12px] font-bold text-white shadow-sm"
                  style={{ background: 'var(--mood-accent)' }}
                >
                  <Check size={13} strokeWidth={2.8} />
                  <span>{scenario.approval.approveLabel}</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 size={12} />
                    <span>{scenario.approval.approvedBadge}</span>
                  </span>
                  <button
                    type="button"
                    onClick={onReset}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]"
                    style={{ background: 'var(--mood-block)' }}
                    aria-label="重置演示步骤"
                  >
                    <RotateCcw size={12} />
                  </button>
                </div>
              )}
            </div>
          </div>

          <AnimatePresence>
            {isApproved && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6 }}
                transition={APPLE_SPRING}
                data-testid="showcase-deliverable"
                className="rounded-2xl p-3 text-[12.5px] leading-relaxed shadow-sm ring-1 ring-emerald-500/35"
                style={{ background: 'var(--mood-surface)' }}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-bold text-emerald-600 dark:text-emerald-400">
                    {scenario.approval.resultAuthor} · 已产出可直接使用的终稿
                  </span>
                  <button
                    type="button"
                    onClick={onCopyDeliverable}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] transition hover:opacity-85"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {copiedId === activeTab ? <Check size={11} /> : <Copy size={11} />}
                    <span>{resolveShowcaseCopyLabel(copiedId, activeTab)}</span>
                  </button>
                </div>
                <p className="text-[var(--ink)]">{scenario.approval.resultText}</p>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
