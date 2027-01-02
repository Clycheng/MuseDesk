export const CODE_BLOCK_COLLAPSE_THRESHOLD = 24;
export const CODE_BLOCK_PREVIEW_LINES = 16;

export interface BuildCodeBlockViewOptions {
  expanded: boolean;
  streaming?: boolean;
  collapseThreshold?: number;
  previewLines?: number;
}

export interface CodeBlockView {
  totalLines: number;
  isCollapsible: boolean;
  isCollapsed: boolean;
  visibleCode: string;
  hiddenLines: number;
}

export function normalizeCodeLang(lang: string): string {
  return lang.trim() || 'code';
}

function splitNormalizedLines(code: string): string[] {
  if (code.length === 0) return [];
  const normalized = code.replace(/\r\n/g, '\n');
  const body = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return body.length === 0 ? [''] : body.split('\n');
}

export function countCodeLines(code: string): number {
  return splitNormalizedLines(code).length;
}

export function buildCodeBlockView(code: string, opts: BuildCodeBlockViewOptions): CodeBlockView {
  const threshold = Math.max(1, Math.floor(opts.collapseThreshold ?? CODE_BLOCK_COLLAPSE_THRESHOLD));
  const preview = Math.max(1, Math.floor(opts.previewLines ?? CODE_BLOCK_PREVIEW_LINES));
  const lines = splitNormalizedLines(code);
  const totalLines = lines.length;
  const isCollapsible = !opts.streaming && totalLines > threshold;
  const isCollapsed = isCollapsible && !opts.expanded;

  if (!isCollapsed) {
    return { totalLines, isCollapsible, isCollapsed: false, visibleCode: code, hiddenLines: 0 };
  }

  const visibleCount = Math.min(preview, totalLines);
  return {
    totalLines,
    isCollapsible: true,
    isCollapsed: true,
    visibleCode: lines.slice(0, visibleCount).join('\n'),
    hiddenLines: totalLines - visibleCount,
  };
}

export function formatCodeLineCount(totalLines: number, isZh: boolean): string {
  if (isZh) return `${totalLines} 行`;
  return totalLines === 1 ? '1 line' : `${totalLines} lines`;
}
