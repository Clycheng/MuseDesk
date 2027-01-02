export const MAX_SOURCE_RENDER_LINES = 1500;
export const MAX_HIGHLIGHT_SEGMENTS_PER_LINE = 40;

export interface HighlightSegment {
  readonly text: string;
  readonly match: boolean;
}

export interface SourceLineItem {
  readonly lineNumber: number;
  readonly text: string;
  readonly matched: boolean;
}

export interface TextSourceView {
  readonly totalLines: number;
  readonly activeQuery: string;
  readonly matchedLineCount: number;
  readonly visibleLines: readonly SourceLineItem[];
  readonly truncatedCount: number;
}

export function splitSourceLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return trimmed.split('\n');
}

export function splitHighlightSegments(line: string, query: string): HighlightSegment[] {
  const needle = query.trim();
  if (!needle || !line) return [{ text: line, match: false }];

  const lowerLine = line.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  if (!lowerNeedle) return [{ text: line, match: false }];

  const segments: HighlightSegment[] = [];
  let pos = 0;
  let matchCount = 0;

  while (pos < line.length) {
    if (matchCount >= MAX_HIGHLIGHT_SEGMENTS_PER_LINE) {
      segments.push({ text: line.slice(pos), match: false });
      return segments;
    }
    const idx = lowerLine.indexOf(lowerNeedle, pos);
    if (idx === -1 || idx >= line.length) {
      segments.push({ text: line.slice(pos), match: false });
      return segments;
    }
    if (idx > pos) segments.push({ text: line.slice(pos, idx), match: false });
    const end = Math.min(line.length, idx + lowerNeedle.length);
    segments.push({ text: line.slice(idx, end), match: true });
    matchCount += 1;
    pos = end;
  }

  return segments.length > 0 ? segments : [{ text: line, match: false }];
}

export function buildTextSourceView(opts: {
  text: string;
  query: string;
  onlyMatches: boolean;
  maxLines?: number;
}): TextSourceView {
  const rawLines = splitSourceLines(opts.text);
  const activeQuery = opts.query.trim();
  const lowerNeedle = activeQuery.toLowerCase();
  const cap = Math.max(1, opts.maxLines ?? MAX_SOURCE_RENDER_LINES);

  let matchedLineCount = 0;
  let totalCandidates = 0;
  const visibleLines: SourceLineItem[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const lineText = rawLines[i];
    const matched = Boolean(lowerNeedle) && lineText.toLowerCase().includes(lowerNeedle);
    if (matched) matchedLineCount += 1;
    if (opts.onlyMatches && lowerNeedle && !matched) continue;
    totalCandidates += 1;
    if (visibleLines.length < cap) {
      visibleLines.push({ lineNumber: i + 1, text: lineText, matched });
    }
  }

  return {
    totalLines: rawLines.length,
    activeQuery,
    matchedLineCount,
    visibleLines,
    truncatedCount: Math.max(0, totalCandidates - visibleLines.length),
  };
}

export function formatSourceLineCount(totalLines: number, isZh: boolean): string {
  return isZh ? `${totalLines} 行` : `${totalLines} ${totalLines === 1 ? 'line' : 'lines'}`;
}
