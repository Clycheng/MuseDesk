import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { findSeoRoute } from '@/content/seoRegistry';
import {
  COMPARE_COLUMNS,
  COMPARE_HONEST_FOOTNOTE,
  COMPARE_MATRIX_ROWS,
  DEEP_COMPARE_LINKS,
} from '@/features/compare/compareMatrixData';
import { ComparePage } from '@/pages/ComparePage';

const BANNED_RE = /0600|1\.4M|Open-Source|data-mood="blue"|闭环|赋能|沉淀|交付物|全链路|抓手|方法论|一站式|全面升级/;

describe('Wave 7V-2 ComparePage 5x5 matrix, visual cards, and 7V-1 slug alignment (pure Node)', () => {
  it('locks all 5 rows verbatim and verifies every deep link maps to a real Wave 7V-1 route', () => {
    expect(COMPARE_COLUMNS['zh-CN']).toEqual(['关注点', 'MuseDesk', '官方 /rc', 'claude-swap', 'cc-haha', 'amux']);
    expect(COMPARE_COLUMNS.en).toEqual(['Need', 'MuseDesk', 'Official /rc', 'claude-swap', 'cc-haha', 'amux']);
    expect(COMPARE_MATRIX_ROWS.map((r) => r.need.zh)).toEqual([
      '限流换模型',
      '双号独立库',
      '防膨胀清缓存',
      '手机与微信',
      'API / 代理',
    ]);
    expect(COMPARE_MATRIX_ROWS.map((r) => r.need.en)).toEqual([
      'Rate-limit handoff',
      'Separate local DBs',
      'Auto cache cleanup',
      'Mobile & WeChat',
      'API keys & proxies',
    ]);

    for (const locale of ['en', 'zh-CN'] as const) {
      expect(DEEP_COMPARE_LINKS[locale]).toHaveLength(5);
      for (const entry of DEEP_COMPARE_LINKS[locale]) {
        expect(findSeoRoute(entry.path)).toBeDefined();
      }
    }
  });

  it('renders both English /vs and Chinese /zh/vs cleanly with zero broken media or banned jargon', () => {
    const enHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/vs']}>
        <ComparePage locale="en" />
      </MemoryRouter>,
    );
    expect(enHtml).toContain(COMPARE_HONEST_FOOTNOTE.en);
    expect(enHtml).toContain('Copy logs &amp; re-explain');
    expect(enHtml).toContain('Switch to Codex mid-thread');
    expect(enHtml).toContain('Tiny SSH keys on mobile');
    expect(enHtml).toContain('Inspect diff, tap Approve');
    expect(enHtml).toContain('href="/zh/vs"');
    expect(enHtml).not.toContain('/media/');
    expect(enHtml).not.toMatch(BANNED_RE);

    const zhHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/zh/vs']}>
        <ComparePage locale="zh-CN" />
      </MemoryRouter>,
    );
    expect(zhHtml).toContain(COMPARE_HONEST_FOOTNOTE['zh-CN']);
    expect(zhHtml).toContain('限流后翻终端复制重讲');
    expect(zhHtml).toContain('同对话切 Codex 接着改');
    expect(zhHtml).toContain('小屏敲 SSH 易断联');
    expect(zhHtml).toContain('看清改动，点一下确认');
    expect(zhHtml).toContain('href="/vs"');
    expect(zhHtml).not.toContain('/media/');
    expect(zhHtml).not.toMatch(BANNED_RE);
  });
});
