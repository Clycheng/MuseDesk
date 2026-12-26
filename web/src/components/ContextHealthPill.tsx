import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  Loader2,
  Lock,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { ContextHealth } from '@/types/musedesk';

export interface ContextHealthPillProps {
  health?: ContextHealth;
  onClick: () => void;
  onQuickHandoff?: () => void;
  handoffLoading?: boolean;
}

type HealthTone = 'emerald' | 'amber' | 'rose';

function getHealthTone(pct: number, softThreshold: number, hardThreshold: number): HealthTone {
  if (pct >= hardThreshold) return 'rose';
  if (pct >= softThreshold) return 'amber';
  return 'emerald';
}

const TONE_RING_COLOR: Record<HealthTone, string> = {
  emerald: '#10b981',
  amber: '#f59e0b',
  rose: '#f43f5e',
};

function MicroProgressRing({
  pct,
  color,
  size = 15,
  stroke = 2.2,
}: {
  pct: number;
  color: string;
  size?: number;
  stroke?: number;
}) {
  const safe = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - safe / 100);
  const h = size / 2;

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block">
        <circle
          cx={h}
          cy={h}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.16}
          strokeWidth={stroke}
        />
        <circle
          cx={h}
          cy={h}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={off}
          transform={`rotate(-90 ${h} ${h})`}
          style={{ transition: 'stroke-dashoffset 0.65s cubic-bezier(0.22,1,0.36,1)' }}
        />
      </svg>
    </span>
  );
}

export function ContextHealthPill({
  health,
  onClick,
  onQuickHandoff,
  handoffLoading = false,
}: ContextHealthPillProps) {
  const { pick } = useT();
  const pct = Math.max(0, Math.min(100, Math.round(health?.usedPercent ?? 0)));
  const softThreshold =
    health?.softThreshold && health.softThreshold > 0 ? Math.round(health.softThreshold) : 70;
  const rawHardThreshold =
    health?.hardThreshold && health.hardThreshold > 0 ? Math.round(health.hardThreshold) : 78;
  const hardThreshold = Math.max(rawHardThreshold, softThreshold + 1);
  const tone = getHealthTone(pct, softThreshold, hardThreshold);
  const nearThreshold = pct >= softThreshold;
  const lockedCount = health?.lockedCount ?? 0;
  const estimated = Boolean(health?.estimated);
  const showQuickAction = Boolean(onQuickHandoff) && (nearThreshold || handoffLoading);

  const tooltip =
    tone === 'rose'
      ? `对话容量快满了（${estimated ? '~' : ''}${pct}% ≥ ${hardThreshold}%），建议点击「整理」保留重点、新开一轮`
      : tone === 'amber'
        ? `对话容量偏高（${estimated ? '~' : ''}${pct}% / ${softThreshold}%），可点击查看对话记忆或一键整理`
        : `对话记忆与容量（已用 ${estimated ? '~' : ''}${pct}%${lockedCount > 0 ? ` · 已锁定 ${lockedCount} 条规则` : ''}）`;

  const containerToneClass =
    tone === 'rose'
      ? 'bg-rose-500/12 text-rose-700 ring-rose-500/30 hover:bg-rose-500/18 dark:bg-rose-500/16 dark:text-rose-300 dark:ring-rose-400/30'
      : tone === 'amber'
        ? 'bg-amber-500/12 text-amber-800 ring-amber-500/30 hover:bg-amber-500/18 dark:bg-amber-500/16 dark:text-amber-300 dark:ring-amber-400/30'
        : 'bg-[var(--fill)] text-[var(--ink)] ring-black/5 hover:bg-[var(--fill-strong)] dark:ring-white/10';

  return (
    <div
      className={`inline-flex h-8 shrink-0 items-center rounded-full whitespace-nowrap ring-1 transition ${containerToneClass}`}
      title={tooltip}
    >
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex h-full shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold tracking-tight whitespace-nowrap transition active:scale-[0.98] ${
          showQuickAction ? 'pr-2' : ''
        }`}
        aria-label={tooltip}
      >
        <span className="relative inline-flex shrink-0 items-center justify-center">
          {nearThreshold && !handoffLoading && (
            <span
              className={`pointer-events-none absolute -inset-0.5 rounded-full opacity-45 animate-ping ${
                tone === 'rose' ? 'bg-rose-500' : 'bg-amber-500'
              }`}
              style={{ animationDuration: '2.4s' }}
            />
          )}
          {handoffLoading ? (
            <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
          ) : (
            <MicroProgressRing pct={pct} color={TONE_RING_COLOR[tone]} size={15} stroke={2.3} />
          )}
        </span>

        <span className="tabular-nums leading-none">
          {estimated && <span className="mr-0.5 opacity-60">~</span>}
          {pct}%
        </span>

        {lockedCount > 0 && (
          <>
            <span className="hidden h-3 w-px bg-current opacity-15 sm:inline-block" aria-hidden="true" />
            <span
              className="hidden items-center gap-0.5 text-[11px] font-semibold text-rose-600 sm:inline-flex dark:text-rose-400"
              title={`已锁定 ${lockedCount} 条必须遵守的规则`}
              aria-label={`已锁定 ${lockedCount} 条必须遵守的规则`}
            >
              <Lock size={10} strokeWidth={2.4} className="shrink-0" />
              <span className="tabular-nums">{lockedCount}</span>
            </span>
          </>
        )}
      </button>

      {showQuickAction && onQuickHandoff && (
        <button
          type="button"
          disabled={handoffLoading}
          onClick={onQuickHandoff}
          title={pick('保留重点，新开一轮：带走关键记忆并清空旧对话容量', 'Keep key memory in a fresh conversation')}
          aria-label={pick('保留重点，新开一轮', 'Keep memory & start fresh')}
          className={`mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center gap-1 rounded-full px-0 text-[10.5px] font-semibold whitespace-nowrap transition active:scale-95 disabled:opacity-50 xl:w-auto xl:px-2 ${
            tone === 'rose'
              ? 'bg-rose-500 text-white hover:bg-rose-600'
              : 'bg-amber-500 text-white hover:bg-amber-600'
          }`}
        >
          {handoffLoading ? (
            <Loader2 size={10} className="shrink-0 animate-spin" />
          ) : (
            <Zap size={10} className="shrink-0 fill-current" />
          )}
          <span className="hidden xl:inline">{pick('整理', 'Refresh')}</span>
        </button>
      )}
    </div>
  );
}

const HANDOFF_MARKER = '[[MUSEDESK_HANDOFF]]';
const RESCUE_MARKER = '[[MUSEDESK_RESCUE]]';

export function isHandoffDividerMessage(text?: string): boolean {
  if (!text) return false;
  const trimmed = text.trimStart();
  return trimmed.startsWith(HANDOFF_MARKER) || trimmed.startsWith(RESCUE_MARKER);
}

interface ParsedHandoffPayload {
  kind: 'handoff' | 'rescue';
  fromEpoch?: number;
  toEpoch?: number;
  beforePercent?: number;
  afterPercent?: number;
  engine?: string;
  reason?: string;
  carriedTotal?: number;
  counts: {
    constraint: number;
    decision: number;
    dead_end: number;
    working_set: number;
    fact: number;
    cursor: number;
  };
  summaryText: string;
  rawFallback?: string;
}

function toOptionalNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function parseHandoffMessage(text: string): ParsedHandoffPayload {
  const trimmed = text.trim();
  const isRescue = trimmed.startsWith(RESCUE_MARKER);
  const marker = isRescue ? RESCUE_MARKER : trimmed.startsWith(HANDOFF_MARKER) ? HANDOFF_MARKER : '';
  const body = marker ? trimmed.slice(marker.length).trim() : trimmed;

  const emptyCounts = {
    constraint: 0,
    decision: 0,
    dead_end: 0,
    working_set: 0,
    fact: 0,
    cursor: 0,
  };

  if (!body) {
    return {
      kind: isRescue ? 'rescue' : 'handoff',
      counts: emptyCounts,
      summaryText: '',
    };
  }

  try {
    const data = JSON.parse(body) as Record<string, unknown>;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const countsObj =
        data.counts && typeof data.counts === 'object' && !Array.isArray(data.counts)
          ? (data.counts as Record<string, unknown>)
          : {};

      const counts = {
        constraint:
          toOptionalNum(countsObj.constraint) ??
          toOptionalNum(data.constraintCount) ??
          toOptionalNum(data.constraints) ??
          toOptionalNum(data.lockedCount) ??
          0,
        decision:
          toOptionalNum(countsObj.decision) ??
          toOptionalNum(data.decisionCount) ??
          toOptionalNum(data.decisions) ??
          0,
        dead_end:
          toOptionalNum(countsObj.dead_end) ??
          toOptionalNum(countsObj.deadEnd) ??
          toOptionalNum(data.deadEndCount) ??
          toOptionalNum(data.deadEnds) ??
          0,
        working_set:
          toOptionalNum(countsObj.working_set) ??
          toOptionalNum(countsObj.workingSet) ??
          toOptionalNum(data.workingSetCount) ??
          toOptionalNum(data.hotFiles) ??
          toOptionalNum(data.files) ??
          0,
        fact: toOptionalNum(countsObj.fact) ?? toOptionalNum(data.factCount) ?? 0,
        cursor: toOptionalNum(countsObj.cursor) ?? toOptionalNum(data.cursorCount) ?? 0,
      };

      const toEpoch =
        toOptionalNum(data.toEpoch) ??
        toOptionalNum(data.epochNum) ??
        toOptionalNum(data.newEpoch) ??
        toOptionalNum(data.epoch);
      const fromEpoch =
        toOptionalNum(data.fromEpoch) ??
        toOptionalNum(data.prevEpoch) ??
        toOptionalNum(data.oldEpoch) ??
        (toEpoch !== undefined && toEpoch > 1 ? toEpoch - 1 : undefined);

      const beforePercent =
        toOptionalNum(data.beforePercent) ??
        toOptionalNum(data.fromPercent) ??
        toOptionalNum(data.prevPercent) ??
        toOptionalNum(data.contextPercentBefore) ??
        toOptionalNum(data.contextPercent);
      const afterPercent =
        toOptionalNum(data.afterPercent) ??
        toOptionalNum(data.toPercent) ??
        toOptionalNum(data.newPercent) ??
        toOptionalNum(data.contextPercentAfter);

      const carriedTotal =
        toOptionalNum(data.carriedCount) ??
        toOptionalNum(data.totalCarried) ??
        counts.constraint +
          counts.decision +
          counts.dead_end +
          counts.working_set +
          counts.fact +
          counts.cursor;

      let summaryText = '';
      if (typeof data.summaryText === 'string') summaryText = data.summaryText;
      else if (typeof data.summary === 'string') summaryText = data.summary;
      else if (typeof data.brief === 'string') summaryText = data.brief;
      else if (typeof data.message === 'string') summaryText = data.message;
      else if (Array.isArray(data.items)) {
        summaryText = data.items
          .map((item) => {
            if (typeof item === 'string') return `• ${item}`;
            if (item && typeof item === 'object' && 'content' in item) {
              return `• ${String((item as { content?: unknown }).content ?? '')}`;
            }
            return '';
          })
          .filter(Boolean)
          .join('\n');
      }

      return {
        kind: isRescue ? 'rescue' : 'handoff',
        fromEpoch,
        toEpoch,
        beforePercent,
        afterPercent,
        engine: typeof data.engine === 'string' ? data.engine : undefined,
        reason: typeof data.reason === 'string' ? data.reason : undefined,
        carriedTotal: carriedTotal || undefined,
        counts,
        summaryText: summaryText.trim(),
      };
    }
  } catch {
    // Graceful plain-text fallback
  }

  return {
    kind: isRescue ? 'rescue' : 'handoff',
    counts: emptyCounts,
    summaryText: body,
    rawFallback: body,
  };
}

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
                <ChevronDown
                  size={12}
                  className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                />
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
