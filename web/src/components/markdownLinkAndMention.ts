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
