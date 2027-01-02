import { AlertCircle, Check, Code2, Copy, Download, Eye, ImageDown, Loader2, Maximize2, Workflow } from 'lucide-react';
import type { MermaidCopyStatus, MermaidPngStatus } from './mermaidExport';

export interface MermaidBlockHeaderProps {
  streaming: boolean; mode: 'diagram' | 'code'; error: string | null;
  hasDiagram: boolean; showDiagramActions: boolean;
  copyStatus: MermaidCopyStatus; pngStatus: MermaidPngStatus;
  pick: (zh: string, en: string) => string;
  onSelectMode: (mode: 'diagram' | 'code') => void;
  onExpand: () => void; onDownload: () => void; onDownloadPng: () => void; onCopy: () => void;
}

export function MermaidBlockHeader({
  streaming, mode, error, hasDiagram, showDiagramActions, copyStatus, pngStatus,
  pick, onSelectMode, onExpand, onDownload, onDownloadPng, onCopy,
}: MermaidBlockHeaderProps) {
  const pngLabel = pngStatus === 'exporting' ? pick('导出中…', 'Exporting…')
    : pngStatus === 'done' ? pick('已导出', 'Exported')
    : pngStatus === 'failed' ? pick('导出失败', 'Export failed')
    : 'PNG';

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] bg-[var(--fill-2)] px-3.5 py-1.5 text-[11px] text-[var(--ink-2)]">
      <div className="flex items-center gap-1.5">
        <Workflow size={13} className="text-[var(--accent)]" aria-hidden="true" />
        <span className="font-mono font-semibold uppercase tracking-wide text-[var(--ink)]">MERMAID</span>
        {streaming && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
            <Loader2 size={10} className="animate-spin" aria-hidden="true" />
            {pick('生成中…', 'Streaming…')}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1">
        {!streaming && (
          <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5">
            <button
              type="button" onClick={() => onSelectMode('diagram')} disabled={Boolean(error) && !hasDiagram}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                mode === 'diagram' && !error
                  ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs'
                  : 'text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-40'
              }`}
            >
              <Eye size={11} aria-hidden="true" />
              {pick('图表', 'Diagram')}
            </button>
            <button
              type="button" onClick={() => onSelectMode('code')}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                mode === 'code' || Boolean(error)
                  ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs'
                  : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <Code2 size={11} aria-hidden="true" />
              {pick('源码', 'Code')}
            </button>
          </div>
        )}

        {showDiagramActions && (
          <>
            <button
              type="button" data-mermaid-action="expand" onClick={onExpand} title={pick('全屏放大查看', 'Expand fullscreen')}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Maximize2 size={11} aria-hidden="true" />
              <span className="hidden sm:inline">{pick('放大', 'Expand')}</span>
            </button>
            <button
              type="button" data-mermaid-action="download-svg" onClick={onDownload} title={pick('下载 SVG', 'Download SVG')}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Download size={11} aria-hidden="true" />
              <span className="hidden sm:inline">SVG</span>
            </button>
            <button
              type="button" data-mermaid-action="download-png" disabled={pngStatus === 'exporting'} onClick={onDownloadPng}
              title={pick('下载 2x 高清 PNG', 'Download 2x PNG')} aria-label={pick('下载 2x 高清 PNG', 'Download 2x PNG')}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition disabled:cursor-wait disabled:opacity-60 ${
                pngStatus === 'failed'
                  ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                  : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
              }`}
            >
              {pngStatus === 'exporting' ? <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                : pngStatus === 'done' ? <Check size={11} className="text-emerald-500" aria-hidden="true" />
                : pngStatus === 'failed' ? <AlertCircle size={11} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
                : <ImageDown size={11} aria-hidden="true" />}
              <span className={pngStatus === 'idle' ? 'hidden sm:inline' : ''}>{pngLabel}</span>
            </button>
          </>
        )}

        <button
          type="button" data-mermaid-action="copy" onClick={onCopy}
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
            copyStatus === 'failed'
              ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
              : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
          }`}
        >
          {copyStatus === 'copied' ? <Check size={11} className="text-emerald-500" aria-hidden="true" />
            : copyStatus === 'failed' ? <AlertCircle size={11} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
            : <Copy size={11} aria-hidden="true" />}
          <span>
            {copyStatus === 'copied' ? pick('已复制', 'Copied')
              : copyStatus === 'failed' ? pick('复制失败', 'Copy failed')
              : pick('复制', 'Copy')}
          </span>
        </button>
      </div>
    </div>
  );
}
