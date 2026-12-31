import type { ReferencedLocalFile } from '../types/musedesk';

export interface SimpleBreadcrumbItem {
  label: string;
  path: string;
  collapsed?: boolean;
}

export interface SimpleBreadcrumbsResult {
  items: SimpleBreadcrumbItem[];
  canGoUp: boolean;
  matchedRootPath: string | null;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif', 'bmp', 'ico']);

export function normalizeFileExt(nameOrExt: string): string {
  const s = (nameOrExt || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('/') || s.includes('\\')) {
    const base = s.split(/[\\/]/).pop() || '';
    const dot = base.lastIndexOf('.');
    return dot >= 0 ? base.slice(dot + 1) : '';
  }
  if (s.startsWith('.')) return s.slice(1);
  if (s.includes('.')) {
    const dot = s.lastIndexOf('.');
    return dot >= 0 ? s.slice(dot + 1) : '';
  }
  return s;
}

export function isLocalImageExt(nameOrExt: string): boolean {
  return IMAGE_EXTS.has(normalizeFileExt(nameOrExt));
}

function stripTrailingSlashes(p: string): string {
  if (!p) return '';
  const normalized = p.replace(/\\/g, '/');
  return normalized === '/' ? '/' : normalized.replace(/\/+$/, '');
}

export function pathBasename(p: string): string {
  const clean = stripTrailingSlashes(p);
  if (!clean || clean === '/') return clean;
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function localizedShortcutRootName(shortcut: { label: string; kind: string }, pick: (zh: string, en: string) => string): string {
  switch (shortcut.kind) {
    case 'workspace':
      return pick('工作区', 'Workspace');
    case 'desktop':
      return pick('桌面', 'Desktop');
    case 'downloads':
      return pick('下载', 'Downloads');
    case 'pictures':
      return pick('图片', 'Pictures');
    case 'documents':
      return pick('文稿', 'Documents');
    default:
      return shortcut.label || pick('文件夹', 'Folder');
  }
}

/**
 * Builds relative breadcrumbs for Simple Mode without ever exposing raw absolute paths in DOM labels.
 */
export function buildSimpleBreadcrumbs(
  currentPath: string,
  shortcuts: Array<{ label: string; path: string; kind: string }>,
  pick: (zh: string, en: string) => string,
): SimpleBreadcrumbsResult {
  const curNorm = stripTrailingSlashes(currentPath);
  if (!curNorm) return { items: [], canGoUp: false, matchedRootPath: null };

  let best: { label: string; path: string; kind: string; norm: string } | null = null;
  for (const s of shortcuts) {
    if (s.kind === 'home' || !s.path) continue;
    const norm = stripTrailingSlashes(s.path);
    if (!norm) continue;
    if (curNorm === norm || curNorm.startsWith(`${norm}/`)) {
      if (!best || norm.length > best.norm.length) best = { ...s, norm };
    }
  }

  if (!best) {
    const base = pathBasename(curNorm) || pick('当前文件夹', 'Current folder');
    return { items: [{ label: base, path: '' }], canGoUp: false, matchedRootPath: null };
  }

  const rootLabel = localizedShortcutRootName(best, pick);
  const rel = curNorm === best.norm ? '' : curNorm.slice(best.norm.length + 1);
  const relSegments = rel ? rel.split('/').filter(Boolean) : [];
  const fullItems: SimpleBreadcrumbItem[] = [{ label: rootLabel, path: best.path }];
  let acc = best.norm;
  for (const seg of relSegments) {
    acc = `${acc}/${seg}`;
    fullItems.push({ label: seg, path: acc });
  }

  if (fullItems.length > 3) {
    return {
      items: [fullItems[0], { label: '…', path: '', collapsed: true }, fullItems[fullItems.length - 2], fullItems[fullItems.length - 1]],
      canGoUp: relSegments.length > 0,
      matchedRootPath: best.path,
    };
  }
  return { items: fullItems, canGoUp: relSegments.length > 0, matchedRootPath: best.path };
}

export const FILE_REF_HEADER = '[引用本机文件]';
const FILE_REF_HEADER_RE = /^\[(?:引用本机文件|Referenced Local Files)\]\r?\n/;
const FILE_REF_LINE_RE = /^- (.+?) \(`([^`\r\n]+)`\)$/;

export function formatMessageWithFileRefs(text: string, refs: ReferencedLocalFile[]): string {
  const cleanText = text.trim();
  if (!refs || refs.length === 0) return cleanText;

  const lines = refs.map((ref) => {
    const safeName = (ref.name || pathBasename(ref.path) || 'file').replace(/[\r\n`]/g, ' ').trim();
    const safePath = ref.path.replace(/[\r\n`]/g, '').trim();
    return `- ${safeName} (\`${safePath}\`)`;
  });
  const body = cleanText || '请查看以上引用的本机文件并协助处理。';
  return `${FILE_REF_HEADER}\n${lines.join('\n')}\n\n${body}`;
}

export function extractUserMessageFileRefs(rawText: string): { refs: ReferencedLocalFile[]; body: string } {
  if (!rawText || !FILE_REF_HEADER_RE.test(rawText)) return { refs: [], body: rawText };
  const rest = rawText.replace(FILE_REF_HEADER_RE, '');
  const lines = rest.split(/\r?\n/);
  const refs: ReferencedLocalFile[] = [];
  let idx = 0;
  while (idx < lines.length) {
    const m = lines[idx].match(FILE_REF_LINE_RE);
    if (!m) break;
    const name = m[1].trim();
    const path = m[2].trim();
    const ext = normalizeFileExt(name || path);
    refs.push({ name, path, ext: ext || undefined, isImage: isLocalImageExt(name || path) });
    idx++;
  }
  if (refs.length === 0) return { refs: [], body: rawText };
  while (idx < lines.length && lines[idx].trim() === '') idx++;
  return { refs, body: lines.slice(idx).join('\n') };
}
