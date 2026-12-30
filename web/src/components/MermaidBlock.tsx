import { AlertTriangle, Check, Code2, Copy, Download, Eye, Loader2, Maximize2, Workflow } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { MermaidLightbox } from './MermaidLightbox';
import {
  type CachedDiagram,
  diagramCache,
  downloadSvg,
  renderMermaidSerialized,
  usePrefersDark,
} from './mermaidRenderer';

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
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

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

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1500);
  };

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
            onClick={handleCopy}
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
