import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { FolderLock } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { SHOWCASE_SCENARIOS, type ShowcaseTabId } from './showcaseData';
import {
  approveShowcaseTab,
  getActiveShowcaseView,
  INITIAL_APPROVED_MAP,
  resetShowcaseTab,
  SHOWCASE_COPY_RESET_MS,
  SHOWCASE_SPACE_NOTICE_MS,
  SHOWCASE_TAB_ORDER,
} from './showcaseState';
import { ShowcaseStageCard } from './ShowcaseStageCard';

export function AiTeamShowcase() {
  const [activeTab, setActiveTab] = useState<ShowcaseTabId>('business');
  const [approvedMap, setApprovedMap] = useState<Record<ShowcaseTabId, boolean>>(INITIAL_APPROVED_MAP);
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

  const { scenario, isApproved } = getActiveShowcaseView(activeTab, approvedMap);

  const handleApprove = () => {
    setApprovedMap((prev) => approveShowcaseTab(prev, activeTab));
  };

  const handleReset = () => {
    setApprovedMap((prev) => resetShowcaseTab(prev, activeTab));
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
    }, SHOWCASE_COPY_RESET_MS);
  };

  const handlePeekSiblingSpace = () => {
    if (spaceTimerRef.current !== null) window.clearTimeout(spaceTimerRef.current);
    setSpaceNotice(true);
    spaceTimerRef.current = window.setTimeout(() => {
      setSpaceNotice(false);
      spaceTimerRef.current = null;
    }, SHOWCASE_SPACE_NOTICE_MS);
  };

  return (
    <div
      data-testid="ai-team-showcase"
      className="tactile-card relative overflow-hidden rounded-[32px] bg-[var(--mood-surface)]/95 p-4.5 shadow-[0_34px_80px_-28px_rgba(0,0,0,0.22)] ring-1 ring-black/6 backdrop-blur-2xl sm:p-5 dark:ring-white/10"
    >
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

      <div
        role="tablist"
        aria-label="团队场景示例"
        className="mb-3.5 grid grid-cols-2 gap-1.5 rounded-2xl p-1"
        style={{ background: 'var(--mood-block)' }}
      >
        {SHOWCASE_TAB_ORDER.map((tabKey) => {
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

      <ShowcaseStageCard
        scenario={scenario}
        activeTab={activeTab}
        isApproved={isApproved}
        copiedId={copiedId}
        onApprove={handleApprove}
        onReset={handleReset}
        onCopyDeliverable={handleCopyDeliverable}
      />
    </div>
  );
}
