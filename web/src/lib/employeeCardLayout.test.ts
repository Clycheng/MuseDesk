import { describe, expect, it } from 'vitest';
import type { ShareableEmployeePayload } from '@musedesk/core';
import { renderEmployeeCardSvg } from './employeeCardCanvas';
import {
  charVisualWidth,
  escapeXml,
  measureVisualUnits,
  sanitizeFilenamePart,
  truncateUnits,
  wrapText,
} from './employeeCardLayout';

describe('employeeCardLayout & renderEmployeeCardSvg', () => {
  it('escapes XML special characters to block SVG/script injection', () => {
    expect(escapeXml(`<script>alert("x" & 'y')</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
    );
  });

  it('measures CJK vs ASCII visual width, wraps lines with ellipsis, and truncates cleanly', () => {
    expect(charVisualWidth('A')).toBe(1);
    expect(charVisualWidth('中')).toBe(1.85);
    expect(measureVisualUnits('A中')).toBeCloseTo(2.85, 5);

    expect(wrapText('   ', 10, 2)).toEqual([]);
    const wrapped = wrapText('abcdefghij klmnop qrstuv', 10, 2);
    expect(wrapped).toHaveLength(2);
    expect(wrapped[1].endsWith('…')).toBe(true);
    expect(truncateUnits('abcdef', 4)).toBe('abcd…');
    expect(truncateUnits('abc', 4)).toBe('abc');
  });

  it('sanitizes illegal filename characters and falls back to employee', () => {
    expect(sanitizeFilenamePart('  ../研发:助手*?"<>| 01  ')).toBe('..-研发-助手-01');
    expect(sanitizeFilenamePart('///   :::')).toBe('employee');
    expect(sanitizeFilenamePart('')).toBe('employee');
    expect(sanitizeFilenamePart('a'.repeat(50)).length).toBe(32);
  });

  it('renders escaped zh/en SVG cards including +N official skill overflow badge', () => {
    const draft: ShareableEmployeePayload = {
      v: 1,
      name: '调研<专家>',
      role: 'Growth & Research',
      summary: '专注竞品拆解与定价分析',
      instructions: '',
      examplePrompts: [],
      greeting: '',
      strengths: ['深度调研', '竞品拆解'],
      redLines: ['禁止编造数据 <script>'],
      officialSkills: ['market-research', 'copywriting', 'pricing', 'seo', 'analytics', 'growth'],
      grad: 2,
    };
    const zhSvg = renderEmployeeCardSvg(draft, { locale: 'zh-CN' });
    expect(zhSvg).toContain('核心工作红线');
    expect(zhSvg).toContain('官方专业技能');
    expect(zhSvg).toContain('+2');
    expect(zhSvg).toContain('&lt;专家&gt;');
    expect(zhSvg).not.toContain('<script>');

    const enSvg = renderEmployeeCardSvg(draft, { locale: 'en' });
    expect(enSvg).toContain('Core Rules');
    expect(enSvg).toContain('Official Skills');
    expect(enSvg).toContain('MuseDesk · Paste code to clone this AI employee in 10s');
  });
});
