import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useT } from '@/lib/i18n';

interface CachedDiagram {
  svg: string;
  width: number;
  height: number;
}

const MAX_CACHE_ENTRIES = 64;
const diagramCache = new Map<string, CachedDiagram>();

function setCacheEntry(key: string, value: CachedDiagram) {
  if (diagramCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = diagramCache.keys().next().value;
    if (oldest !== undefined) diagramCache.delete(oldest);
  }
  diagramCache.set(key, value);
}

type MermaidModule = typeof import('mermaid')['default'];

let mermaidPromise: Promise<MermaidModule> | null = null;
let renderQueue: Promise<unknown> = Promise.resolve();
let renderSeq = 0;

function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => mod.default);
  }
  return mermaidPromise;
}

function usePrefersDark(): boolean {
  const [dark, setDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    setDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return dark;
}

function renderMermaidSerialized(code: string, isDark: boolean): Promise<CachedDiagram> {
  const cacheKey = `${isDark ? 'dark' : 'light'}::${code}`;
  const hit = diagramCache.get(cacheKey);
  if (hit) return Promise.resolve(hit);

  const task = renderQueue.then(async (): Promise<CachedDiagram> => {
    const secondHit = diagramCache.get(cacheKey);
    if (secondHit) return secondHit;

    const mermaid = await loadMermaid();
    const id = `musedesk-mmd-${++renderSeq}`;

    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: isDark ? 'dark' : 'default',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif',
      flowchart: {
        useMaxWidth: true,
        curve: 'basis',
      },
      sequence: {
        useMaxWidth: true,
      },
    });

    try {
      const result = await mermaid.render(id, code);
      const entry: CachedDiagram = {
        svg: result.svg,
        width: Number.isFinite(result.width) ? result.width : 0,
        height: Number.isFinite(result.height) ? result.height : 0,
      };
      setCacheEntry(cacheKey, entry);
      return entry;
    } finally {
      if (typeof document !== 'undefined') {
        document.getElementById(`d${id}`)?.remove();
      }
    }
  });

  // Keep the queue alive even if one diagram has invalid syntax
  renderQueue = task.catch(() => undefined);
  return task;
}

function downloadSvg(svg: string) {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `musedesk-diagram-${Date.now()}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function MermaidLightbox({
  svg,
  width,
  onClose,
  onDownload,
}: {
  svg: string;
  width: number;
  onClose: () => void;
  onDownload: () => void;
}) {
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
              type="button"
              onClick={onDownload}
              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Download size={12} />
              SVG
            </button>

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
            dragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: offset.x,
              origY: offset.y,
            };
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

export function MermaidBlock({ code, streaming = false }: { code: string; streaming?: boolean }) {
  const { pick } = useT();
  const isDark = usePrefersDark();
  const blockId = useId();
  const trimmed = code.trim();
  const cacheKey = `${isDark ? 'dark' : 'light'}::${trimmed}`;

  const [diagram, setDiagram] = useState<CachedDiagram | null>(() => diagramCache.get(cacheKey) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState<boolean>(() => !streaming && !diagramCache.has(cacheKey));
  const [mode, setMode] = useState<'diagram' | 'code'>('diagram');
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (streaming || !trimmed) {
      setRendering(false);
      return;
    }

    const cached = diagramCache.get(cacheKey);
    if (cached) {
      setDiagram(cached);
      setError(null);
      setRendering(false);
      return;
    }

    let cancelled = false;
    setRendering(true);
    setError(null);

    const timer = window.setTimeout(() => {
      renderMermaidSerialized(trimmed, isDark)
        .then((res) => {
          if (cancelled) return;
          setDiagram(res);
          setError(null);
          setRendering(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : String(err || 'Mermaid syntax error');
          setError(msg.split('\n')[0] || 'Mermaid syntax error');
          setRendering(false);
        });
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, isDark, streaming, cacheKey]);

  const showDiagram = mode === 'diagram' && !streaming && !error && Boolean(diagram);

  return (
    <div
      data-mermaid-block={blockId}
      className="my-2.5 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-xs"
    >
      {/* Header */}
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
                type="button"
                onClick={() => setMode('diagram')}
                disabled={Boolean(error) && !diagram}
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
                type="button"
                onClick={() => setMode('code')}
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

          {showDiagram && diagram && (
            <>
              <button
                type="button"
                onClick={() => setExpanded(true)}
                title={pick('全屏放大查看', 'Expand fullscreen')}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                <Maximize2 size={11} />
                <span className="hidden sm:inline">{pick('放大', 'Expand')}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadSvg(diagram.svg)}
                title={pick('下载 SVG', 'Download SVG')}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                <Download size={11} />
                <span className="hidden sm:inline">SVG</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(code).catch(() => {});
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
            {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
          </button>
        </div>
      </div>

      {/* Body */}
      {streaming ? (
        <pre className="overflow-x-auto bg-[#12141c] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-zinc-200">
          <code>{code}</code>
        </pre>
      ) : mode === 'code' ? (
        <pre className="overflow-x-auto bg-[#12141c] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-zinc-100">
          <code>{code}</code>
        </pre>
      ) : error ? (
        <div>
          <div className="flex items-center gap-1.5 border-b border-amber-500/20 bg-amber-500/10 px-3.5 py-2 text-[11.5px] text-amber-700 dark:text-amber-300">
            <AlertTriangle size={13} className="shrink-0" />
            <span className="truncate">
              {pick('图表语法解析失败，已展示源码：', 'Mermaid parse failed, showing source: ')}
              {error}
            </span>
          </div>
          <pre className="overflow-x-auto bg-[#12141c] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-zinc-100">
            <code>{code}</code>
          </pre>
        </div>
      ) : rendering || !diagram ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--ink-3)]">
          <Loader2 size={15} className="animate-spin text-[var(--accent)]" />
          <span>{pick('正在渲染图表…', 'Rendering diagram…')}</span>
        </div>
      ) : (
        <div
          onDoubleClick={() => setExpanded(true)}
          title={pick('双击或点击右上角「放大」可全屏缩放查看', 'Double-click or click Expand to zoom')}
          className="group/mmd relative overflow-x-auto bg-[var(--surface-solid)] p-4"
        >
          <div
            className="mx-auto flex justify-center [&_svg]:h-auto [&_svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: diagram.svg }}
          />
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)]/90 px-2.5 py-1 text-[11px] font-medium text-[var(--ink-2)] opacity-0 shadow-xs backdrop-blur-md transition group-hover/mmd:opacity-100 hover:text-[var(--accent)]"
          >
            <Maximize2 size={11} />
            {pick('全屏查看', 'Fullscreen')}
          </button>
        </div>
      )}

      {expanded && diagram && (
        <MermaidLightbox
          svg={diagram.svg}
          width={diagram.width}
          onClose={() => setExpanded(false)}
          onDownload={() => downloadSvg(diagram.svg)}
        />
      )}
    </div>
  );
}
