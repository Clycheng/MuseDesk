import { AlertTriangle, Loader2, Maximize2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { MermaidBlockHeader } from './MermaidBlockHeader';
import { MermaidLightbox } from './MermaidLightbox';
import {
  buildMermaidCacheKey, canShowMermaidDiagramActions, formatMermaidError, resolveMermaidViewState,
} from './mermaidBlockLogic';
import { exportMermaidSvgToPng, type MermaidCopyStatus, type MermaidPngStatus } from './mermaidExport';
import {
  type CachedDiagram, diagramCache, downloadSvg, renderMermaidSerialized, usePrefersDark,
} from './mermaidRenderer';

const SUCCESS_RESET_MS = 1500;
const FAILED_RESET_MS = 3000;

export function MermaidBlock({ code, streaming = false }: { code: string; streaming?: boolean }) {
  const { pick } = useT();
  const isDark = usePrefersDark();
  const blockId = useId();
  const trimmed = code.trim();
  const cacheKey = buildMermaidCacheKey(trimmed, isDark);

  const [diagram, setDiagram] = useState<CachedDiagram | null>(() => diagramCache.get(cacheKey) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState<boolean>(() => !streaming && !diagramCache.has(cacheKey));
  const [mode, setMode] = useState<'diagram' | 'code'>('diagram');
  const [copyStatus, setCopyStatus] = useState<MermaidCopyStatus>('idle');
  const [pngStatus, setPngStatus] = useState<MermaidPngStatus>('idle');
  const [expanded, setExpanded] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const pngTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) { window.clearTimeout(copyTimerRef.current); copyTimerRef.current = null; }
      if (pngTimerRef.current !== null) { window.clearTimeout(pngTimerRef.current); pngTimerRef.current = null; }
    };
  }, []);

  useEffect(() => {
    if (streaming || !trimmed) { setRendering(false); return; }
    const cached = diagramCache.get(cacheKey);
    if (cached) { setDiagram(cached); setError(null); setRendering(false); return; }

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
          setError(formatMermaidError(err));
          setRendering(false);
        });
    }, 60);

    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [trimmed, isDark, streaming, cacheKey]);

  const handleCopy = async () => {
    let ok = false;
    try { ok = await copyTextWithFallback(code); } catch { ok = false; }
    if (!mountedRef.current) return;
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopyStatus(ok ? 'copied' : 'failed');
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      if (mountedRef.current) setCopyStatus('idle');
    }, ok ? SUCCESS_RESET_MS : FAILED_RESET_MS);
  };

  const handleDownloadPng = async () => {
    if (!diagram || pngStatus === 'exporting') return;
    if (pngTimerRef.current !== null) { window.clearTimeout(pngTimerRef.current); pngTimerRef.current = null; }
    setPngStatus('exporting');
    let ok = false;
    try { ok = await exportMermaidSvgToPng({ svg: diagram.svg, width: diagram.width, height: diagram.height, isDark }); } catch { ok = false; }
    if (!mountedRef.current) return;
    if (pngTimerRef.current !== null) window.clearTimeout(pngTimerRef.current);
    setPngStatus(ok ? 'done' : 'failed');
    pngTimerRef.current = window.setTimeout(() => {
      pngTimerRef.current = null;
      if (mountedRef.current) setPngStatus('idle');
    }, ok ? SUCCESS_RESET_MS : FAILED_RESET_MS);
  };

  const hasDiagram = Boolean(diagram);
  const showDiagramActions = canShowMermaidDiagramActions({ streaming, mode, error, hasDiagram });
  const viewState = resolveMermaidViewState({ streaming, mode, error, rendering, hasDiagram });

  return (
    <div
      data-mermaid-block={blockId}
      className="my-2.5 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-xs"
    >
      {MermaidBlockHeader({
        streaming, mode, error, hasDiagram, showDiagramActions, copyStatus, pngStatus, pick,
        onSelectMode: setMode, onExpand: () => setExpanded(true),
        onDownload: () => diagram && downloadSvg(diagram.svg),
        onDownloadPng: () => void handleDownloadPng(),
        onCopy: () => void handleCopy(),
      })}

      {(copyStatus === 'failed' || pngStatus === 'failed') && (
        <div role="status" data-mermaid-status={pngStatus === 'failed' ? 'png-failed' : 'copy-failed'} className="border-b border-amber-500/20 bg-amber-500/10 px-3.5 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {pngStatus === 'failed'
            ? pick('PNG 导出失败，请改用「下载 SVG」', 'PNG export failed — try "Download SVG" instead')
            : pick('剪贴板不可用，请手动选中源码复制', 'Clipboard unavailable — select source code to copy manually')}
        </div>
      )}

      {viewState === 'streaming' || viewState === 'code' ? (
        <pre className={`overflow-x-auto bg-[#12141c] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed ${viewState === 'streaming' ? 'text-zinc-200' : 'text-zinc-100'}`}>
          <code>{code}</code>
        </pre>
      ) : viewState === 'error' ? (
        <div>
          <div className="flex items-center gap-1.5 border-b border-amber-500/20 bg-amber-500/10 px-3.5 py-2 text-[11.5px] text-amber-700 dark:text-amber-300">
            <AlertTriangle size={13} className="shrink-0" />
            <span className="truncate">{pick('图表语法解析失败，已展示源码：', 'Mermaid parse failed, showing source: ')}{error}</span>
          </div>
          <pre className="overflow-x-auto bg-[#12141c] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-zinc-100">
            <code>{code}</code>
          </pre>
        </div>
      ) : viewState === 'loading' || !diagram ? (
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
          <div className="mx-auto flex justify-center [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: diagram.svg }} />
          <button
            type="button" onClick={() => setExpanded(true)}
            className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)]/90 px-2.5 py-1 text-[11px] font-medium text-[var(--ink-2)] opacity-0 shadow-xs backdrop-blur-md transition group-hover/mmd:opacity-100 hover:text-[var(--accent)]"
          >
            <Maximize2 size={11} />
            {pick('全屏查看', 'Fullscreen')}
          </button>
        </div>
      )}

      {expanded && diagram && (
        <MermaidLightbox
          svg={diagram.svg} width={diagram.width} onClose={() => setExpanded(false)}
          onDownload={() => downloadSvg(diagram.svg)} onDownloadPng={() => void handleDownloadPng()} pngStatus={pngStatus}
        />
      )}
    </div>
  );
}
