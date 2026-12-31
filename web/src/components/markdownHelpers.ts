export {
  type MentionToken,
  resolveSafeWorkspaceDocLink,
  sortMentionNamesDesc,
  tokenizeMentions,
} from './markdownLinkAndMention';

export type MarkdownSegment =
  | { kind: 'text'; raw: string }
  | { kind: 'code'; lang: string; code: string; streaming?: boolean };

export interface MarkdownHeading {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

export function splitCodeSegments(text: string): MarkdownSegment[] {
  const out: MarkdownSegment[] = [];
  const closedRe = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = closedRe.exec(text)) !== null) {
    if (match.index > last) {
      out.push({ kind: 'text', raw: text.slice(last, match.index) });
    }
    out.push({
      kind: 'code',
      lang: (match[1] || '').trim(),
      code: match[2].replace(/\r?\n$/, ''),
    });
    last = match.index + match[0].length;
  }

  if (last < text.length) {
    const tail = text.slice(last);
    const unclosed = /^([\s\S]*?)```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*)$/.exec(tail);
    if (unclosed) {
      if (unclosed[1]) {
        out.push({ kind: 'text', raw: unclosed[1] });
      }
      out.push({
        kind: 'code',
        lang: (unclosed[2] || '').trim(),
        code: unclosed[3],
        streaming: true,
      });
    } else {
      out.push({ kind: 'text', raw: tail });
    }
  }

  return out;
}

function isEscapedAt(str: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === '\\'; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/**
 * Splits a GFM table row into trimmed cells while preserving escaped pipes (`\|` -> `|`).
 */
export function splitTableRow(line: string): string[] {
  let inner = line.trim();
  if (inner.startsWith('|')) {
    inner = inner.slice(1);
  }
  if (inner.endsWith('|') && !isEscapedAt(inner, inner.length - 1)) {
    inner = inner.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      current += '|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

export function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

/**
 * Strips lightweight inline markdown syntax for clean TOC labels and anchor slugs.
 */
export function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/<[bB][rR]\s*\/?>/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildBaseHeadingSlug(plainText: string): string {
  const normalized = plainText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `md-h-${normalized || 'section'}`;
}

export function createHeadingSlugger(): (rawHeadingText: string) => { text: string; id: string } {
  const counts = new Map<string, number>();
  return (rawHeadingText: string) => {
    const text = stripInlineMarkdown(rawHeadingText);
    const base = buildBaseHeadingSlug(text);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}-${seen + 1}`;
    return { text, id };
  };
}

/**
 * Extracts H1–H3 headings outside fenced code blocks with deterministic stable `md-h-*` IDs.
 */
export function extractMarkdownHeadings(text: string): MarkdownHeading[] {
  const segments = splitCodeSegments(text);
  const nextSlug = createHeadingSlugger();
  const headings: MarkdownHeading[] = [];

  for (const seg of segments) {
    if (seg.kind !== 'text') continue;
    for (const line of seg.raw.split('\n')) {
      const m = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (!m) continue;
      const level = m[1].length as 1 | 2 | 3;
      const { text: plain, id } = nextSlug(m[2]);
      headings.push({ level, text: plain, id });
    }
  }
  return headings;
}
