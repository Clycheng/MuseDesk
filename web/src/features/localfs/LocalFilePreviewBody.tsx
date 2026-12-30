import { AlertTriangle, Download, FileText, Loader2, MessageSquarePlus, Search, ShieldCheck, X } from 'lucide-react';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import { useT } from '@/lib/i18n';
import {
  CSV_PREVIEW_MAX_ROWS,
  type FilteredDelimitedRows,
  type OfficeDocInfo,
  type ParsedDelimitedTable,
} from '@/lib/workspaceFiles';
import type { LocalFileViewerState } from '@/stores/useWorkspaceStore';
import { formatBytes, formatDateTime, HTML_PREVIEW_SANDBOX } from './localFsHelpers';

export interface LocalFilePreviewBodyProps {
  viewer: LocalFileViewerState;
  showRendered: boolean;
  isHTML: boolean;
  isMarkdown: boolean;
  isPDF: boolean;
  isVideo: boolean;
  isAudio: boolean;
  delimitedKind: 'csv' | 'tsv' | null;
  officeInfo: OfficeDocInfo | null;
  parsedTable: ParsedDelimitedTable | null;
  filteredTable: FilteredDelimitedRows | null;
  tableQuery: string;
  onChangeTableQuery: (val: string) => void;
  viewport: 'desktop' | 'mobile';
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  headerBoxClass: string;
  HeaderIcon: typeof FileText;
  isRealLocalPath: boolean;
  canCite: boolean;
  hasCiteHandler: boolean;
  onCiteCurrent: () => void;
  workspaceRoot?: string;
  onOpenLocalFile?: (localPath: string) => void;
}

export function LocalFilePreviewBody({
  viewer,
  showRendered,
  isHTML,
  isMarkdown,
  isPDF,
  isVideo,
  isAudio,
  delimitedKind,
  officeInfo,
  parsedTable,
  filteredTable,
  tableQuery,
  onChangeTableQuery,
  viewport,
  expanded,
  onExpandedChange,
  headerBoxClass,
  HeaderIcon,
  isRealLocalPath,
  canCite,
  hasCiteHandler,
  onCiteCurrent,
  workspaceRoot,
  onOpenLocalFile,
}: LocalFilePreviewBodyProps) {
  const { pick } = useT();

  if (viewer.error) {
    return (
      <div className="rounded-2xl bg-red-500/10 px-4 py-4 text-center text-xs font-medium text-red-700 dark:text-red-300">
        {viewer.error}
      </div>
    );
  }

  if (officeInfo) {
    return (
      <div className="flex min-h-[320px] items-center justify-center py-6">
        <div
          data-testid="office-doc-info-card"
          className="w-full max-w-[460px] rounded-3xl border border-[var(--sep)] bg-[var(--fill-2)]/45 p-6 text-center shadow-xs sm:p-7"
        >
          <span className={`mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl ${headerBoxClass}`}>
            <HeaderIcon size={28} />
          </span>
          <div className="mt-3">
            <span className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold ${headerBoxClass}`}>
              {pick(officeInfo.badgeZh, officeInfo.badgeEn)}
            </span>
          </div>
          <h3 className="mt-3 break-all text-base font-bold text-[var(--ink)]">{viewer.name}</h3>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--ink-3)]">
            {viewer.size > 0 && <span>{formatBytes(viewer.size)}</span>}
            {viewer.size > 0 && viewer.modTimeMs ? <span>·</span> : null}
            {viewer.modTimeMs ? <span>{pick('修改于', 'Modified')} {formatDateTime(viewer.modTimeMs)}</span> : null}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-[var(--ink-2)]">
            {pick(
              '浏览器暂不直接渲染 Office 原生排版。你可以将此文件引用到当前对话，让 Agent 直接在电脑上读取分析，或下载到本地软件打开。',
              'Native Office layouts are not rendered in the browser yet. Cite this file in chat for the Agent to analyze locally, or download it to open on your device.',
            )}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {hasCiteHandler && isRealLocalPath && (
              <button
                type="button"
                data-testid="office-card-cite-btn"
                disabled={!canCite}
                onClick={onCiteCurrent}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45"
              >
                <MessageSquarePlus size={14} />
                <span>{pick('引用到对话让 Agent 分析', 'Cite in chat for Agent analysis')}</span>
              </button>
            )}
            {viewer.loading ? (
              <span
                data-testid="office-card-download-loading"
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-xs font-semibold text-[var(--ink-2)]"
              >
                <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
                <span>
                  {typeof viewer.progress === 'number' && viewer.progress > 0
                    ? pick(`准备下载… ${viewer.progress}%`, `Preparing download… ${viewer.progress}%`)
                    : pick('准备下载…', 'Preparing download…')}
                </span>
              </span>
            ) : viewer.dataUrl ? (
              <a
                href={viewer.dataUrl}
                download={viewer.name}
                data-testid="office-card-download-btn"
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)]"
              >
                <Download size={14} />
                <span>{pick('下载到本地', 'Download file')}</span>
              </a>
            ) : null}
          </div>
          {hasCiteHandler && isRealLocalPath && !canCite && (
            <p className="mt-2.5 text-[11px] text-[var(--ink-3)]">
              {pick('请先选择一个对话后再引用', 'Select a conversation first to cite this file')}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (viewer.loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <Loader2 size={26} className="animate-spin text-[var(--accent)]" />
        <div className="text-sm font-semibold">
          {typeof viewer.progress === 'number' && viewer.progress > 0
            ? pick(`正在从本机分片直读文件… ${viewer.progress}%`, `Streaming chunks live from your machine… ${viewer.progress}%`)
            : pick('正在从本机实时加密直读文件…', 'Streaming file live from your machine…')}
        </div>
        {typeof viewer.progress === 'number' && viewer.progress > 0 && (
          <div className="h-1.5 w-56 overflow-hidden rounded-full bg-[var(--fill)]">
            <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-150" style={{ width: `${Math.min(100, viewer.progress)}%` }} />
          </div>
        )}
        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
          <ShieldCheck size={12} />
          {pick('云端 0 存储 · 关闭即释放内存', 'Zero cloud storage · freed on close')}
        </div>
      </div>
    );
  }

  if (isVideo && viewer.dataUrl) {
    return (
      <div className="flex flex-col items-center justify-center gap-3">
        <video src={viewer.dataUrl} controls playsInline className="max-h-[72vh] w-full rounded-2xl bg-black shadow-lg" />
      </div>
    );
  }

  if (isAudio && viewer.dataUrl) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-12">
        <audio src={viewer.dataUrl} controls className="w-full max-w-[480px]" />
      </div>
    );
  }

  if (showRendered && delimitedKind && parsedTable && filteredTable) {
    return (
      <div className="space-y-3" data-testid="csv-table-preview">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-[340px]">
            <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
            <input
              type="text"
              data-testid="csv-search-input"
              value={tableQuery}
              onChange={(e) => onChangeTableQuery(e.target.value)}
              placeholder={pick('搜索表格内容…', 'Search rows…')}
              className="h-8.5 w-full rounded-xl bg-[var(--fill-2)] pr-7 pl-8 text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
            />
            {tableQuery && (
              <button
                type="button"
                onClick={() => onChangeTableQuery('')}
                aria-label={pick('清空搜索', 'Clear search')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-3)] hover:text-[var(--ink)]"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div data-testid="csv-stats-badge" className="shrink-0 text-xs font-medium text-[var(--ink-2)] tabular-nums">
            {tableQuery.trim()
              ? pick(`命中 ${filteredTable.matchedCount.toLocaleString()} / ${parsedTable.totalRows.toLocaleString()} 行 · ${parsedTable.columnCount} 列`, `${filteredTable.matchedCount.toLocaleString()} of ${parsedTable.totalRows.toLocaleString()} rows · ${parsedTable.columnCount} cols`)
              : pick(`共 ${parsedTable.totalRows.toLocaleString()} 行 · ${parsedTable.columnCount} 列`, `${parsedTable.totalRows.toLocaleString()} rows · ${parsedTable.columnCount} cols`)}
          </div>
        </div>

        {filteredTable.truncated && (
          <div data-testid="csv-truncation-banner" className="flex items-start gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:bg-amber-500/14 dark:text-amber-300">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>
              {pick(
                `表格数据较多，当前展示前 ${CSV_PREVIEW_MAX_ROWS} 行（共 ${filteredTable.matchedCount.toLocaleString()} 行）。可下载完整文件，或引用到对话让 Agent 分析全部数据。`,
                `Showing the first ${CSV_PREVIEW_MAX_ROWS} of ${filteredTable.matchedCount.toLocaleString()} rows. Download the full file or cite it in chat for Agent analysis.`,
              )}
            </span>
          </div>
        )}

        {parsedTable.headers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--sep)] py-12 text-center text-xs text-[var(--ink-2)]">
            {pick('表格内容为空', 'Table is empty')}
          </div>
        ) : filteredTable.visibleRows.length === 0 && tableQuery.trim() ? (
          <div className="rounded-2xl border border-dashed border-[var(--sep)] py-12 text-center">
            <p className="text-xs font-medium text-[var(--ink-2)]">{pick('没有匹配的数据行', 'No matching rows')}</p>
            <button type="button" onClick={() => onChangeTableQuery('')} className="mt-3 inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]">
              {pick('清空搜索', 'Clear search')}
            </button>
          </div>
        ) : (
          <div className="max-h-[58vh] overflow-auto rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[#f1f2f5] text-[#14161f] dark:bg-[#27272a] dark:text-[#f5f5f7]">
                <tr>
                  <th className="w-11 border-b border-[var(--sep)] px-2.5 py-2 font-mono text-[11px] font-semibold text-[var(--ink-3)]">#</th>
                  {parsedTable.headers.map((h, ci) => (
                    <th key={ci} className="max-w-[260px] border-b border-l border-[var(--sep)] px-3 py-2 font-semibold whitespace-nowrap">{h || `Col ${ci + 1}`}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sep)]/70">
                {filteredTable.visibleRows.map((row, ri) => (
                  <tr key={ri} className="transition hover:bg-[var(--fill-2)]/65">
                    <td className="px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink-3)] tabular-nums">{ri + 1}</td>
                    {row.map((cell, ci) => (
                      <td key={ci} className="max-w-[300px] border-l border-[var(--sep)]/60 px-3 py-1.5 align-top whitespace-pre-wrap break-words text-[var(--ink)]">{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (showRendered && isHTML) {
    return (
      <iframe
        key={`${viewer.path}-${viewport}`}
        sandbox={HTML_PREVIEW_SANDBOX}
        srcDoc={viewer.textContent}
        title={viewer.name}
        className={`rounded-2xl border border-[var(--sep)] bg-white shadow-lg transition-[width] duration-200 ${
          viewport === 'mobile' ? 'h-full min-h-[68vh] w-[390px] max-w-full' : 'h-full min-h-[72vh] w-full'
        }`}
      />
    );
  }

  if (showRendered && isMarkdown) {
    return (
      <DocumentPreviewFrame
        content={viewer.textContent}
        currentFilePath={viewer.path}
        workspaceRoot={workspaceRoot}
        onOpenLocalFile={onOpenLocalFile}
        wide={expanded}
        onWideChange={onExpandedChange}
      />
    );
  }

  if (viewer.isText) {
    return (
      <pre data-testid="file-source-pre" className="overflow-x-auto rounded-2xl bg-[#12141c] p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100">
        <code>{viewer.textContent}</code>
      </pre>
    );
  }

  if (isPDF && viewer.dataUrl) {
    return <iframe src={viewer.dataUrl} title={viewer.name} className="h-[72vh] w-full rounded-2xl border border-[var(--sep)] bg-white" />;
  }

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
      <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
        <FileText size={26} />
      </span>
      <div className="text-sm font-bold">{viewer.name}</div>
      <p className="text-xs text-[var(--ink-2)]">
        {pick('该文件已从你的电脑实时读取完毕，点击下方按钮保存到当前设备。', 'Streamed live from your machine — tap below to save to this device.')}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {hasCiteHandler && isRealLocalPath && (
          <button type="button" disabled={!canCite} onClick={onCiteCurrent} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-emerald-600 px-5 text-xs font-semibold text-white shadow-sm disabled:opacity-45">
            <MessageSquarePlus size={14} />
            <span>{pick('引用到对话', 'Cite in chat')}</span>
          </button>
        )}
        {viewer.dataUrl && (
          <a href={viewer.dataUrl} download={viewer.name} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-xs font-semibold text-white shadow-sm">
            <Download size={14} /> {pick('保存到本地', 'Save File')}
          </a>
        )}
      </div>
    </div>
  );
}
