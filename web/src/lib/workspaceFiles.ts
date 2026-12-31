import { normalizeFileExt } from './workspaceFileRefs';

export {
  CSV_PREVIEW_MAX_ROWS,
  filterDelimitedRows,
  parseDelimitedText,
  type FilteredDelimitedRows,
  type ParsedDelimitedTable,
} from './delimitedText';
export {
  buildSimpleBreadcrumbs,
  extractUserMessageFileRefs,
  FILE_REF_HEADER,
  formatMessageWithFileRefs,
  isLocalImageExt,
  normalizeFileExt,
  pathBasename,
  type SimpleBreadcrumbItem,
  type SimpleBreadcrumbsResult,
} from './workspaceFileRefs';

export const MAX_UPLOAD_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB
export const UPLOAD_SINGLE_FRAME_MAX = 4 * 1024 * 1024; // 4 MiB
export const UPLOAD_CHUNK_BYTES = 1024 * 1024; // 1 MiB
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
