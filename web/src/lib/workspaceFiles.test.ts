import { describe, expect, it } from 'vitest';
import {
  buildSimpleBreadcrumbs,
  CSV_PREVIEW_MAX_ROWS,
  extractUserMessageFileRefs,
  FILE_REF_HEADER,
  filterDelimitedRows,
  formatMessageWithFileRefs,
  getFileVisualKind,
  getOfficeDocInfo,
  isDelimitedTextFile,
  isDocOrSheetFile,
  isLocalImageExt,
  normalizeFileExt,
  parseDelimitedText,
  pathBasename,
} from '@/lib/workspaceFiles';

const pickEn = (_zh: string, en: string) => en;
const pickZh = (zh: string, _en: string) => zh;

describe('Wave 7Z: workspaceFiles barrel, delimitedText & workspaceFileRefs', () => {
  it('normalizes extensions and classifies image, office, delimited, and visual kinds accurately', () => {
    expect(normalizeFileExt('/Users/a/docs/Report.PDF')).toBe('pdf');
    expect(normalizeFileExt('C:\\work\\image.WEBP')).toBe('webp');
    expect(normalizeFileExt('.TSX')).toBe('tsx');
    expect(normalizeFileExt('README')).toBe('readme');
    expect(normalizeFileExt('/path/noext')).toBe('');

    expect(isLocalImageExt('hero.png')).toBe(true);
    expect(isLocalImageExt('diagram.svg')).toBe(true);
    expect(isLocalImageExt('notes.md')).toBe(false);

    expect(isDocOrSheetFile('budget.xlsx')).toBe(true);
    expect(isDocOrSheetFile('main.go')).toBe(false);

    expect(getFileVisualKind('sheet.csv')).toBe('spreadsheet');
    expect(getFileVisualKind('spec.docx')).toBe('word');
    expect(getFileVisualKind('deck.pptx')).toBe('presentation');
    expect(getFileVisualKind('guide.pdf')).toBe('pdf');
    expect(getFileVisualKind('README.md')).toBe('markdown');
    expect(getFileVisualKind('index.html')).toBe('html');
    expect(getFileVisualKind('app.log')).toBe('text');
    expect(getFileVisualKind('server.go')).toBe('code');
    expect(getFileVisualKind('archive.bin')).toBe('other');

    expect(getOfficeDocInfo('brief.docx')).toEqual({
      kind: 'word',
      badgeZh: 'Word 文档 · DOCX',
      badgeEn: 'Word Document · DOCX',
      extLabel: 'DOCX',
    });
    expect(getOfficeDocInfo('sales.xlsx')?.kind).toBe('excel');
    expect(getOfficeDocInfo('pitch.ppt')?.kind).toBe('ppt');
    expect(getOfficeDocInfo('notes.md')).toBeNull();

    expect(isDelimitedTextFile('metrics.csv')).toBe('csv');
    expect(isDelimitedTextFile('export.tsv')).toBe('tsv');
    expect(isDelimitedTextFile('data.bin', 'text/csv; charset=utf-8')).toBe('csv');
    expect(isDelimitedTextFile('data.bin', 'text/tab-separated-values')).toBe('tsv');
    expect(isDelimitedTextFile('notes.txt', 'text/plain')).toBeNull();
  });

  it('builds localized Simple Mode breadcrumbs, collapses deep nesting, and never leaks unmatched absolute paths', () => {
    const shortcuts = [
      { label: 'Home', path: '/Users/alice', kind: 'home' },
      { label: 'Workspace', path: '/Users/alice/work', kind: 'workspace' },
      { label: 'Downloads', path: '/Users/alice/Downloads', kind: 'downloads' },
    ];

    expect(pathBasename('/Users/alice/work/app/')).toBe('app');
    expect(pathBasename('/')).toBe('/');

    const shallow = buildSimpleBreadcrumbs('/Users/alice/work/sub', shortcuts, pickEn);
    expect(shallow.canGoUp).toBe(true);
    expect(shallow.matchedRootPath).toBe('/Users/alice/work');
    expect(shallow.items.map((i) => i.label)).toEqual(['Workspace', 'sub']);

    const deep = buildSimpleBreadcrumbs('/Users/alice/work/a/b/c', shortcuts, pickZh);
    expect(deep.canGoUp).toBe(true);
    expect(deep.items).toEqual([
      { label: '工作区', path: '/Users/alice/work' },
      { label: '…', path: '', collapsed: true },
      { label: 'b', path: '/Users/alice/work/a/b' },
      { label: 'c', path: '/Users/alice/work/a/b/c' },
    ]);

    const unmatched = buildSimpleBreadcrumbs('/Users/alice/secret/project', shortcuts, pickEn);
    expect(unmatched.canGoUp).toBe(false);
    expect(unmatched.matchedRootPath).toBeNull();
    expect(unmatched.items).toEqual([{ label: 'project', path: '' }]);
  });

  it('parses RFC-4180 CSV/TSV with UTF-8 BOM, quoted commas/newlines/escaped quotes, and filters with truncation', () => {
    const csv = '\ufeffName,Note,Score\r\n"Alice, Jr.","Line 1\n""Quoted""",98\r\nBob,Short\r\n,,\r\n';
    const parsed = parseDelimitedText(csv, ',');
    expect(parsed.headers).toEqual(['Name', 'Note', 'Score']);
    expect(parsed.columnCount).toBe(3);
    expect(parsed.totalRows).toBe(2);
    expect(parsed.rows[0]).toEqual(['Alice, Jr.', 'Line 1\n"Quoted"', '98']);
    expect(parsed.rows[1]).toEqual(['Bob', 'Short', '']);

    const tsv = 'Key\tVal\nalpha\t1\nbeta\t2\ngamma\t3';
    const tsvParsed = parseDelimitedText(tsv, '\t');
    expect(tsvParsed.rows).toHaveLength(3);

    const filtered = filterDelimitedRows(tsvParsed.rows, 'a', 1);
    expect(filtered.matchedCount).toBe(3);
    expect(filtered.truncated).toBe(true);
    expect(filtered.visibleRows).toEqual([['alpha', '1']]);
    expect(CSV_PREVIEW_MAX_ROWS).toBe(500);
  });

  it('round-trips formatted local file references and preserves plain messages untouched', () => {
    const formatted = formatMessageWithFileRefs('Please review both files', [
      { name: 'screen.png', path: '/tmp/screen.png' },
      { name: 'spec.md', path: '/tmp/spec.md' },
    ]);
    expect(formatted.startsWith(`${FILE_REF_HEADER}\n`)).toBe(true);

    const extracted = extractUserMessageFileRefs(formatted);
    expect(extracted.body).toBe('Please review both files');
    expect(extracted.refs).toEqual([
      { name: 'screen.png', path: '/tmp/screen.png', ext: 'png', isImage: true },
      { name: 'spec.md', path: '/tmp/spec.md', ext: 'md', isImage: false },
    ]);

    const enHeader = extractUserMessageFileRefs('[Referenced Local Files]\n- diff.ts (`/repo/diff.ts`)\n\nAudit this');
    expect(enHeader.refs).toHaveLength(1);
    expect(enHeader.refs[0].ext).toBe('ts');
    expect(enHeader.body).toBe('Audit this');

    const emptyTextFormatted = formatMessageWithFileRefs('   ', [{ name: '', path: '/repo/a.txt' }]);
    expect(emptyTextFormatted).toContain('- a.txt (`/repo/a.txt`)');
    expect(emptyTextFormatted).toContain('请查看以上引用的本机文件并协助处理。');

    expect(extractUserMessageFileRefs('plain message')).toEqual({ refs: [], body: 'plain message' });
  });
});
