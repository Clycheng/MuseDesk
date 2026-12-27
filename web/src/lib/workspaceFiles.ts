import type { ReferencedLocalFile } from '../types/musedesk';

export const MAX_UPLOAD_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB
export const UPLOAD_SINGLE_FRAME_MAX = 4 * 1024 * 1024; // 4 MiB
export const UPLOAD_CHUNK_BYTES = 1024 * 1024; // 1 MiB
export const CSV_PREVIEW_MAX_ROWS = 500;
export const MAX_REFERENCED_FILES = 5;

export type FileVisualKind =
  | 'spreadsheet'
  | 'word'
  | 'presentation'
  | 'pdf'
  | 'markdown'
  | 'html'
  | 'text'
  | 'code'
  | 'other';

export interface OfficeDocInfo {
  kind: 'word' | 'excel' | 'ppt';
  badgeZh: string;
  badgeEn: string;
  extLabel: string;
}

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

export interface ParsedDelimitedTable {
  headers: string[];
  rows: string[][];
  columnCount: number;
  totalRows: number;
}

export interface FilteredDelimitedRows {
  visibleRows: string[][];
  matchedCount: number;
  truncated: boolean;
}

const DOC_OR_SHEET_EXTS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'csv',
  'tsv',
  'md',
  'markdown',
  'txt',
  'rtf',
  'html',
  'htm',
  'json',
  'pages',
  'numbers',
  'key',
]);

const SPREADSHEET_EXTS = new Set(['csv', 'tsv', 'xlsx', 'xls', 'numbers']);
const WORD_EXTS = new Set(['docx', 'doc', 'pages', 'rtf']);
const PRESENTATION_EXTS = new Set(['pptx', 'ppt', 'key']);
const CODE_EXTS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'go',
  'py',
  'rs',
  'java',
  'kt',
  'swift',
  'c',
  'cc',
  'cpp',
  'h',
  'hpp',
  'rb',
  'php',
  'sql',
  'sh',
  'zsh',
  'bash',
  'json',
  'jsonl',
  'yaml',
  'yml',
  'toml',
  'ini',
  'xml',
  'css',
  'scss',
]);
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

export function isDocOrSheetFile(nameOrExt: string): boolean {
  return DOC_OR_SHEET_EXTS.has(normalizeFileExt(nameOrExt));
}

export function getFileVisualKind(nameOrExt: string): FileVisualKind {
  const ext = normalizeFileExt(nameOrExt);
  if (!ext) return 'other';
  if (SPREADSHEET_EXTS.has(ext)) return 'spreadsheet';
  if (WORD_EXTS.has(ext)) return 'word';
  if (PRESENTATION_EXTS.has(ext)) return 'presentation';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'txt' || ext === 'log') return 'text';
  if (CODE_EXTS.has(ext)) return 'code';
  return 'other';
}

export function getOfficeDocInfo(nameOrExt: string): OfficeDocInfo | null {
  const ext = normalizeFileExt(nameOrExt);
  if (ext === 'docx' || ext === 'doc') {
    return {
      kind: 'word',
      badgeZh: `Word 文档 · ${ext.toUpperCase()}`,
      badgeEn: `Word Document · ${ext.toUpperCase()}`,
      extLabel: ext.toUpperCase(),
    };
  }
  if (ext === 'xlsx' || ext === 'xls') {
    return {
      kind: 'excel',
      badgeZh: `Excel 表格 · ${ext.toUpperCase()}`,
      badgeEn: `Excel Spreadsheet · ${ext.toUpperCase()}`,
      extLabel: ext.toUpperCase(),
    };
  }
  if (ext === 'pptx' || ext === 'ppt') {
    return {
      kind: 'ppt',
      badgeZh: `PowerPoint 演示文稿 · ${ext.toUpperCase()}`,
      badgeEn: `PowerPoint Deck · ${ext.toUpperCase()}`,
      extLabel: ext.toUpperCase(),
    };
  }
  return null;
}

export function isDelimitedTextFile(ext: string, mimeType?: string): 'csv' | 'tsv' | null {
  const e = normalizeFileExt(ext);
  if (e === 'csv') return 'csv';
  if (e === 'tsv') return 'tsv';
  const m = (mimeType || '').toLowerCase();
  if (m.includes('text/csv')) return 'csv';
  if (m.includes('tab-separated-values')) return 'tsv';
  return null;
}

function stripTrailingSlashes(p: string): string {
  if (!p) return '';
  const normalized = p.replace(/\\/g, '/');
  if (normalized === '/') return '/';
  return normalized.replace(/\/+$/, '');
}

export function pathBasename(p: string): string {
  const clean = stripTrailingSlashes(p);
  if (!clean || clean === '/') return clean;
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function localizedShortcutRootName(
  shortcut: { label: string; kind: string },
  pick: (zh: string, en: string) => string,
): string {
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
  if (!curNorm) {
    return { items: [], canGoUp: false, matchedRootPath: null };
  }

  // Match longest visible non-home shortcut root
  let best: { label: string; path: string; kind: string; norm: string } | null = null;
  for (const s of shortcuts) {
    if (s.kind === 'home' || !s.path) continue;
    const norm = stripTrailingSlashes(s.path);
    if (!norm) continue;
    if (curNorm === norm || curNorm.startsWith(`${norm}/`)) {
      if (!best || norm.length > best.norm.length) {
        best = { ...s, norm };
      }
    }
  }

  if (!best) {
    const base = pathBasename(curNorm) || pick('当前文件夹', 'Current folder');
    return {
      items: [{ label: base, path: '' }],
      canGoUp: false,
      matchedRootPath: null,
    };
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

  // Collapse intermediate segments when depth exceeds 3 levels (root + >2 subdirs)
  if (fullItems.length > 3) {
    const collapsed: SimpleBreadcrumbItem[] = [
      fullItems[0],
      { label: '…', path: '', collapsed: true },
      fullItems[fullItems.length - 2],
      fullItems[fullItems.length - 1],
    ];
    return {
      items: collapsed,
      canGoUp: relSegments.length > 0,
      matchedRootPath: best.path,
    };
  }

  return {
    items: fullItems,
    canGoUp: relSegments.length > 0,
    matchedRootPath: best.path,
  };
}

/**
 * Zero-dependency RFC-4180 CSV/TSV parser supporting UTF-8 BOM, quoted fields,
 * embedded delimiters/newlines, "" quote escaping, and uneven column padding.
 */
export function parseDelimitedText(raw: string, delimiter: ',' | '\t'): ParsedDelimitedTable {
  if (!raw) {
    return { headers: [], rows: [], columnCount: 0, totalRows: 0 };
  }
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const parsedRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      parsedRows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      parsedRows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    parsedRows.push(row);
  }

  // Drop trailing completely empty rows
  while (parsedRows.length > 0 && parsedRows[parsedRows.length - 1].every((c) => c === '')) {
    parsedRows.pop();
  }

  if (parsedRows.length === 0) {
    return { headers: [], rows: [], columnCount: 0, totalRows: 0 };
  }

  let columnCount = 0;
  for (const r of parsedRows) {
    if (r.length > columnCount) columnCount = r.length;
  }

  const rawHeaders = parsedRows[0];
  const headers: string[] = [];
  for (let c = 0; c < columnCount; c++) {
    headers.push(rawHeaders[c] !== undefined ? rawHeaders[c] : '');
  }

  const dataRows: string[][] = [];
  for (let r = 1; r < parsedRows.length; r++) {
    const cur = parsedRows[r];
    if (cur.length === columnCount) {
      dataRows.push(cur);
    } else {
      const padded = cur.slice();
      while (padded.length < columnCount) padded.push('');
      dataRows.push(padded);
    }
  }

  return {
    headers,
    rows: dataRows,
    columnCount,
    totalRows: dataRows.length,
  };
}

export function filterDelimitedRows(
  rows: string[][],
  query: string,
  maxRows = CSV_PREVIEW_MAX_ROWS,
): FilteredDelimitedRows {
  const q = query.trim().toLowerCase();
  const matched = q
    ? rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(q)))
    : rows;
  const matchedCount = matched.length;
  const truncated = matchedCount > maxRows;
  return {
    visibleRows: truncated ? matched.slice(0, maxRows) : matched,
    matchedCount,
    truncated,
  };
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

export function extractUserMessageFileRefs(rawText: string): {
  refs: ReferencedLocalFile[];
  body: string;
} {
  if (!rawText || !FILE_REF_HEADER_RE.test(rawText)) {
    return { refs: [], body: rawText };
  }
  const rest = rawText.replace(FILE_REF_HEADER_RE, '');
  const lines = rest.split(/\r?\n/);
  const refs: ReferencedLocalFile[] = [];
  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx];
    const m = line.match(FILE_REF_LINE_RE);
    if (!m) break;
    const name = m[1].trim();
    const path = m[2].trim();
    const ext = normalizeFileExt(name || path);
    refs.push({
      name,
      path,
      ext: ext || undefined,
      isImage: isLocalImageExt(name || path),
    });
    idx++;
  }
  if (refs.length === 0) {
    return { refs: [], body: rawText };
  }
  while (idx < lines.length && lines[idx].trim() === '') {
    idx++;
  }
  const body = lines.slice(idx).join('\n');
  return { refs, body };
}
