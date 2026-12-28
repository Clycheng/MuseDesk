import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, CheckCircle2, Copy, FolderLock, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { SHOWCASE_SCENARIOS, type ShowcaseTabId } from './showcaseData';

const ACCENT_STYLES = {
  amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-sky-600 dark:text-sky-400',
  violet: 'text-violet-600 dark:text-violet-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
} as const;

export function AiTeamShowcase() {
  const [activeTab, setActiveTab] = useState<ShowcaseTabId>('business');
  const [approvedMap, setApprovedMap] = useState<Record<ShowcaseTabId, boolean>>({
    business: false,
    engineering: false,
  });
  const [copiedId, setCopiedId] = useState<ShowcaseTabId | null>(null);
  const [spaceNotice, setSpaceNotice] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const spaceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (spaceTimerRef.current !== null) window.clearTimeout(spaceTimerRef.current);
    };
  }, []);

  const scenario = SHOWCASE_SCENARIOS[activeTab];
  const isApproved = approvedMap[activeTab];

  const handleApprove = () => {
    setApprovedMap((prev) => ({ ...prev, [activeTab]: true }));
  };

  const handleReset = () => {
    setApprovedMap((prev) => ({ ...prev, [activeTab]: false }));
    setCopiedId(null);
  };

  const handleCopyDeliverable = async () => {
    const ok = await copyTextWithFallback(scenario.approval.resultText);
    if (!ok) return;
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopiedId(activeTab);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      copyTimerRef.current = null;
    }, 1800);
  };

  const handlePeekSiblingSpace = () => {
    if (spaceTimerRef.current !== null) window.clearTimeout(spaceTimerRef.current);
    setSpaceNotice(true);
    spaceTimerRef.current = window.setTimeout(() => {
      setSpaceNotice(false);
      spaceTimerRef.current = null;
    }, 2600);
  };

  return (
    <div
      data-testid="ai-team-showcase"
      className="tactile-card relative overflow-hidden rounded-[32px] bg-[var(--mood-surface)]/95 p-4.5 shadow-[0_34px_80px_-28px_rgba(0,0,0,0.22)] ring-1 ring-black/6 backdrop-blur-2xl sm:p-5 dark:ring-white/10"
    >
      {/* Top Window Chrome + Multi-Space Isolation Strip */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-white shadow-xs"
            style={{ background: 'var(--mood-accent)' }}
          >
            <FolderLock size={11} />
            <span>{scenario.activeSpace}</span>
          </span>
          <button
            type="button"
            onClick={handlePeekSiblingSpace}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[var(--ink-2)] transition hover:text-[var(--ink)]"
            style={{ background: 'var(--mood-block)' }}
            title={scenario.isolationHint}
          >
            <span>{scenario.siblingSpace}</span>
          </button>
        </div>
      </div>

      {spaceNotice && (
        <div className="mb-3 rounded-xl bg-emerald-500/10 px-3 py-1.5 text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
          {scenario.isolationHint}
        </div>
      )}

      {/* Dual-Tab Showcase Switcher (Default: Tab A Business & Content) */}
      <div
        role="tablist"
        aria-label="团队场景示例"
        className="mb-3.5 grid grid-cols-2 gap-1.5 rounded-2xl p-1"
        style={{ background: 'var(--mood-block)' }}
      >
        {(['business', 'engineering'] as const).map((tabKey) => {
          const item = SHOWCASE_SCENARIOS[tabKey];
          const active = activeTab === tabKey;
          return (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={active}
              data-track={item.tabTrackId}
              onClick={() => {
                setActiveTab(tabKey);
                setSpaceNotice(false);
              }}
              className={`relative rounded-xl px-2.5 py-2 text-[12.5px] font-semibold transition ${
                active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="showcase-tab-pill"
                  transition={APPLE_SPRING}
                  className="absolute inset-0 rounded-xl shadow-xs"
                  style={{ background: 'var(--mood-surface)' }}
                />
              )}
              <span className="relative z-10 block truncate">{item.tabLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Live 1:1 Interactive Group Thread Stage */}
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
                    <span
                      className={`inline-flex items-center gap-1 text-[11.5px] font-bold ${
                        msg.accent ? ACCENT_STYLES[msg.accent] : 'text-[var(--ink)]'
                      }`}
                    >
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

            {/* Human-in-the-Loop Approval Card */}
            <div
              className={`rounded-2xl border p-3 shadow-xs transition ${
                isApproved
                  ? 'border-emerald-500/35 bg-emerald-500/8'
                  : 'border-amber-500/40 bg-[var(--mood-surface)]'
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
                    onClick={handleApprove}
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
                      onClick={handleReset}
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

            {/* Step 4: Instant Copyable Deliverable Upon Approval */}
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
                      onClick={handleCopyDeliverable}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] transition hover:opacity-85"
                      style={{ background: 'var(--mood-block)' }}
                    >
                      {copiedId === activeTab ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedId === activeTab ? '已复制' : '一键复制'}</span>
                    </button>
                  </div>
                  <p className="text-[var(--ink)]">{scenario.approval.resultText}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
