import { GRADS } from '@/lib/constants';

/**
 * 12-color high-contrast avatar gradient palette.
 * Indices 0..5 match GRADS[0..5] verbatim so existing curated/user grad selections stay unchanged.
 */
export const AVATAR_PALETTE: ReadonlyArray<readonly [string, string]> = [
  ...GRADS,
  ['#818cf8', '#4338ca'],
  ['#fb923c', '#ea580c'],
  ['#f472b6', '#be185d'],
  ['#38bdf8', '#0369a1'],
  ['#c084fc', '#6d28d9'],
  ['#2dd4bf', '#0f766e'],
];

const BUILTIN_BRAND_PREFIXES = ['musedesk', 'unitpulse'];
const LEADING_SEP_RE = /^[\s\-_·•/:：|—]+/;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

/** Deterministic unsigned 32-bit FNV-1a hash (always >= 0). */
export function stableHash32(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Resolves a guaranteed in-bounds AVATAR_PALETTE index.
 * Invalid, negative, NaN, non-integer, or out-of-range explicitGrad values safely fall back to stableHash32(rawId).
 */
export function resolveAvatarGradIndex(rawId: string, explicitGrad?: number | null): number {
  if (
    typeof explicitGrad === 'number' &&
    Number.isFinite(explicitGrad) &&
    Number.isInteger(explicitGrad) &&
    explicitGrad >= 0 &&
    explicitGrad < AVATAR_PALETTE.length
  ) {
    return explicitGrad;
  }
  return stableHash32(rawId || 'default') % AVATAR_PALETTE.length;
}

function stripKnownPrefixes(name: string, workspaceName?: string): string {
  const prefixes = [...BUILTIN_BRAND_PREFIXES];
  const cleanWs = (workspaceName || '').trim();
  if (cleanWs.length >= 2) {
    prefixes.unshift(cleanWs.toLowerCase());
  }

  let current = name.trim();
  let changed = true;
  while (changed && current) {
    changed = false;
    const lower = current.toLowerCase();
    for (const prefix of prefixes) {
      if (lower.startsWith(prefix)) {
        const nextChar = current.slice(prefix.length, prefix.length + 1);
        if (/^[a-z0-9]+$/.test(prefix) && nextChar && /^[a-z]$/.test(nextChar)) {
          continue;
        }
        const rest = current.slice(prefix.length).replace(LEADING_SEP_RE, '');
        if (rest) {
          current = rest;
          changed = true;
          break;
        }
      }
    }
  }
  return current;
}

/**
 * Extracts 1–2 high-signal characters for an avatar after stripping redundant brand/workspace prefixes.
 * Examples:
 * - "MuseDesk前端工程师" -> "前端"
 * - "MuseDesk 负责人" -> "负责"
 * - "MuseDesk UI UX" -> "UI"
 * - "顾言" -> "顾言"
 */
export function extractAvatarGlyph(name: string, workspaceName?: string): string {
  const raw = (name || '').trim();
  if (!raw) return '?';

  const stripped = stripKnownPrefixes(raw, workspaceName);
  const candidate = stripped || raw;

  const firstToken = candidate.split(/[\s\-_·•/:：|—]+/).filter(Boolean)[0] || candidate;
  const firstChars = Array.from(firstToken);

  if (firstChars.some((ch) => CJK_RE.test(ch))) {
    const cjkRun = firstChars.filter((ch) => CJK_RE.test(ch));
    return cjkRun.slice(0, 2).join('') || firstChars.slice(0, 2).join('');
  }

  const words = candidate.split(/[\s\-_·•/:：|—]+/).filter(Boolean);
  if (words.length >= 2) {
    const firstWord = words[0];
    if (/^[A-Za-z0-9]{2}$/.test(firstWord)) {
      return firstWord.toUpperCase();
    }
    return `${Array.from(words[0])[0] || ''}${Array.from(words[1])[0] || ''}`.toUpperCase();
  }

  if (firstChars.length <= 2) {
    return firstToken.toUpperCase();
  }
  return firstChars.slice(0, 2).join('').toUpperCase();
}
