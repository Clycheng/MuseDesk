import { Loader2, Lock, Zap } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { ContextHealth } from '@/types/musedesk';

export { HandoffDividerCard, type HandoffDividerCardProps } from './HandoffDividerCard';
export { isHandoffDividerMessage } from './handoffDividerParser';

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
