import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ShieldAlert, Sparkles, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { parseHandoffMessage } from './handoffDividerParser';

export interface HandoffDividerCardProps {
  text: string;
  uiMode?: UIMode;
  onOpenMemory?: () => void;
}

export function HandoffDividerCard({ text, uiMode = 'geek', onOpenMemory }: HandoffDividerCardProps) {
  const { pick } = useT();
  const [expanded, setExpanded] = useState(false);
  const parsed = useMemo(() => parseHandoffMessage(text), [text]);
  const isRescue = parsed.kind === 'rescue';

  if (uiMode === 'simple') {
    return (
      <div className="my-2 flex w-full justify-center px-2">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs text-[var(--ink-2)]">
          <Sparkles size={12} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
          <span>{pick('已为你整理上下文，继续对话即可', 'Context organized — feel free to keep chatting')}</span>
        </div>
      </div>
    );
  }

  const countPills: Array<{ key: string; label: string; count: number; dotClass: string }> = [
    { key: 'constraint', label: '必须遵守', count: parsed.counts.constraint, dotClass: 'bg-rose-500' },
    { key: 'decision', label: '已定方案', count: parsed.counts.decision, dotClass: 'bg-sky-500' },
    { key: 'dead_end', label: '踩过的坑', count: parsed.counts.dead_end, dotClass: 'bg-amber-500' },
    { key: 'working_set', label: '相关文件', count: parsed.counts.working_set, dotClass: 'bg-indigo-500' },
  ].filter((c) => c.count > 0);

  const hasEpoch = parsed.toEpoch !== undefined || parsed.fromEpoch !== undefined;
  const epochLabel =
    parsed.fromEpoch !== undefined && parsed.toEpoch !== undefined
      ? `第 ${parsed.fromEpoch} 轮 → 第 ${parsed.toEpoch} 轮`
      : parsed.toEpoch !== undefined
        ? `第 ${parsed.toEpoch} 轮`
        : parsed.fromEpoch !== undefined
          ? `第 ${parsed.fromEpoch} 轮`
          : null;

  const contextDropLabel =
    parsed.beforePercent !== undefined && parsed.afterPercent !== undefined
      ? `${Math.round(parsed.beforePercent)}% → ${Math.round(parsed.afterPercent)}%`
      : parsed.beforePercent !== undefined
        ? `${Math.round(parsed.beforePercent)}%`
        : parsed.afterPercent !== undefined
          ? `${Math.round(parsed.afterPercent)}%`
          : null;

  const hasPreview = Boolean(parsed.summaryText);

  return (
    <div className="my-3 flex w-full justify-center px-2">
      <div className="w-full max-w-[min(600px,92vw)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]/90 shadow-2xs backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
          {/* Icon & Title */}
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                isRescue
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  : 'bg-[var(--accent-soft)] text-[var(--accent)]'
              }`}
            >
              {isRescue ? <ShieldAlert size={13} /> : <Zap size={13} />}
            </span>
            <span className="text-xs font-semibold tracking-tight text-[var(--ink)]">
              {isRescue ? '防失忆保护 · 已自动保留重点' : '已整理记忆 · 开启新一轮对话'}
            </span>
          </div>

          {/* Epoch Transition Badge */}
          {epochLabel && (
            <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink)]">
              {epochLabel}
            </span>
          )}

          {/* Context Drop Badge */}
          {contextDropLabel && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400">
              <span>{contextDropLabel}</span>
            </span>
          )}

          <span className="flex-1" />

          {/* Actions */}
          <div className="flex items-center gap-1">
            {onOpenMemory && (
              <button
                type="button"
                onClick={onOpenMemory}
                className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                <Sparkles size={10} />
                <span>记忆</span>
              </button>
            )}
            {hasPreview && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                aria-expanded={expanded}
              >
                <span>{expanded ? '收起摘要' : '查看摘要'}</span>
                <ChevronDown size={12} className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Carried Counts Strip */}
        {(countPills.length > 0 || (parsed.carriedTotal !== undefined && parsed.carriedTotal > 0)) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--sep)]/70 bg-[var(--fill-2)]/55 px-3.5 py-2">
            <span className="text-[11px] text-[var(--ink-3)]">已自动保留</span>
            {countPills.length > 0 ? (
              countPills.map((c) => (
                <span
                  key={c.key}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] ring-1 ring-black/5 dark:ring-white/8"
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${c.dotClass}`} />
                  <span>
                    {c.count} {c.label}
                  </span>
                </span>
              ))
            ) : (
              <span className="inline-flex items-center rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] ring-1 ring-black/5 dark:ring-white/8">
                {parsed.carriedTotal} 条重点记忆
              </span>
            )}
            {!hasEpoch && parsed.engine && (
              <span className="ml-auto font-mono text-[10.5px] text-[var(--ink-3)]">{parsed.engine}</span>
            )}
          </div>
        )}

        {/* Expandable Summary Preview */}
        <AnimatePresence initial={false}>
          {expanded && hasPreview && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="overflow-hidden border-t border-[var(--sep)] bg-[var(--fill-2)]/40"
            >
              <div className="max-h-56 overflow-y-auto px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--ink-2)]">
                {parsed.summaryText}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
