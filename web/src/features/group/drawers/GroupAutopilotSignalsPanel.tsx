import { Activity, ChevronDown, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { ThreadAutopilotState } from '@/types/musedesk';

export function isCriticalAutopilotSignal(signal: string): boolean {
  return /^\[critical\]/i.test(signal.trim());
}

export interface GroupAutopilotSignalsPanelProps {
  autopilot: ThreadAutopilotState;
  hostOffline: boolean;
  onPreviewSignals?: () => boolean | void;
  defaultExpanded?: boolean;
}

export function GroupAutopilotSignalsPanel({
  autopilot, hostOffline, onPreviewSignals, defaultExpanded = false,
}: GroupAutopilotSignalsPanelProps) {
  const { pick } = useT();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [refreshing, setRefreshing] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
    setRefreshing(false);
  }, [autopilot]);

  useEffect(() => () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current); }, []);

  const signalCount = autopilot.lastSignalCount;
  const signals = autopilot.lastSignals ?? [];
  const canRefresh = !hostOffline && !refreshing && Boolean(onPreviewSignals);

  const handleRefresh = () => {
    if (!onPreviewSignals || !canRefresh) return;
    if (onPreviewSignals() === false) return;
    setExpanded(true);
    setRefreshing(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { timerRef.current = null; setRefreshing(false); }, 4000);
  };

  return (
    <div data-testid="group-autopilot-signals-panel" className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <button
          type="button" data-testid="group-autopilot-signals-toggle" aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--ink-2)] hover:text-[var(--ink)]"
        >
          <Activity size={12} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span data-testid="group-autopilot-signal-count" className="truncate">
            {typeof signalCount === 'number'
              ? pick(`启动前巡检信号：${signalCount} 条`, `Pre-wave patrol signals: ${signalCount}`)
              : pick('启动前巡检信号：未运行', 'Pre-wave patrol signals: idle')}
          </span>
          {expanded ? <ChevronDown size={11} className="shrink-0" /> : <ChevronRight size={11} className="shrink-0" />}
        </button>

        {onPreviewSignals && (
          <button
            type="button" data-testid="group-autopilot-signals-refresh" disabled={!canRefresh}
            onClick={handleRefresh}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-[var(--surface-solid)] px-2 text-[10.5px] font-semibold text-[var(--ink)] ring-1 ring-black/8 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/12"
          >
            {refreshing ? <Loader2 size={10} className="animate-spin text-[var(--accent)]" /> : <RefreshCw size={10} className="text-[var(--accent)]" />}
            <span>{refreshing ? pick('扫描中…', 'Scanning…') : pick('刷新信号', 'Refresh Signals')}</span>
          </button>
        )}
      </div>

      {expanded && (
        <div data-testid="group-autopilot-signals-list" className="space-y-1">
          {signals.length > 0 ? (
            <ul className="space-y-1">
              {signals.map((sig, idx) => (
                <li
                  key={`${idx}-${sig.slice(0, 24)}`}
                  data-testid={`group-autopilot-signal-item-${idx}`}
                  className={`rounded-lg border px-2 py-1 text-[11px] leading-snug break-words ${
                    isCriticalAutopilotSignal(sig)
                      ? 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300'
                      : 'border-amber-500/20 bg-amber-500/8 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {sig}
                </li>
              ))}
            </ul>
          ) : typeof signalCount === 'number' && signalCount === 0 ? (
            <p data-testid="group-autopilot-signals-empty" className="rounded-lg bg-[var(--surface-solid)] px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
              {pick(
                '当前工作区未检出待修异常，点击「刷新信号」可随时重跑 0-Token 本地巡检。',
                'No open issues found in this workspace. Click Refresh Signals to run a 0-token local scan.',
              )}
            </p>
          ) : (
            <p data-testid="group-autopilot-signals-idle" className="rounded-lg bg-[var(--surface-solid)] px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
              {pick(
                '尚未执行预检或旧版节点未上报，点击「刷新信号」扫描当前工作区。',
                'Not scanned yet or legacy node. Click Refresh Signals to scan this workspace.',
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
