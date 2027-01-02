import { describe, expect, it } from 'vitest';
import {
  buildCodeBlockView,
  CODE_BLOCK_COLLAPSE_THRESHOLD,
  CODE_BLOCK_PREVIEW_LINES,
  countCodeLines,
  formatCodeLineCount,
  normalizeCodeLang,
} from './markdownCodeBlockLogic';

describe('Wave 17A: markdownCodeBlockLogic (pure Node)', () => {
  it('normalizes language labels and counts lines accurately across CRLF and trailing newlines', () => {
    expect(normalizeCodeLang('  ts  ')).toBe('ts');
    expect(normalizeCodeLang('   ')).toBe('code');
    expect(normalizeCodeLang('')).toBe('code');

    expect(countCodeLines('')).toBe(0);
    expect(countCodeLines('a')).toBe(1);
    expect(countCodeLines('a\nb\n')).toBe(2);
    expect(countCodeLines('\n')).toBe(1);
    expect(countCodeLines('line1\r\nline2\r\nline3\r\n')).toBe(3);
  });

  it('builds collapsed, expanded, threshold, and streaming code block views', () => {
    const exactThreshold = Array.from({ length: CODE_BLOCK_COLLAPSE_THRESHOLD }, (_, i) => `l${i + 1}`).join('\n');
    const atLimit = buildCodeBlockView(exactThreshold, { expanded: false });
    expect(atLimit.totalLines).toBe(24);
    expect(atLimit.isCollapsible).toBe(false);
    expect(atLimit.isCollapsed).toBe(false);
    expect(atLimit.visibleCode).toBe(exactThreshold);
    expect(atLimit.hiddenLines).toBe(0);

    const longCode = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join('\n');
    const collapsed = buildCodeBlockView(longCode, { expanded: false });
    expect(collapsed.totalLines).toBe(30);
    expect(collapsed.isCollapsible).toBe(true);
    expect(collapsed.isCollapsed).toBe(true);
    expect(collapsed.hiddenLines).toBe(30 - CODE_BLOCK_PREVIEW_LINES);
    expect(collapsed.visibleCode.split('\n')).toHaveLength(CODE_BLOCK_PREVIEW_LINES);
    expect(collapsed.visibleCode).toContain('line-16');
    expect(collapsed.visibleCode).not.toContain('line-17');

    const expanded = buildCodeBlockView(longCode, { expanded: true });
    expect(expanded.isCollapsible).toBe(true);
    expect(expanded.isCollapsed).toBe(false);
    expect(expanded.hiddenLines).toBe(0);
    expect(expanded.visibleCode).toBe(longCode);

    // Streaming code blocks never collapse
    const streamingView = buildCodeBlockView(longCode, { expanded: false, streaming: true });
    expect(streamingView.isCollapsible).toBe(false);
    expect(streamingView.isCollapsed).toBe(false);
    expect(streamingView.visibleCode).toBe(longCode);
  });

  it('formats ZH and EN line counts with accurate English singular/plural and 0 CJK', () => {
    expect(formatCodeLineCount(1, true)).toBe('1 行');
    expect(formatCodeLineCount(25, true)).toBe('25 行');
    expect(formatCodeLineCount(1, false)).toBe('1 line');
    expect(formatCodeLineCount(2, false)).toBe('2 lines');
    expect(formatCodeLineCount(30, false)).toBe('30 lines');
    expect(formatCodeLineCount(30, false)).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
