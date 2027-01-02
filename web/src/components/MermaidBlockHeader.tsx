import { Check, Code2, Copy, Download, Eye, Loader2, Maximize2, Workflow } from 'lucide-react';

export interface MermaidBlockHeaderProps {
  streaming: boolean; mode: 'diagram' | 'code'; error: string | null;
  hasDiagram: boolean; showDiagramActions: boolean; copied: boolean;
  pick: (zh: string, en: string) => string;
  onSelectMode: (mode: 'diagram' | 'code') => void;
  onExpand: () => void; onDownload: () => void; onCopy: () => void;
}

export function MermaidBlockHeader({
  streaming, mode, error, hasDiagram, showDiagramActions, copied,
  pick, onSelectMode, onExpand, onDownload, onCopy,
}: MermaidBlockHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] bg-[var(--fill-2)] px-3.5 py-1.5 text-[11px] text-[var(--ink-2)]">
      <div className="flex items-center gap-1.5">
        <Workflow size={13} className="text-[var(--accent)]" />
        <span className="font-mono font-semibold uppercase tracking-wide text-[var(--ink)]">MERMAID</span>
        {streaming && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
            <Loader2 size={10} className="animate-spin" />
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
              <Eye size={11} />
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
              <Code2 size={11} />
              {pick('源码', 'Code')}
            </button>
          </div>
        )}

        {showDiagramActions && (
          <>
            <button
              type="button" onClick={onExpand} title={pick('全屏放大查看', 'Expand fullscreen')}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Maximize2 size={11} />
              <span className="hidden sm:inline">{pick('放大', 'Expand')}</span>
            </button>
            <button
              type="button" onClick={onDownload} title={pick('下载 SVG', 'Download SVG')}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Download size={11} />
              <span className="hidden sm:inline">SVG</span>
            </button>
          </>
        )}

        <button
          type="button" onClick={onCopy}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
          {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
        </button>
      </div>
    </div>
  );
}
