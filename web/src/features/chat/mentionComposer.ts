export const MENTION_ALL_TOKEN = '全体成员';
export const MENTION_ALL_ALIASES = ['全体成员', '所有人', 'All'] as const;

export interface ActiveMentionQuery {
  start: number;
  end: number;
  query: string;
}

export interface MentionRange {
  start: number;
  end: number;
  label: string;
  isAll: boolean;
}

export interface MentionInsertionResult {
  text: string;
  cursorPos: number;
}

export type AtomicMentionKey = 'Backspace' | 'Delete' | 'ArrowLeft' | 'ArrowRight';

export interface AtomicMentionKeyResult {
  handled: boolean;
  text?: string;
  cursorPos?: number;
}

const EMAIL_LOCAL_RE = /[A-Za-z0-9._%+-]/;
const ALL_TRAILING_WORD_RE = /[A-Za-z0-9_.-]/;
const ASCII_WORD_RE = /[A-Za-z0-9_]/;
const WHITESPACE_RE = /\s/;
const MENTION_ALL_SEARCH_TERMS = ['全体成员', '所有人', 'all', 'everyone'];

export function matchesMentionAllQuery(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return MENTION_ALL_SEARCH_TERMS.some((term) => term.includes(q));
}

function countLeadingChar(line: string, ch: string): number {
  let n = 0;
  while (n < line.length && line[n] === ch) n++;
  return n;
}

/**
 * Masks fenced code blocks (``` / ~~~) and inline backtick code spans with equal-length
 * ASCII spaces while preserving newlines and UTF-16 indices 1:1.
 */
function maskCodeSpansPreservingOffsets(raw: string): string {
  if (!raw || (!raw.includes('`') && !raw.includes('~'))) return raw;
  const lines = raw.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/^[ \t]+/, '');
    if (inFence) {
      const n = countLeadingChar(trimmed, fenceChar);
      if (n >= fenceLen && trimmed.slice(n).trim() === '') {
        inFence = false;
      }
      lines[i] = ' '.repeat(line.length);
      continue;
    }
    const backticks = countLeadingChar(trimmed, '`');
    if (backticks >= 3) {
      inFence = true;
      fenceChar = '`';
      fenceLen = backticks;
      lines[i] = ' '.repeat(line.length);
      continue;
    }
    const tildes = countLeadingChar(trimmed, '~');
    if (tildes >= 3) {
      inFence = true;
      fenceChar = '~';
      fenceLen = tildes;
      lines[i] = ' '.repeat(line.length);
    }
  }

  const joined = lines.join('\n');
  if (!joined.includes('`')) return joined;

  // Operate directly on UTF-16 code units so indices match string positions 1:1.
  const out = new Array<string>(joined.length);
  for (let i = 0; i < joined.length; i++) out[i] = joined[i];

  let i = 0;
  while (i < joined.length) {
    if (joined[i] !== '`') {
      i++;
      continue;
    }
    const tickStart = i;
    while (i < joined.length && joined[i] === '`') i++;
    const tickCount = i - tickStart;
    let closePos = -1;
    let j = i;
    while (j < joined.length) {
      if (joined[j] !== '`') {
        j++;
        continue;
      }
      const runStart = j;
      while (j < joined.length && joined[j] === '`') j++;
      if (j - runStart === tickCount) {
        closePos = j;
        break;
      }
    }
    if (closePos > tickStart) {
      for (let k = tickStart; k < closePos; k++) {
        if (out[k] !== '\n') out[k] = ' ';
      }
      i = closePos;
    }
  }
  return out.join('');
}

export function findActiveMentionQuery(text: string, cursorPos: number): ActiveMentionQuery | null {
  const pos = Math.max(0, Math.min(cursorPos, text.length));
  for (let i = pos - 1; i >= 0; i--) {
    const ch = text[i];
    if (WHITESPACE_RE.test(ch)) return null;
    if (ch === '@') {
      if (i > 0 && !WHITESPACE_RE.test(text[i - 1])) {
        return null;
      }
      return {
        start: i,
        end: pos,
        query: text.slice(i + 1, pos),
      };
    }
  }
  return null;
}

export function applyMentionInsertion(
  text: string,
  cursorPos: number,
  mentionName: string,
): MentionInsertionResult {
  const pos = Math.max(0, Math.min(cursorPos, text.length));
  const active = findActiveMentionQuery(text, pos);
  const token = `@${mentionName} `;

  if (active) {
    const before = text.slice(0, active.start);
    const after = text.slice(active.end);
    return {
      text: `${before}${token}${after}`,
      cursorPos: before.length + token.length,
    };
  }

  const before = text.slice(0, pos);
  const after = text.slice(pos);
  const prefix = before.length > 0 && !WHITESPACE_RE.test(before[before.length - 1]) ? ' ' : '';
  return {
    text: `${before}${prefix}${token}${after}`,
    cursorPos: before.length + prefix.length + token.length,
  };
}

export function findMentionRanges(text: string, memberNames: string[]): MentionRange[] {
  if (!text || !text.includes('@')) return [];
  const masked = maskCodeSpansPreservingOffsets(text);
  if (!masked.includes('@')) return [];

  const consumed = new Uint8Array(masked.length);
  const ranges: MentionRange[] = [];

  // Pass 1: Broadcast-all tokens (@全体成员, @所有人, word-bounded @All)
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] !== '@') continue;
    if (i > 0 && EMAIL_LOCAL_RE.test(masked[i - 1])) continue;

    let matchLen = 0;
    if (masked.startsWith('全体成员', i + 1)) {
      matchLen = 1 + '全体成员'.length;
    } else if (masked.startsWith('所有人', i + 1)) {
      matchLen = 1 + '所有人'.length;
    } else if (masked.slice(i + 1, i + 4).toLowerCase() === 'all') {
      const nextChar = masked[i + 4];
      if (nextChar === undefined || !ALL_TRAILING_WORD_RE.test(nextChar)) {
        matchLen = 4;
      }
    }

    if (matchLen > 0) {
      const end = i + matchLen;
      for (let k = i; k < end; k++) consumed[k] = 1;
      ranges.push({
        start: i,
        end,
        label: text.slice(i, end),
        isAll: true,
      });
    }
  }

  // Pass 2: Individual member mentions sorted by descending length to prevent prefix truncation
  const uniqueNames = Array.from(
    new Set(memberNames.map((n) => n.trim()).filter((n) => n.length > 0)),
  ).sort((a, b) => b.length - a.length);

  for (const name of uniqueNames) {
    const needle = `@${name}`;
    const endsWithASCIIWord = ASCII_WORD_RE.test(name[name.length - 1]);
    let offset = 0;
    while (offset < masked.length) {
      const idx = masked.indexOf(needle, offset);
      if (idx < 0) break;
      offset = idx + 1;
      if (idx > 0 && EMAIL_LOCAL_RE.test(masked[idx - 1])) continue;
      const end = idx + needle.length;
      if (endsWithASCIIWord && end < masked.length && ASCII_WORD_RE.test(masked[end])) {
        continue;
      }
      let overlapped = false;
      for (let k = idx; k < end; k++) {
        if (consumed[k]) {
          overlapped = true;
          break;
        }
      }
      if (overlapped) continue;
      for (let k = idx; k < end; k++) consumed[k] = 1;
      ranges.push({
        start: idx,
        end,
        label: text.slice(idx, end),
        isAll: false,
      });
    }
  }

  ranges.sort((a, b) => a.start - b.start);
  return ranges;
}

export function hasBroadcastAllInInput(text: string): boolean {
  return findMentionRanges(text, []).some((r) => r.isAll);
}

export function computeAtomicMentionKeyDown(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  key: AtomicMentionKey,
  memberNames: string[],
): AtomicMentionKeyResult {
  if (selectionStart !== selectionEnd) {
    return { handled: false };
  }
  const ranges = findMentionRanges(text, memberNames);
  if (ranges.length === 0) {
    return { handled: false };
  }

  const pos = selectionStart;
  if (key === 'Backspace') {
    const hit = ranges.find((r) => pos === r.end || (pos === r.end + 1 && text[r.end] === ' '));
    if (!hit) return { handled: false };
    return {
      handled: true,
      text: `${text.slice(0, hit.start)}${text.slice(pos)}`,
      cursorPos: hit.start,
    };
  }

  if (key === 'Delete') {
    const hit = ranges.find((r) => pos === r.start);
    if (!hit) return { handled: false };
    const deleteEnd = text[hit.end] === ' ' ? hit.end + 1 : hit.end;
    return {
      handled: true,
      text: `${text.slice(0, hit.start)}${text.slice(deleteEnd)}`,
      cursorPos: hit.start,
    };
  }

  if (key === 'ArrowLeft') {
    const target = pos - 1;
    const hit = ranges.find((r) => target > r.start && target < r.end);
    if (!hit) return { handled: false };
    return {
      handled: true,
      cursorPos: hit.start,
    };
  }

  if (key === 'ArrowRight') {
    const target = pos + 1;
    const hit = ranges.find((r) => target > r.start && target < r.end);
    if (!hit) return { handled: false };
    return {
      handled: true,
      cursorPos: hit.end,
    };
  }

  return { handled: false };
}
