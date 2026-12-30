import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Cog,
  FilePenLine,
  FileSearch,
  Globe,
  Layers,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import type { WorkLogEntry } from '@musedesk/core';
import {
  translateWorkLogStep,
  type AggregatedWorkLogStage,
  type WorkLogStageKey,
} from '@/lib/uiMode';
import type { PickFn } from './WorkLogGeekStepsList';

const STAGE_ICON_MAP = {
  read: FileSearch,
  edit: FilePenLine,
  automate: Cog,
  web: Globe,
  skill: Sparkles,
  relay: Send,
  admin_read: Users,
  admin_plan: ShieldCheck,
  general: Layers,
} as const;

export function StageIcon({ stageKey }: { stageKey: WorkLogStageKey }) {
  const Icon = STAGE_ICON_MAP[stageKey] ?? Layers;
  return <Icon size={12} className="shrink-0 text-[var(--ink-3)]" />;
}

export interface SimpleWorkLogViewProps {
  entries: WorkLogEntry[];
  aggregatedStages: AggregatedWorkLogStage[];
  hasRunning: boolean;
  failedCount: number;
  expanded: boolean;
  pick: PickFn;
  onToggleExpand: () => void;
  onSwitchToGeek?: () => void;
}

export function SimpleWorkLogView({
  entries,
  aggregatedStages,
  hasRunning,
  failedCount,
  expanded,
  pick,
  onToggleExpand,
  onSwitchToGeek,
}: SimpleWorkLogViewProps) {
  const activeEntry = [...entries].reverse().find((e) => e.status === 'running') ?? entries[entries.length - 1];
  const currentStage = activeEntry ? translateWorkLogStep(activeEntry) : null;
  const simpleHeaderText =
    entries.length === 0
      ? hasRunning
        ? pick('正在整理思路…', 'Thinking through your request…')
        : pick('已整理思路', 'Finished thinking')
      : hasRunning
        ? pick(`正在${currentStage?.labelZh ?? '处理任务步骤'}…`, `${currentStage?.labelEn ?? 'Working on task'}…`)
        : failedCount > 0
          ? pick(`处理完成 · 有 ${failedCount} 步遇到异常`, `Done · ${failedCount} step(s) had issues`)
          : pick(
              `已处理完成 · 共 ${entries.length} 项操作`,
              entries.length === 1 ? 'Done · 1 action' : `Done · ${entries.length} actions`,
            );

  return (
    <div
      data-worklog-mode="simple"
      className="w-full max-w-[min(620px,85vw)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]/85 shadow-2xs backdrop-blur-xl"
    >
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-[var(--fill-2)]/70"
      >
        {hasRunning ? (
          <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
        ) : failedCount > 0 ? (
          <AlertCircle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#34c759]/15 text-[#34c759]">
            <Check size={10} strokeWidth={3} />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">{simpleHeaderText}</span>
        {hasRunning && entries.length > 0 && (
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--ink-3)]">
            {pick(`第 ${entries.length} 步`, `Step ${entries.length}`)}
          </span>
        )}
        <ChevronDown
          size={13}
          className={`shrink-0 text-[var(--ink-3)] transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="overflow-hidden border-t border-[var(--sep)] bg-[var(--fill-2)]/40"
          >
            <div className="max-h-60 space-y-1.5 overflow-y-auto px-3 py-2.5">
              {entries.length === 0 ? (
                <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                  {pick('当前为简洁模式，已隐藏原始思考日志。', 'Raw thinking logs are hidden in Simple mode.')}
                </p>
              ) : (
                aggregatedStages.map((item) => (
                  <div key={item.id} className="flex items-center gap-2 rounded-xl px-1.5 py-1 text-xs">
                    <span className="shrink-0">
                      {item.status === 'running' ? (
                        <Loader2 size={12} className="animate-spin text-[var(--accent)]" />
                      ) : item.status === 'failed' ? (
                        <AlertCircle size={12} className="text-amber-600 dark:text-amber-400" />
                      ) : (
                        <Check size={12} strokeWidth={2.8} className="text-[#34c759]" />
                      )}
                    </span>
                    <StageIcon stageKey={item.stage.key} />
                    <span className={`min-w-0 flex-1 truncate text-xs ${item.status === 'running' ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}>
                      {pick(item.stage.labelZh, item.stage.labelEn)}
                    </span>
                    {item.count > 1 && (
                      <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--ink-3)]">×{item.count}</span>
                    )}
                    {item.status === 'failed' && (
                      <span className="shrink-0 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                        {pick('遇到异常', 'Issue')}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
            {onSwitchToGeek && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)] bg-[var(--surface-solid)]/65 px-3 py-2 text-[11.5px]">
                <span className="text-[var(--ink-3)]">{pick('需要查看底层命令？', 'Need raw commands?')}</span>
                <button
                  type="button"
                  onClick={onSwitchToGeek}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full px-2 font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                >
                  <span>{pick('切换到极客模式', 'Switch to Geek mode')}</span>
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
