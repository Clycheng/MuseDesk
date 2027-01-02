import { AlertCircle, Check, Download, ImageDown, Loader2, Maximize2, Minimize2, RotateCcw, Workflow, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n';
import type { MermaidPngStatus } from './mermaidExport';

export interface MermaidLightboxProps {
  svg: string;
  width: number;
  onClose: () => void;
  onDownload: () => void;
  onDownloadPng?: () => void;
  pngStatus?: MermaidPngStatus;
}

export function MermaidLightbox({ svg, width, onClose, onDownload, onDownloadPng, pngStatus = 'idle' }: MermaidLightboxProps) {
  const { pick } = useT();
  const [scale, setScale] = useState(1);
  const [fitMode, setFitMode] = useState(true);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        setFitMode(false);
        setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        setFitMode(false);
        setScale((s) => Math.max(0.25, Number((s - 0.25).toFixed(2))));
      } else if (e.key === '0') {
        setFitMode(true);
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const zoomIn = () => {
    setFitMode(false);
    setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))));
  };

  const zoomOut = () => {
    setFitMode(false);
    setScale((s) => Math.max(0.25, Number((s - 0.25).toFixed(2))));
  };

  const resetView = () => {
    setFitMode(true);
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const actualSize = () => {
    setFitMode(false);
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pick('Mermaid 图表全屏预览', 'Mermaid diagram fullscreen preview')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[999] flex flex-col bg-black/70 p-3 backdrop-blur-md sm:p-6"
    >
      <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col overflow-hidden rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
            <Workflow size={15} className="text-[var(--accent)]" />
            <span>{pick('Mermaid 图表预览', 'Mermaid Diagram')}</span>
            <span className="hidden text-[11px] font-normal text-[var(--ink-3)] sm:inline">
              {pick('拖拽平移 · 滚轮缩放 · Esc 关闭', 'Drag to pan · Wheel to zoom · Esc to close')}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5">
              <button
                type="button"
                onClick={zoomOut}
                title={pick('缩小 (-)', 'Zoom out (-)')}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] transition hover:bg-[var(--surface-solid)] hover:text-[var(--ink)]"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                onClick={resetView}
                title={pick('重置视图 (0)', 'Reset view (0)')}
                className="min-w-[46px] px-1.5 text-center font-mono text-[11.5px] font-semibold text-[var(--ink)]"
              >
                {fitMode ? pick('适应', 'Fit') : `${Math.round(scale * 100)}%`}
              </button>
              <button
                type="button"
                onClick={zoomIn}
                title={pick('放大 (+)', 'Zoom in (+)')}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] transition hover:bg-[var(--surface-solid)] hover:text-[var(--ink)]"
              >
                <ZoomIn size={14} />
              </button>
            </div>

            <button
              type="button"
              onClick={fitMode ? actualSize : resetView}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              {fitMode ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
              {fitMode ? '1:1' : pick('适应窗口', 'Fit')}
            </button>

            <button
              type="button"
              onClick={resetView}
              title={pick('复位', 'Reset')}
              className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <RotateCcw size={13} />
            </button>

            <button
              type="button" data-mermaid-action="lightbox-download-svg" onClick={onDownload} title={pick('下载 SVG', 'Download SVG')}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Download size={12} aria-hidden="true" />
              SVG
            </button>
            {onDownloadPng && (
              <button
                type="button" data-mermaid-action="lightbox-download-png" disabled={pngStatus === 'exporting'} onClick={onDownloadPng}
                title={pick('下载 2x 高清 PNG', 'Download 2x PNG')} aria-label={pick('下载 2x 高清 PNG', 'Download 2x PNG')}
                className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:cursor-wait disabled:opacity-60"
              >
                {pngStatus === 'exporting' ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                  : pngStatus === 'done' ? <Check size={12} className="text-emerald-500" aria-hidden="true" />
                  : pngStatus === 'failed' ? <AlertCircle size={12} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
                  : <ImageDown size={12} aria-hidden="true" />}
                <span>{pngStatus === 'exporting' ? pick('导出中…', 'Exporting…') : pngStatus === 'done' ? pick('已导出', 'Exported') : pngStatus === 'failed' ? pick('导出失败', 'Export failed') : 'PNG'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={pick('关闭', 'Close')}
              className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Interactive canvas */}
        <div
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey || !fitMode) {
              e.preventDefault();
              setFitMode(false);
              const delta = e.deltaY > 0 ? -0.12 : 0.12;
              setScale((s) => Math.max(0.25, Math.min(4, Number((s + delta).toFixed(2)))));
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            setOffset({
              x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
              y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
            });
          }}
          onPointerUp={() => {
            dragRef.current = null;
            setDragging(false);
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            setDragging(false);
          }}
          className={`relative flex flex-1 select-none items-center justify-center overflow-hidden bg-[var(--fill-2)] p-6 ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              transformOrigin: 'center center',
              width: fitMode ? '100%' : width > 0 ? `${width}px` : 'auto',
            }}
            className={
              fitMode
                ? 'flex h-full w-full items-center justify-center [&_svg]:max-h-full [&_svg]:max-w-full [&_svg]:h-auto [&_svg]:w-auto'
                : 'inline-flex items-center justify-center [&_svg]:h-auto [&_svg]:max-w-none'
            }
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
