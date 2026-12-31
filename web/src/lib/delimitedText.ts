export const CSV_PREVIEW_MAX_ROWS = 500;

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
      if (i + 1 < text.length && text[i + 1] === '\n') i++;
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

  return { headers, rows: dataRows, columnCount, totalRows: dataRows.length };
}

export function filterDelimitedRows(
  rows: string[][],
  query: string,
  maxRows = CSV_PREVIEW_MAX_ROWS,
): FilteredDelimitedRows {
  const q = query.trim().toLowerCase();
  const matched = q ? rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(q))) : rows;
  const matchedCount = matched.length;
  const truncated = matchedCount > maxRows;
  return {
    visibleRows: truncated ? matched.slice(0, maxRows) : matched,
    matchedCount,
    truncated,
  };
}
