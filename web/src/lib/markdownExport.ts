const SECRET_TOKEN_RE = /\b(?:sk-ant-|sk-proj-|sk-|ghp_|gho_|ghu_|ghs_|github_pat_|xox[baprs]-|AIza|AKIA)[A-Za-z0-9._-]{6,}\b/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const pad2 = (n: number) => String(n).padStart(2, '0');

export interface RedactSensitiveOptions {
  preserveNewlines?: boolean;
}

export function stripControlChars(raw: string, opts?: { preserveNewlines?: boolean; replacement?: string }): string {
  const keepLines = Boolean(opts?.preserveNewlines);
  const replacement = opts?.replacement ?? (keepLines ? '' : ' ');
  const normalized = keepLines ? raw.replace(/\r\n?/g, '\n') : raw;
  let out = '';
  for (const ch of normalized) {
    const code = ch.charCodeAt(0);
    if (keepLines && (code === 0x0a || code === 0x09)) {
      out += ch;
      continue;
    }
    out += code <= 0x1f || code === 0x7f ? replacement : ch;
  }
  return out;
}

export function redactSensitiveTokens(raw: string, opts?: RedactSensitiveOptions): string {
  const keepLines = Boolean(opts?.preserveNewlines);
  return stripControlChars(raw, { preserveNewlines: keepLines, replacement: keepLines ? '' : ' ' })
    .replace(BEARER_TOKEN_RE, 'Bearer [REDACTED]')
    .replace(SECRET_TOKEN_RE, '[REDACTED]');
}

export function sanitizeMarkdownInline(raw: string): string {
  return redactSensitiveTokens(raw).replace(/\s+/g, ' ').trim();
}

export function sanitizeMarkdownHeading(raw: string | undefined, fallback: string): string {
  return sanitizeMarkdownInline(raw ?? '').replace(/^#+\s*/, '').trim() || fallback;
}

export function formatExportTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function buildSafeMarkdownFilename(prefix: string, rawName: string | undefined, fallbackSlug: string, nowMs = Date.now()): string {
  const d = new Date(Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now());
  const ymd = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  const rawSlug = stripControlChars(rawName ?? '', { replacement: '' })
    .replace(/\.\./g, '-').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  const slug = Array.from(rawSlug).slice(0, 40).join('').replace(/^[.-]+|[.-]+$/g, '') || fallbackSlug;
  return `${prefix}-${slug}-${ymd}.md`;
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): boolean {
  if (typeof document === 'undefined' || !document.body || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') {
    return false;
  }
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  try {
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    try { a.click(); } finally { document.body.removeChild(a); }
    return true;
  } catch { return false; } finally { URL.revokeObjectURL(url); }
}

export function downloadMarkdownFile(filename: string, content: string): boolean {
  return downloadTextFile(filename, content, 'text/markdown;charset=utf-8');
}
