import { Check, ChevronDown, ChevronUp, Copy, Download, History } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  AUTOPILOT_REASON_EXPAND_THRESHOLD, type AutopilotHistoryFilter, buildAutopilotReportFilename,
  buildAutopilotWaveReportMarkdown, downloadMarkdownFile, filterAutopilotWaves,
} from '@/features/group/drawers/autopilotReportHelpers';
import {
  formatAutopilotWaveOutcome, formatAutopilotWaveTime, MAX_AUTOPILOT_RECENT_WAVES,
} from '@/features/group/drawers/groupAutopilotHistoryHelpers';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import type { ThreadAutopilotState, ThreadAutopilotWaveRecord } from '@/types/musedesk';

export interface GroupAutopilotHistoryPanelProps {
  recentWaves?: ThreadAutopilotWaveRecord[];
  groupName?: string;
  autopilot?: ThreadAutopilotState;
  onFlash?: (msg: string) => void;
  initialFilter?: AutopilotHistoryFilter;
}

const TONE_CLS = {
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  red: 'bg-red-500/12 text-red-600 dark:text-red-300',
} as const;

export function GroupAutopilotHistoryPanel({
  recentWaves, groupName, autopilot, onFlash, initialFilter = 'all',
}: GroupAutopilotHistoryPanelProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [filter, setFilter] = useState<AutopilotHistoryFilter>(initialFilter);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => { if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current); }, []);

  const items = (recentWaves ?? []).slice(0, MAX_AUTOPILOT_RECENT_WAVES);
  const issueCount = items.filter((rec) => rec.outcome !== 'completed').length;
  const visibleItems = filterAutopilotWaves(items, filter);

  const handleCopyReport = async () => {
    if (!autopilot) return;
    const ok = await copyTextWithFallback(buildAutopilotWaveReportMarkdown({ groupName, autopilot, isZh }));
    if (!ok) {
      onFlash?.(pick('剪贴板不可用，请点击「下载 .md」保存演进日报。', 'Clipboard is unavailable. Click Download .md to save the report.'));
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => { copyTimerRef.current = null; setCopied(false); }, 1800);
    onFlash?.(pick('已复制 Markdown 演进日报', 'Copied Markdown wave report'));
  };

  const handleDownloadReport = () => {
    if (!autopilot) return;
    const filename = buildAutopilotReportFilename(groupName);
    const ok = downloadMarkdownFile(filename, buildAutopilotWaveReportMarkdown({ groupName, autopilot, isZh }));
    onFlash?.(
      ok
        ? pick(`已下载 ${filename}`, `Downloaded ${filename}`)
        : pick('当前环境不支持直接下载，请改用「复制演进日报」。', 'Direct download is unavailable here. Use Copy Wave Report instead.'),
    );
  };

  return (
    <div data-testid="group-autopilot-history-panel" className="space-y-2 border-t border-[var(--border)] pt-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
          <History size={12} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span>{pick('近期演进历史', 'Recent Wave History')}</span>
        </div>
        {items.length > 0 && <span className="font-mono text-[10.5px] text-[var(--ink-3)]">{pick(`近 ${items.length} 波`, `Last ${items.length}`)}</span>}
      </div>

      {autopilot && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button" data-testid="group-autopilot-report-copy" onClick={() => void handleCopyReport()}
            className="inline-flex h-6.5 items-center gap-1 rounded-lg bg-[var(--surface-solid)] px-2 text-[10.5px] font-semibold text-[var(--ink)] ring-1 ring-black/8 transition hover:bg-[var(--fill)] dark:ring-white/12"
          >
            {copied ? <Check size={11} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={11} className="text-[var(--accent)]" />}
            <span>{copied ? pick('已复制日报', 'Report Copied') : pick('复制演进日报', 'Copy Wave Report')}</span>
          </button>
          <button
            type="button" data-testid="group-autopilot-report-download" onClick={handleDownloadReport}
            className="inline-flex h-6.5 items-center gap-1 rounded-lg bg-[var(--surface-solid)] px-2 text-[10.5px] font-semibold text-[var(--ink)] ring-1 ring-black/8 transition hover:bg-[var(--fill)] dark:ring-white/12"
          >
            <Download size={11} className="text-[var(--accent)]" /><span>{pick('下载 .md', 'Download .md')}</span>
          </button>
        </div>
      )}

      {items.length > 0 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button" data-testid="group-autopilot-history-filter-all" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition ${filter === 'all' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
          >
            {pick(`全部 (${items.length})`, `All (${items.length})`)}
          </button>
          <button
            type="button" data-testid="group-autopilot-history-filter-issues" aria-pressed={filter === 'issues'} onClick={() => setFilter('issues')}
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition ${filter === 'issues' ? 'bg-amber-600 text-white' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
          >
            {pick(`仅异常 (${issueCount})`, `Issues Only (${issueCount})`)}
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <div data-testid="group-autopilot-history-empty" className="text-[11px] text-[var(--ink-3)]">
          {pick('暂无演进历史，完成首波后将自动记录。', 'No wave runs yet. History is recorded after the first wave.')}
        </div>
      ) : visibleItems.length === 0 ? (
        <div data-testid="group-autopilot-history-filter-empty" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-solid)] px-2.5 py-2 text-[11px] text-[var(--ink-2)]">
          <span>{pick(`当前近 ${items.length} 波均正常完成，无异常或熔断记录。`, `All ${items.length} recent waves completed with no issues.`)}</span>
          <button type="button" data-testid="group-autopilot-history-show-all" onClick={() => setFilter('all')} className="rounded-md bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink)] hover:brightness-95">
            {pick('查看全部', 'Show All')}
          </button>
        </div>
      ) : (
        <div className="space-y-1.5">
          {visibleItems.map((rec, idx) => {
            const badge = formatAutopilotWaveOutcome(rec.outcome, isZh);
            const ts = formatAutopilotWaveTime(rec.finishedAtMs);
            const itemKey = `${rec.waveIndex}-${rec.finishedAtMs}-${idx}`;
            const isLong = Boolean(rec.reason && Array.from(rec.reason).length > AUTOPILOT_REASON_EXPAND_THRESHOLD);
            const isOpen = Boolean(expanded[itemKey]);
            return (
              <div key={itemKey} data-testid={`group-autopilot-history-item-${rec.waveIndex}-${idx}`} className="space-y-0.5 rounded-xl bg-[var(--surface-solid)] px-2.5 py-1.5 ring-1 ring-black/5 dark:ring-white/8">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[var(--ink)]">#{rec.waveIndex}</span>
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${TONE_CLS[badge.tone]}`}>{badge.label}</span>
                    <span className="font-mono text-[10.5px] text-[var(--ink-2)]">{pick(`${rec.turns} 轮 · ${rec.signalCount} 信号`, `${rec.turns}t · ${rec.signalCount} sig`)}</span>
                  </div>
                  {ts && <span className="font-mono text-[10px] text-[var(--ink-3)]">{ts}</span>}
                </div>
                {rec.reason && (isLong ? (
                  <button
                    type="button" data-testid={`group-autopilot-history-reason-toggle-${rec.waveIndex}-${idx}`} aria-expanded={isOpen}
                    onClick={() => setExpanded((prev) => ({ ...prev, [itemKey]: !prev[itemKey] }))}
                    className="flex w-full items-start justify-between gap-1.5 text-left text-[10.5px] text-[var(--ink-2)] hover:text-[var(--ink)]"
                  >
                    <span className={isOpen ? 'min-w-0 flex-1 break-words whitespace-pre-wrap' : 'min-w-0 flex-1 truncate'}>{rec.reason}</span>
                    <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-[var(--accent)]">
                      {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                      <span>{isOpen ? pick('收起', 'Hide') : pick('展开', 'More')}</span>
                    </span>
                  </button>
                ) : (
                  <div title={rec.reason} className="truncate text-[10.5px] text-[var(--ink-2)]">{rec.reason}</div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
