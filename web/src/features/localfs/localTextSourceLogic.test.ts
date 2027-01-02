import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileText } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { LocalFilePreviewHeader } from './LocalFilePreviewHeader';
import { LocalTextSourceViewer } from './LocalTextSourceViewer';
import {
  buildTextSourceView,
  formatSourceLineCount,
  MAX_HIGHLIGHT_SEGMENTS_PER_LINE,
  MAX_SOURCE_RENDER_LINES,
  splitHighlightSegments,
  splitSourceLines,
} from './localTextSourceLogic';

describe('Wave 19A: localTextSourceLogic & LocalTextSourceViewer SSR (pure Node)', () => {
  afterEach(() => {
    setSsrLocaleOverride(null);
  });

  it('splits lines with CRLF/CR normalization and strips only a single trailing newline', () => {
    expect(splitSourceLines('')).toEqual([]);
    expect(splitSourceLines('a\r\nb\rc\n')).toEqual(['a', 'b', 'c']);
    expect(splitSourceLines('a\n\n')).toEqual(['a', '']);
    expect(splitSourceLines('single')).toEqual(['single']);
  });

  it('highlights case-insensitively with pure substring search (regex metachars safe) and caps segments at 40', () => {
    const segs = splitHighlightSegments('Error: a.*(b) matched A.*(B)!', 'a.*(b)');
    expect(segs.filter((s) => s.match).map((s) => s.text)).toEqual(['a.*(b)', 'A.*(B)']);
    expect(segs.map((s) => s.text).join('')).toBe('Error: a.*(b) matched A.*(B)!');

    // Bracket / invalid regex sequences never throw
    expect(splitHighlightSegments('hit [unclosed( pattern', '[unclosed(')).toEqual([
      { text: 'hit ', match: false },
      { text: '[unclosed(', match: true },
      { text: ' pattern', match: false },
    ]);

    // Caps highlighted matches at MAX_HIGHLIGHT_SEGMENTS_PER_LINE (40)
    const dense = 'x,'.repeat(MAX_HIGHLIGHT_SEGMENTS_PER_LINE + 15);
    const capped = splitHighlightSegments(dense, 'x');
    expect(capped.filter((s) => s.match).length).toBe(MAX_HIGHLIGHT_SEGMENTS_PER_LINE);
    expect(capped.map((s) => s.text).join('')).toBe(dense);
  });

  it('preserves original 1-based line numbers when filtering matches and truncates beyond 1500 lines', () => {
    const sample = ['alpha', 'beta ERROR', 'gamma', 'delta error', 'omega'].join('\n');
    const filtered = buildTextSourceView({ text: sample, query: 'ERROR', onlyMatches: true });
    expect(filtered.totalLines).toBe(5);
    expect(filtered.matchedLineCount).toBe(2);
    expect(filtered.visibleLines.map((l) => l.lineNumber)).toEqual([2, 4]);
    expect(filtered.truncatedCount).toBe(0);

    const huge = Array.from({ length: MAX_SOURCE_RENDER_LINES + 25 }, (_, i) => `line-${i + 1}`).join('\n');
    const capped = buildTextSourceView({ text: huge, query: '', onlyMatches: false });
    expect(capped.totalLines).toBe(MAX_SOURCE_RENDER_LINES + 25);
    expect(capped.visibleLines.length).toBe(MAX_SOURCE_RENDER_LINES);
    expect(capped.truncatedCount).toBe(25);
  });

  it('formats line count in ZH and singular/plural EN with 0 CJK in EN', () => {
    expect(formatSourceLineCount(1, true)).toBe('1 行');
    expect(formatSourceLineCount(42, true)).toBe('42 行');
    expect(formatSourceLineCount(1, false)).toBe('1 line');
    expect(formatSourceLineCount(0, false)).toBe('0 lines');
    expect(formatSourceLineCount(12, false)).toBe('12 lines');
    expect(/[\u4e00-\u9fff]/.test(formatSourceLineCount(12, false))).toBe(false);
  });

  it('renders LocalTextSourceViewer and copy-failed header in ZH and EN with Spec §4 microcopy and security guardrails', () => {
    const huge = Array.from({ length: MAX_SOURCE_RENDER_LINES + 3 }, (_, i) => `row ${i + 1}`).join('\n');

    setSsrLocaleOverride('zh-CN');
    const zhHtml = renderToStaticMarkup(createElement(LocalTextSourceViewer, { text: huge, fileKey: '/tmp/a.log' }));
    expect(zhHtml).toContain('data-testid="file-source-pre"');
    expect(zhHtml).toContain('select-none');
    expect(zhHtml).toContain('搜索文件内容…');
    expect(zhHtml).toContain('行号');
    expect(zhHtml).toContain('自动换行');
    expect(zhHtml).toContain('1503 行');
    expect(zhHtml).toContain('文件较大，已展示前 1500 行（其余 3 行可通过搜索过滤或下载查看）');

    const zhHeaderFailed = renderToStaticMarkup(
      createElement(LocalFilePreviewHeader, {
        viewer: { open: true, name: 'a.log', path: '/tmp/a.log', ext: '.log', mimeType: 'text/plain', size: 10, isText: true, textContent: 'hi', dataUrl: '', loading: false, error: '' },
        isSimple: false, headerBoxClass: '', HeaderIcon: FileText, canRender: false, showRendered: false,
        isHTML: false, delimitedKind: null, canExpand: true, viewMode: 'source', viewport: 'desktop',
        expanded: false, copyStatus: 'failed', canCite: false, showCiteButton: false,
        onChangeViewMode: () => {}, onChangeViewport: () => {}, onToggleExpanded: () => {},
        onCopyText: () => {}, onCiteCurrent: () => {}, onClose: () => {},
      }),
    );
    expect(zhHeaderFailed).toContain('复制失败');

    setSsrLocaleOverride('en');
    const enHtml = renderToStaticMarkup(createElement(LocalTextSourceViewer, { text: huge, fileKey: '/tmp/a.log' }));
    expect(enHtml).toContain('Search in file…');
    expect(enHtml).toContain('Lines');
    expect(enHtml).toContain('Wrap lines');
    expect(enHtml).toContain('1503 lines');
    expect(enHtml).toContain('Large file: showing first 1500 lines (3 omitted — filter by search or download)');
    expect(/[\u4e00-\u9fff]/.test(enHtml)).toBe(false);

    const enHeaderFailed = renderToStaticMarkup(
      createElement(LocalFilePreviewHeader, {
        viewer: { open: true, name: 'a.log', path: '/tmp/a.log', ext: '.log', mimeType: 'text/plain', size: 10, isText: true, textContent: 'hi', dataUrl: '', loading: false, error: '' },
        isSimple: false, headerBoxClass: '', HeaderIcon: FileText, canRender: false, showRendered: false,
        isHTML: false, delimitedKind: null, canExpand: true, viewMode: 'source', viewport: 'desktop',
        expanded: false, copyStatus: 'failed', canCite: false, showCiteButton: false,
        onChangeViewMode: () => {}, onChangeViewport: () => {}, onToggleExpanded: () => {},
        onCopyText: () => {}, onCiteCurrent: () => {}, onClose: () => {},
      }),
    );
    expect(enHeaderFailed).toContain('Copy failed');
    expect(/[\u4e00-\u9fff]/.test(enHeaderFailed)).toBe(false);

    // Static security verification: 0 dynamic RegExp and 0 dangerouslySetInnerHTML
    const dir = dirname(fileURLToPath(import.meta.url));
    expect(readFileSync(resolve(dir, 'localTextSourceLogic.ts'), 'utf8')).not.toContain('new RegExp');
    expect(readFileSync(resolve(dir, 'LocalTextSourceViewer.tsx'), 'utf8')).not.toContain('dangerouslySetInnerHTML');
  });
});
