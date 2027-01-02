import { AlertCircle, Check, Copy, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { parseTableAlignments } from '@/components/markdownHelpers';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { downloadTextFile } from '@/lib/markdownExport';
import { type InlineContext, renderInline } from './markdownInlineRenderer';
import { buildSafeTableCsv, buildTableCsvFilename, buildTableTsv, formatTableDimensions } from './markdownTableExport';

const SUCCESS_RESET_MS = 1500;
const FAILED_RESET_MS = 3000;

type TableActionStatus = 'idle' | 'copied' | 'copy-failed' | 'downloaded' | 'download-failed';
type TimerHandle = ReturnType<typeof setTimeout>;

function scheduleTimer(fn: () => void, ms: number): TimerHandle {
  return typeof window !== 'undefined' && typeof window.setTimeout === 'function'
    ? (window.setTimeout(fn, ms) as unknown as TimerHandle) : setTimeout(fn, ms);
}

function clearTimer(id: TimerHandle): void {
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') window.clearTimeout(id as unknown as number);
  else clearTimeout(id);
}

export interface MarkdownTableBlockProps {
  tblKey: string;
  headers: string[];
  aligns: ReturnType<typeof parseTableAlignments>;
  rows: string[][];
  isDoc: boolean;
  inlineCtx: InlineContext;
}

export function MarkdownTableBlock({ tblKey, headers, aligns, rows, isDoc, inlineCtx }: MarkdownTableBlockProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const [actionStatus, setActionStatus] = useState<TableActionStatus>('idle');
  const timerRef = useRef<TimerHandle | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) { clearTimer(timerRef.current); timerRef.current = null; }
    };
  }, []);

  const setTransientStatus = (status: TableActionStatus, durationMs: number) => {
    if (timerRef.current !== null) clearTimer(timerRef.current);
    setActionStatus(status);
    timerRef.current = scheduleTimer(() => {
      timerRef.current = null;
      if (mountedRef.current) setActionStatus('idle');
    }, durationMs);
  };

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(buildTableTsv(headers, rows));
    if (!mountedRef.current) return;
    setTransientStatus(ok ? 'copied' : 'copy-failed', ok ? SUCCESS_RESET_MS : FAILED_RESET_MS);
  };

  const handleDownloadCsv = () => {
    const ok = downloadTextFile(buildTableCsvFilename(headers), buildSafeTableCsv(headers, rows), 'text/csv;charset=utf-8');
    if (!mountedRef.current) return;
    setTransientStatus(ok ? 'downloaded' : 'download-failed', ok ? SUCCESS_RESET_MS : FAILED_RESET_MS);
  };

  const alignClass = (colIdx: number) =>
    aligns[colIdx] === 'right' ? 'text-right' : aligns[colIdx] === 'center' ? 'text-center' : 'text-left';

  const btnTone = (failed: boolean) =>
    failed
      ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
      : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-2)] hover:text-[var(--ink)]';

  return (
    <div
      data-markdown-table="true"
      className={
        isDoc
          ? 'my-3 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xs'
          : 'my-2 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] bg-[var(--fill-2)]/70 px-3 py-1.5 text-[11px] text-[var(--ink-2)]">
        <span data-table-dimensions={`${rows.length}x${headers.length}`} className="font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
          {formatTableDimensions(rows.length, headers.length, isZh)}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-table-action="copy"
            onClick={() => void handleCopy()}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${btnTone(actionStatus === 'copy-failed')}`}
          >
            {actionStatus === 'copied' ? <Check size={11} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              : actionStatus === 'copy-failed' ? <AlertCircle size={11} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
              : <Copy size={11} aria-hidden="true" />}
            <span>
              {actionStatus === 'copied' ? pick('已复制', 'Copied')
                : actionStatus === 'copy-failed' ? pick('复制失败', 'Copy failed')
                : pick('复制表格', 'Copy table')}
            </span>
          </button>
          <button
            type="button"
            data-table-action="download-csv"
            onClick={handleDownloadCsv}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${btnTone(actionStatus === 'download-failed')}`}
          >
            {actionStatus === 'downloaded' ? <Check size={11} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              : actionStatus === 'download-failed' ? <AlertCircle size={11} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
              : <Download size={11} aria-hidden="true" />}
            <span>
              {actionStatus === 'downloaded' ? pick('已下载', 'Downloaded')
                : actionStatus === 'download-failed' ? pick('下载失败', 'Download failed')
                : pick('下载 CSV', 'Download CSV')}
            </span>
          </button>
        </div>
      </div>

      {(actionStatus === 'copy-failed' || actionStatus === 'download-failed') && (
        <div role="status" data-table-status={actionStatus} className="border-b border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {actionStatus === 'copy-failed'
            ? pick('剪贴板不可用，请手动选中表格内容复制', 'Clipboard unavailable — select table cells to copy manually')
            : pick('当前环境不支持文件下载，请改用「复制表格」', 'File download is unavailable here — use "Copy table" instead')}
        </div>
      )}

      <div className={isDoc ? 'max-h-[70vh] overflow-auto' : 'overflow-x-auto'}>
        <table className="w-full border-collapse text-[13px] leading-relaxed">
          <thead className={isDoc ? 'sticky top-0 z-10 bg-[var(--fill-2)]' : ''}>
            <tr className="border-b border-[var(--sep)] bg-[var(--fill-2)]">
              {headers.map((h, colIdx) => (
                <th key={colIdx} className={`${isDoc ? 'px-3.5 py-2.5' : 'px-3 py-2'} font-semibold text-[var(--ink)] ${alignClass(colIdx)}`}>
                  {renderInline(h, `${tblKey}-th-${colIdx}`, inlineCtx)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--sep)]">
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className={isDoc ? 'transition-colors even:bg-[var(--fill-2)]/35 hover:bg-[var(--fill-2)]/70' : 'transition-colors hover:bg-[var(--fill-2)]/60'}>
                {headers.map((_, colIdx) => (
                  <td key={colIdx} className={`${isDoc ? 'px-3.5 py-2.5' : 'px-3 py-2'} align-top text-[var(--ink)] ${alignClass(colIdx)}`}>
                    {renderInline(row[colIdx] ?? '', `${tblKey}-td-${rIdx}-${colIdx}`, inlineCtx)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
