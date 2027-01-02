import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSafeTableCsv,
  buildTableCsvFilename,
  buildTableTsv,
  cleanTableCellText,
  escapeCsvCell,
  formatTableDimensions,
  neutralizeCsvFormula,
} from '@/components/markdownTableExport';
import { downloadMarkdownFile, downloadTextFile } from '@/lib/markdownExport';

describe('Wave 17C: markdownTableExport & downloadTextFile (pure Node)', () => {
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true });
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('cleans inline markdown, redacts secret tokens, and collapses tabs/newlines', () => {
    const raw = '**重点** `sk-proj-secret123456` [文档](https://example.com) ~~旧值~~ *斜体*<br/>Bearer abcdefgh123456\t第二段';
    const cleaned = cleanTableCellText(raw);
    expect(cleaned).toBe('重点 [REDACTED] 文档 旧值 斜体 Bearer [REDACTED] 第二段');
    expect(cleaned).not.toContain('sk-proj-secret123456');
    expect(cleaned).not.toContain('abcdefgh123456');
    expect(cleaned).not.toMatch(/[\t\r\n]/);
  });

  it('serializes ragged rows into aligned TSV without broken columns', () => {
    const tsv = buildTableTsv(
      ['**字段**', '状态', '备注'],
      [
        ['`ghp_1234567890abcd`', '通过'],
        ['第二行', '失败', '含逗号, 与 "引号"', '多余列'],
      ],
    );
    expect(tsv).toBe([
      '字段\t状态\t备注',
      '[REDACTED]\t通过\t',
      '第二行\t失败\t含逗号, 与 "引号"',
    ].join('\n'));
  });

  it('neutralizes CSV formula injection (OWASP CWE-1236) and applies UTF-8 BOM + RFC 4180 quoting', () => {
    expect(neutralizeCsvFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvFormula('+1+1')).toBe("'+1+1");
    expect(neutralizeCsvFormula('-flag')).toBe("'-flag");
    expect(neutralizeCsvFormula('@cmd')).toBe("'@cmd");
    expect(neutralizeCsvFormula('  =HYPERLINK("http://x")')).toBe('\'  =HYPERLINK("http://x")');
    expect(neutralizeCsvFormula('\t123')).toBe("'\t123");
    expect(neutralizeCsvFormula('\r123')).toBe("'\r123");
    expect(neutralizeCsvFormula('普通文本')).toBe('普通文本');

    expect(escapeCsvCell('a, "b"')).toBe('"a, ""b"""');
    expect(escapeCsvCell('=1+1,2')).toBe('"\'=1+1,2"');

    const csv = buildSafeTableCsv(
      ['命令', '说明'],
      [
        ['-rf', '包含, 逗号与 "双引号"'],
        ['=CMD()', '令牌 `sk-ant-abc123456789`'],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1)).toBe([
      '命令,说明',
      "'-rf,\"包含, 逗号与 \"\"双引号\"\"\"",
      "'=CMD(),令牌 [REDACTED]",
    ].join('\r\n'));
  });

  it('builds safe CSV filenames and formats ZH/EN dimensions with accurate singular/plural and EN 0 CJK', () => {
    const fixedDate = new Date(2027, 0, 2, 12, 0, 0).getTime();
    expect(buildTableCsvFilename(['**指标名称**', '数值'], fixedDate)).toBe('musedesk-table-指标名称-20270102.csv');
    expect(buildTableCsvFilename(['../../etc/passwd', 'col2'], fixedDate)).toBe('musedesk-table-etc-passwd-20270102.csv');
    expect(buildTableCsvFilename(['   ', ''], fixedDate)).toBe('musedesk-table-table-20270102.csv');

    const longHeader = 'a'.repeat(50);
    expect(buildTableCsvFilename([longHeader], fixedDate)).toBe(`musedesk-table-${'a'.repeat(32)}-20270102.csv`);

    expect(formatTableDimensions(1, 1, true)).toBe('1 行 × 1 列');
    expect(formatTableDimensions(5, 3, true)).toBe('5 行 × 3 列');
    expect(formatTableDimensions(1, 1, false)).toBe('1 row × 1 col');
    expect(formatTableDimensions(1, 3, false)).toBe('1 row × 3 cols');
    expect(formatTableDimensions(4, 1, false)).toBe('4 rows × 1 col');
    expect(formatTableDimensions(4, 3, false)).toBe('4 rows × 3 cols');
    expect(formatTableDimensions(4, 3, false)).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('downloads text/markdown files via downloadTextFile and always cleans up DOM node and object URL', () => {
    Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true });
    expect(downloadTextFile('a.csv', 'x', 'text/csv;charset=utf-8')).toBe(false);

    const createdBlobs: Blob[] = [];
    const createUrl = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:mock-1';
    });
    const revokeUrl = vi.fn();
    URL.createObjectURL = createUrl as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeUrl;

    const click = vi.fn();
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const anchor = { href: '', download: '', style: { display: '' }, click };
    Object.defineProperty(globalThis, 'document', {
      value: { createElement: vi.fn(() => anchor), body: { appendChild, removeChild } },
      configurable: true,
    });

    expect(downloadTextFile('report.csv', '\uFEFFa,b', 'text/csv;charset=utf-8')).toBe(true);
    expect(anchor.download).toBe('report.csv');
    expect(createdBlobs[0].type).toBe('text/csv;charset=utf-8');
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(click).toHaveBeenCalledTimes(1);
    expect(removeChild).toHaveBeenCalledWith(anchor);
    expect(revokeUrl).toHaveBeenCalledWith('blob:mock-1');

    expect(downloadMarkdownFile('notes.md', '# hi')).toBe(true);
    expect(createdBlobs[1].type).toBe('text/markdown;charset=utf-8');

    // Still removes anchor and revokes object URL even if click() throws
    click.mockImplementationOnce(() => { throw new Error('blocked'); });
    expect(downloadTextFile('fail.csv', 'x', 'text/csv;charset=utf-8')).toBe(false);
    expect(removeChild).toHaveBeenCalledTimes(3);
    expect(revokeUrl).toHaveBeenCalledTimes(3);
  });
});
