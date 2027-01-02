export const MERMAID_PNG_SCALE = 2;
export const MERMAID_PNG_PADDING = 24;
export const MERMAID_PNG_MAX_EDGE = 4096;
export const MERMAID_PNG_LIGHT_BG = '#ffffff';
export const MERMAID_PNG_DARK_BG = '#14171f';

export type MermaidCopyStatus = 'idle' | 'copied' | 'failed';
export type MermaidPngStatus = 'idle' | 'exporting' | 'done' | 'failed';
export interface SvgDimensions { width: number; height: number; }
export interface PngExportLayout {
  canvasWidth: number; canvasHeight: number;
  drawX: number; drawY: number; drawWidth: number; drawHeight: number; effectiveScale: number;
}

const DEFAULT_W = 800;
const DEFAULT_H = 450;
const SVG_OPEN_TAG_RE = /<svg\b([^>]*)>/i;
const VIEWBOX_RE = /\bviewBox=["']\s*[-+]?(?:\d+\.?\d*|\.\d+)[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)[\s,]+(\d+\.?\d*|\.\d+)[\s,]+(\d+\.?\d*|\.\d+)\s*["']/i;
const WIDTH_ATTR_RE = /\bwidth=["']\s*(\d+\.?\d*|\.\d+)(?:px)?\s*["']/i;
const HEIGHT_ATTR_RE = /\bheight=["']\s*(\d+\.?\d*|\.\d+)(?:px)?\s*["']/i;

const pos = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export function parseSvgDimensions(svg: string, fallbackWidth?: number, fallbackHeight?: number): SvgDimensions {
  const openTag = SVG_OPEN_TAG_RE.exec(svg)?.[1] ?? '';
  const vb = VIEWBOX_RE.exec(openTag);
  const vbW = vb ? pos(Number(vb[1])) : 0;
  const vbH = vb ? pos(Number(vb[2])) : 0;
  if (vbW > 0 && vbH > 0) return { width: vbW, height: vbH };
  const attrW = pos(Number(WIDTH_ATTR_RE.exec(openTag)?.[1]));
  const attrH = pos(Number(HEIGHT_ATTR_RE.exec(openTag)?.[1]));
  if (attrW > 0 && attrH > 0) return { width: attrW, height: attrH };
  return { width: pos(fallbackWidth) || DEFAULT_W, height: pos(fallbackHeight) || DEFAULT_H };
}

export function computePngExportLayout(
  width: number, height: number, opts?: { scale?: number; padding?: number; maxEdge?: number },
): PngExportLayout {
  const baseW = pos(width) || DEFAULT_W;
  const baseH = pos(height) || DEFAULT_H;
  const scale = pos(opts?.scale) || MERMAID_PNG_SCALE;
  const padding = typeof opts?.padding === 'number' && Number.isFinite(opts.padding) && opts.padding >= 0 ? opts.padding : MERMAID_PNG_PADDING;
  const maxEdge = pos(opts?.maxEdge) || MERMAID_PNG_MAX_EDGE;
  const logicalW = baseW + padding * 2;
  const logicalH = baseH + padding * 2;
  const rawMax = Math.max(logicalW * scale, logicalH * scale);
  const effectiveScale = rawMax > maxEdge ? scale * (maxEdge / rawMax) : scale;
  const canvasWidth = Math.max(1, Math.min(maxEdge, Math.round(logicalW * effectiveScale)));
  const canvasHeight = Math.max(1, Math.min(maxEdge, Math.round(logicalH * effectiveScale)));
  const drawWidth = Math.max(1, Math.round(baseW * effectiveScale));
  const drawHeight = Math.max(1, Math.round(baseH * effectiveScale));
  return {
    canvasWidth, canvasHeight, drawWidth, drawHeight, effectiveScale,
    drawX: Math.round((canvasWidth - drawWidth) / 2), drawY: Math.round((canvasHeight - drawHeight) / 2),
  };
}

export function normalizeMermaidSvgForRaster(svg: string, width: number, height: number): string {
  const match = SVG_OPEN_TAG_RE.exec(svg);
  if (!match) return svg;
  const w = Math.max(1, Math.round(pos(width) || DEFAULT_W));
  const h = Math.max(1, Math.round(pos(height) || DEFAULT_H));
  let attrs = match[1].replace(/\s+\b(?:width|height)=["'][^"']*["']/gi, '');
  if (!/\bxmlns=["'][^"']+["']/i.test(attrs)) attrs = ` xmlns="http://www.w3.org/2000/svg"${attrs}`;
  return svg.replace(SVG_OPEN_TAG_RE, `<svg${attrs} width="${w}" height="${h}">`);
}

export function buildSvgDataUrl(normalizedSvg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalizedSvg)}`;
}

function triggerAnchorDownload(href: string, filename: string, revokeUrl: boolean): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  try {
    const a = document.createElement('a');
    a.href = href; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    try { a.click(); } finally { document.body.removeChild(a); }
    return true;
  } catch { return false; } finally {
    if (revokeUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(href);
  }
}

function loadSvgImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    } catch { resolve(null); }
  });
}

export async function exportMermaidSvgToPng(opts: {
  svg: string; width?: number; height?: number; isDark: boolean; filename?: string;
}): Promise<boolean> {
  if (typeof document === 'undefined' || !document.body || typeof Image === 'undefined') return false;
  try {
    const dims = parseSvgDimensions(opts.svg, opts.width, opts.height);
    const layout = computePngExportLayout(dims.width, dims.height);
    const dataUrl = buildSvgDataUrl(normalizeMermaidSvgForRaster(opts.svg, dims.width, dims.height));
    const img = await loadSvgImage(dataUrl);
    if (!img) return false;
    const canvas = document.createElement('canvas');
    canvas.width = layout.canvasWidth; canvas.height = layout.canvasHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = opts.isDark ? MERMAID_PNG_DARK_BG : MERMAID_PNG_LIGHT_BG;
    ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight);
    ctx.drawImage(img, layout.drawX, layout.drawY, layout.drawWidth, layout.drawHeight);
    const filename = opts.filename || `musedesk-diagram-${Date.now()}.png`;
    if (typeof canvas.toBlob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = await new Promise<Blob | null>((resolve) => {
        try { canvas.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); }
      });
      if (blob) return triggerAnchorDownload(URL.createObjectURL(blob), filename, true);
    }
    if (typeof canvas.toDataURL === 'function') {
      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.startsWith('data:image/png')) return triggerAnchorDownload(pngUrl, filename, false);
    }
    return false;
  } catch { return false; }
}
