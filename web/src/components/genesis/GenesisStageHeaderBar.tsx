import { Check } from 'lucide-react';
import { useT } from '@/lib/i18n';

export interface GenesisStageTrack {
  key: string;
  label: string;
  done: boolean;
}

export interface MonotonicProgressRef {
  gid: string;
  value: number;
}

export function resolveNodeVersionLabel(nodeVersion: string | undefined, fallback: string): string {
  const clean = (nodeVersion || '').trim();
  if (!clean) return fallback;
  return clean.startsWith('v') ? clean : `v${clean}`;
}

export function advanceMonotonicProgress(
  prev: MonotonicProgressRef,
  gid: string,
  rawProgress: number,
  convergingStep: 0 | 1 | 2 | 3 | 4,
): { nextRef: MonotonicProgressRef; displayProgress: number } {
  const nextRef: MonotonicProgressRef =
    prev.gid !== gid ? { gid, value: rawProgress } : { gid, value: Math.max(prev.value, rawProgress) };
  return { nextRef, displayProgress: convergingStep >= 4 ? 100 : nextRef.value };
}

export interface GenesisStageHeaderBarProps {
  tracks: GenesisStageTrack[];
  activeTrackKey: string;
  isError: boolean;
  isMobile: boolean;
  cancelConfirmOpen: boolean;
  onMinimize: () => void;
  onRequestCancel: () => void;
  onDismissCancel: () => void;
  onConfirmCancel: () => void;
}

export function GenesisStageHeaderBar({
  tracks, activeTrackKey, isError, isMobile, cancelConfirmOpen,
  onMinimize, onRequestCancel, onDismissCancel, onConfirmCancel,
}: GenesisStageHeaderBarProps) {
  const { pick } = useT();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {tracks.map((tr, i) => {
            const active = tr.key === activeTrackKey && !isError;
            return (
              <div key={tr.key} className="flex items-center gap-1.5 text-xs">
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold ${
                    tr.done
                      ? 'bg-emerald-500 text-white'
                      : active
                        ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                        : 'bg-[var(--fill)] text-[var(--ink-3)]'
                  }`}
                >
                  {tr.done ? <Check size={11} strokeWidth={3} /> : i + 1}
                </span>
                <span
                  className={`${active ? 'inline' : 'hidden sm:inline'} truncate ${
                    active || tr.done ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]'
                  }`}
                >
                  {tr.label}
                </span>
                {i < tracks.length - 1 && <span className="h-px w-2.5 bg-[var(--sep)] sm:mx-0.5 sm:w-4" />}
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {!isError && (
            <button
              type="button"
              data-testid="genesis-bg-btn"
              onClick={onMinimize}
              className="inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
            >
              {isMobile ? pick('后台继续', 'Background') : pick('后台继续创生', 'Continue in Background')}
            </button>
          )}
          <button
            type="button"
            data-testid="genesis-cancel-btn"
            onClick={onRequestCancel}
            className="inline-flex h-8 items-center rounded-full bg-red-500/10 px-3 text-xs font-semibold whitespace-nowrap text-red-600 transition hover:bg-red-500/18 dark:text-red-400"
          >
            {isMobile ? pick('取消', 'Cancel') : pick('取消创生', 'Cancel')}
          </button>
        </div>
      </div>

      {cancelConfirmOpen && (
        <div className="rounded-2xl border border-amber-500/30 bg-[#fef3c7] p-4 text-xs text-[#92400e] dark:border-amber-400/25 dark:bg-[#2e2412] dark:text-[#fcd34d]">
          <div className="font-bold">{pick('取消本次创生？', 'Cancel creation?')}</div>
          <p className="mt-1 leading-relaxed">
            {pick(
              '取消后会立即停止本机分析并清理临时资料，不会创建多余员工或文件。',
              'Local analysis will stop immediately and temporary files will be cleaned up.',
            )}
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={onDismissCancel}
              className="h-8 rounded-full bg-black/8 px-3.5 font-semibold text-[#92400e] dark:bg-white/10 dark:text-[#fcd34d]"
            >
              {pick('继续创生', 'Keep Going')}
            </button>
            <button
              type="button"
              data-testid="genesis-confirm-cancel"
              onClick={onConfirmCancel}
              className="h-8 rounded-full bg-red-600 px-3.5 font-semibold text-white"
            >
              {pick('确认取消', 'Confirm Cancel')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
