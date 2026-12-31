export const EMAIL_LOCAL_RE = /[A-Za-z0-9._%+-]/;
const ALL_TRAILING_WORD_RE = /[A-Za-z0-9_.-]/;

function countLeadingChar(line: string, ch: string): number {
  let n = 0;
  while (n < line.length && line[n] === ch) n++;
  return n;
}

export function maskFencedCodeLines(raw: string): string {
  const lines = raw.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/^[ \t]+/, '');
    if (inFence) {
      const n = countLeadingChar(trimmed, fenceChar);
      if (n >= fenceLen && trimmed.slice(n).trim() === '') inFence = false;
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

  return lines.join('\n');
}

export function maskInlineBackticks(joined: string): string {
  if (!joined.includes('`')) return joined;

  // Operate directly on UTF-16 code units so indices match string positions 1:1.
  const out = new Array<string>(joined.length);
  for (let i = 0; i < joined.length; i++) out[i] = joined[i];

  let i = 0;
  while (i < joined.length) {
    if (joined[i] !== '`') { i++; continue; }
    const tickStart = i;
    while (i < joined.length && joined[i] === '`') i++;
    const tickCount = i - tickStart;
    let closePos = -1;
    let j = i;
    while (j < joined.length) {
      if (joined[j] !== '`') { j++; continue; }
      const runStart = j;
      while (j < joined.length && joined[j] === '`') j++;
      if (j - runStart === tickCount) { closePos = j; break; }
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

/**
 * Masks fenced code blocks (``` / ~~~) and inline backtick code spans with equal-length
 * ASCII spaces while preserving newlines and UTF-16 indices 1:1.
 */
export function maskCodeSpansPreservingOffsets(raw: string): string {
  if (!raw || (!raw.includes('`') && !raw.includes('~'))) return raw;
  return maskInlineBackticks(maskFencedCodeLines(raw));
}

export function matchBroadcastAllAt(masked: string, atIndex: number): number {
  if (masked[atIndex] !== '@') return 0;
  if (atIndex > 0 && EMAIL_LOCAL_RE.test(masked[atIndex - 1])) return 0;
  if (masked.startsWith('全体成员', atIndex + 1)) return 1 + '全体成员'.length;
  if (masked.startsWith('所有人', atIndex + 1)) return 1 + '所有人'.length;
  if (masked.slice(atIndex + 1, atIndex + 4).toLowerCase() === 'all') {
    const nextChar = masked[atIndex + 4];
    if (nextChar === undefined || !ALL_TRAILING_WORD_RE.test(nextChar)) return 4;
  }
  return 0;
}
