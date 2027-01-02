import { redactSensitiveTokens, stripControlChars } from '@/lib/markdownExport';
import { stripInlineMarkdown } from './markdownHelpers';

const CSV_FORMULA_TRIGGER_RE = /^[ \t\r\n]*[=+\-@]|^[\t\r]/;
const CSV_NEEDS_QUOTE_RE = /[",\r\n]/;
const pad2 = (n: number) => String(n).padStart(2, '0');

export function cleanTableCellText(raw: string): string {
  const plain = stripInlineMarkdown(raw);
  return redactSensitiveTokens(plain).replace(/\s+/g, ' ').trim();
}

export function neutralizeCsvFormula(value: string): string {
  return CSV_FORMULA_TRIGGER_RE.test(value) ? `'${value}` : value;
}

export function escapeCsvCell(value: string): string {
  const safe = neutralizeCsvFormula(value);
  return CSV_NEEDS_QUOTE_RE.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function buildNormalizedMatrix(headers: string[], rows: string[][]): string[][] {
  if (headers.length === 0) return [];
  const headerRow = headers.map((h) => cleanTableCellText(h));
  const bodyRows = rows.map((row) => headers.map((_, colIdx) => cleanTableCellText(row[colIdx] ?? '')));
  return [headerRow, ...bodyRows];
}

export function buildTableTsv(headers: string[], rows: string[][]): string {
  return buildNormalizedMatrix(headers, rows)
    .map((row) => row.map((cell) => cell.replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n');
}

export function buildSafeTableCsv(headers: string[], rows: string[][]): string {
  const body = buildNormalizedMatrix(headers, rows)
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\r\n');
  return `\uFEFF${body}`;
}

export function buildTableCsvFilename(headers: string[], nowMs = Date.now()): string {
  const d = new Date(Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now());
  const ymd = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  const firstHeader = headers.map((h) => cleanTableCellText(h)).find((h) => h.length > 0) ?? '';
  const rawSlug = stripControlChars(firstHeader, { replacement: '' })
    .replace(/\.\./g, '-')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  const slug = Array.from(rawSlug).slice(0, 32).join('').replace(/^[.-]+|[.-]+$/g, '') || 'table';
  return `musedesk-table-${slug}-${ymd}.csv`;
}

export function formatTableDimensions(rowCount: number, colCount: number, isZh: boolean): string {
  if (isZh) return `${rowCount} 行 × ${colCount} 列`;
  const rowWord = rowCount === 1 ? 'row' : 'rows';
  const colWord = colCount === 1 ? 'col' : 'cols';
  return `${rowCount} ${rowWord} × ${colCount} ${colWord}`;
}
