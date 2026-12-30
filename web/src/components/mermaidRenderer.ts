import { useEffect, useState } from 'react';

export interface CachedDiagram {
  svg: string;
  width: number;
  height: number;
}

const MAX_CACHE_ENTRIES = 64;
export const diagramCache = new Map<string, CachedDiagram>();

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

export function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => mod.default);
  }
  return mermaidPromise;
}

export function usePrefersDark(): boolean {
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

export function renderMermaidSerialized(code: string, isDark: boolean): Promise<CachedDiagram> {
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

export function downloadSvg(svg: string) {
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
