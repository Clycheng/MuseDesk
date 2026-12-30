import { Loader2, Plus, ShieldCheck, Zap } from 'lucide-react';
import { formatTokenCount, QUICK_ADD_SLOTS, SLOT_META } from '@/components/memoryDrawerHelpers';
import type { ContextHealth, MemorySlot } from '@/types/musedesk';

export function MemoryHealthPanel({
  threadId,
  health,
  handoffLoading,
  quickSlot,
  draft,
  onChangeQuickSlot,
  onChangeDraft,
  onQuickAdd,
  onHandoff,
  onToggleAutoHandoff,
}: {
  threadId: string | null;
  health?: ContextHealth;
  handoffLoading: boolean;
  quickSlot: MemorySlot;
  draft: string;
  onChangeQuickSlot: (slot: MemorySlot) => void;
  onChangeDraft: (val: string) => void;
  onQuickAdd: () => void;
  onHandoff: () => void;
  onToggleAutoHandoff: (enabled: boolean) => void;
}) {
  const usedPercent = Math.max(0, Math.min(100, Math.round(health?.usedPercent ?? 0)));
  const contextTokens = health?.contextTokens ?? 0;
  const contextWindow = health?.contextWindow ?? 200_000;
  const epochNum = health?.epochNum ?? 1;
  const autoHandoff = health?.autoHandoff ?? true;
  const softThreshold = health?.softThreshold && health.softThreshold > 0 ? Math.round(health.softThreshold) : 70;
  const rawHardThreshold = health?.hardThreshold && health.hardThreshold > 0 ? Math.round(health.hardThreshold) : 78;
  const hardThreshold = Math.max(rawHardThreshold, softThreshold + 1);
  const compactionRescues = health?.compactionRescues ?? 0;

  const barColorClass =
    usedPercent >= hardThreshold ? 'bg-rose-500' : usedPercent >= softThreshold ? 'bg-amber-500' : 'bg-emerald-500';
  const pctTextClass =
    usedPercent >= hardThreshold
      ? 'text-rose-600 dark:text-rose-400'
      : usedPercent >= softThreshold
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  return (
    <>
      <div data-testid="memory-health-panel" className="rounded-2xl bg-[var(--fill-2)] p-4 ring-1 ring-black/4 dark:ring-white/8">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--ink)]">对话容量</span>
            <span
              data-testid="memory-epoch-badge"
              className="inline-flex items-center rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/10"
            >
              第 {epochNum} 轮
            </span>
            {compactionRescues > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck size={11} />
                已保护 {compactionRescues} 次
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span data-testid="memory-pct-text" className={`text-sm font-bold ${pctTextClass}`}>
              {health?.estimated ? '~' : ''}
              {usedPercent}%
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              {formatTokenCount(contextTokens)} / {formatTokenCount(contextWindow)}
            </span>
          </div>
        </div>

        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--fill)]">
          <div
            className={`h-full rounded-full transition-all duration-500 ${barColorClass}`}
            style={{ width: `${Math.max(usedPercent, usedPercent > 0 ? 3 : 0)}%` }}
          />
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            data-testid="memory-handoff-btn"
            disabled={!threadId || handoffLoading}
            onClick={onHandoff}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition hover:brightness-105 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {handoffLoading ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} className="fill-current" />}
            <span>{handoffLoading ? '正在整理并开启新一轮…' : '保留重点，新开一轮'}</span>
          </button>

          <label className="inline-flex cursor-pointer items-center gap-2 select-none">
            <span className="text-[11.5px] font-medium text-[var(--ink-2)]">满 {hardThreshold}% 自动整理</span>
            <button
              type="button"
              role="switch"
              data-testid="memory-auto-handoff-switch"
              aria-checked={autoHandoff}
              disabled={!threadId}
              onClick={() => onToggleAutoHandoff(!autoHandoff)}
              className={`relative inline-flex h-5.5 w-9.5 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-45 ${
                autoHandoff ? 'bg-[#34c759]' : 'bg-[var(--fill-strong)]'
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                  autoHandoff ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </label>
        </div>
      </div>

      <div className="space-y-2 rounded-2xl bg-[var(--fill-2)]/70 p-3 ring-1 ring-black/4 dark:ring-white/6">
        <div className="flex flex-wrap items-center gap-1">
          {QUICK_ADD_SLOTS.map((slot) => {
            const meta = SLOT_META[slot];
            const active = quickSlot === slot;
            return (
              <button
                key={slot}
                type="button"
                data-testid={`memory-quick-slot-${slot}`}
                onClick={() => onChangeQuickSlot(slot)}
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${
                  active
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs ring-1 ring-black/8 dark:ring-white/12'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span>{meta.emoji}</span>
                <span>{meta.label}</span>
              </button>
            );
          })}
        </div>

        <form
          data-testid="memory-quick-form"
          onSubmit={(e) => {
            e.preventDefault();
            onQuickAdd();
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            data-testid="memory-quick-input"
            value={draft}
            onChange={(e) => onChangeDraft(e.target.value)}
            disabled={!threadId}
            placeholder={SLOT_META[quickSlot].placeholder}
            className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] outline-none ring-1 ring-black/6 transition focus:ring-2 focus:ring-[var(--accent)] disabled:opacity-50 dark:ring-white/10"
          />
          <button
            type="submit"
            data-testid="memory-quick-submit"
            disabled={!threadId || !draft.trim()}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-105 active:scale-[0.98] disabled:opacity-40"
          >
            <Plus size={14} />
            <span>添加</span>
          </button>
        </form>
      </div>
    </>
  );
}
