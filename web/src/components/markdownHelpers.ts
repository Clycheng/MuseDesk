export type MarkdownSegment =
  | { kind: 'text'; raw: string }
  | { kind: 'code'; lang: string; code: string; streaming?: boolean };

export interface MarkdownHeading {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

export interface MentionToken {
  kind: 'text' | 'mention' | 'broadcast';
  value: string;
}

const BROADCAST_PATTERN = /^@(?:全体成员|所有人|all)$/i;
const PROTOCOL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function normalizePosixAbsolute(input: string): string | null {
  const replaced = input.replace(/\\/g, '/').trim();
  if (!replaced.startsWith('/') || replaced.includes('\0')) return null;
  const segments: string[] = [];
  for (const part of replaced.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return `/${segments.join('/')}`;
}

function dirnamePosix(absPath: string): string {
  const idx = absPath.lastIndexOf('/');
  if (idx <= 0) return '/';
  return absPath.slice(0, idx);
}

function isStrictlyInsideRoot(candidatePath: string, normalizedRoot: string): boolean {
  if (normalizedRoot === '/') {
    return candidatePath.length > 1 && candidatePath.startsWith('/');
  }
  return candidatePath.startsWith(`${normalizedRoot}/`);
}

/**
 * Resolves a relative or workspace-contained `.md`/`.markdown` link against `currentFilePath`
 * (or `workspaceRoot`), normalizing POSIX segments and strictly enforcing `workspaceRoot` containment.
 * Returns `null` for protocol URLs, non-markdown paths, or any path traversal escaping `workspaceRoot`.
 */
export function resolveSafeWorkspaceDocLink(
  href: string,
  currentFilePath?: string,
  workspaceRoot?: string,
): string | null {
  const rawHref = href.trim();
  if (!rawHref || rawHref.includes('\0') || rawHref.startsWith('//')) return null;
  if (PROTOCOL_SCHEME_RE.test(rawHref)) return null;

  const normRoot = workspaceRoot ? normalizePosixAbsolute(workspaceRoot) : null;
  if (!normRoot) return null;

  const pathOnly = rawHref.split('#')[0].split('?')[0].trim();
  if (!pathOnly) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0')) return null;

  const posixHref = decoded.replace(/\\/g, '/');
  if (PROTOCOL_SCHEME_RE.test(posixHref) || posixHref.startsWith('//')) return null;
  if (!MARKDOWN_EXT_RE.test(posixHref)) return null;

  let candidateRaw: string;
  if (posixHref.startsWith('/')) {
    candidateRaw = posixHref;
  } else {
    const normCurrent = currentFilePath ? normalizePosixAbsolute(currentFilePath) : null;
    const baseDir =
      normCurrent && isStrictlyInsideRoot(normCurrent, normRoot)
        ? dirnamePosix(normCurrent)
        : normRoot;
    candidateRaw = `${baseDir === '/' ? '' : baseDir}/${posixHref}`;
  }

  const resolved = normalizePosixAbsolute(candidateRaw);
  if (!resolved || !isStrictlyInsideRoot(resolved, normRoot)) return null;
  if (!MARKDOWN_EXT_RE.test(resolved)) return null;
  return resolved;
}

/**
 * Sorts mention names by length descending so shorter prefixes (e.g. `测试`)
 * never truncate longer names (e.g. `测试工程师`).
 */
export function sortMentionNamesDesc(names: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const name of names) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }
  return unique.sort((a, b) => b.length - a.length);
}

function isAsciiEmailLeft(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9._%+-]/.test(ch));
}

function isAsciiWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9_]/.test(ch));
}

function isEmailDomainTail(text: string, endIndex: number): boolean {
  return text[endIndex] === '.' && /[A-Za-z]/.test(text[endIndex + 1] || '');
}

/**
 * Tokenizes plain text into normal text, descending-length `@agent` mentions, and broadcast
 * mentions (`@全体成员`, `@所有人`, `@All` case-insensitive) while guarding ASCII email/word boundaries.
 */
export function tokenizeMentions(text: string, agentNames: string[]): MentionToken[] {
  if (!text.includes('@')) {
    return [{ kind: 'text', value: text }];
  }

  const sortedAgents = sortMentionNamesDesc(agentNames);
  const candidates: Array<{ length: number; pattern: string; isBroadcast: boolean }> = [
    { length: 4, pattern: '全体成员', isBroadcast: true },
    { length: 3, pattern: '所有人', isBroadcast: true },
    { length: 3, pattern: '[Aa][Ll][Ll]', isBroadcast: true },
  ];

  for (const name of sortedAgents) {
    if (/^(?:全体成员|所有人|all)$/i.test(name)) continue;
    candidates.push({
      length: name.length,
      pattern: escapeRegExp(name),
      isBroadcast: false,
    });
  }

  candidates.sort((a, b) => b.length - a.length || (a.isBroadcast === b.isBroadcast ? 0 : a.isBroadcast ? -1 : 1));
  const mentionRe = new RegExp(`@(?:${candidates.map((c) => c.pattern).join('|')})`, 'g');

  const tokens: MentionToken[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = mentionRe.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    const prevChar = start > 0 ? text[start - 1] : undefined;
    const nextChar = text[end];
    const endsWithAsciiWord = isAsciiWordChar(raw[raw.length - 1]);

    const blockedLeft = isAsciiEmailLeft(prevChar);
    const blockedRight =
      endsWithAsciiWord && (isAsciiWordChar(nextChar) || isEmailDomainTail(text, end));

    if (blockedLeft || blockedRight) {
      mentionRe.lastIndex = start + 1;
      continue;
    }

    if (start > cursor) {
      tokens.push({ kind: 'text', value: text.slice(cursor, start) });
    }
    tokens.push({
      kind: BROADCAST_PATTERN.test(raw) ? 'broadcast' : 'mention',
      value: raw,
    });
    cursor = end;
  }

  if (cursor < text.length) {
    tokens.push({ kind: 'text', value: text.slice(cursor) });
  }
  return tokens;
}
