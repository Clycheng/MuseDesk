import { describe, expect, it } from 'vitest';
import {
  isTableSeparator,
  parseSeoInlineTokens,
  parseSeoMarkdownBlocks,
  splitTableRow,
} from './seoMarkdownParser';

describe('seoMarkdownParser (pure Node)', () => {
  it('parses inline code, nested bold, internal/safe external links, and neutralizes unsafe URLs', () => {
    const tokens = parseSeoInlineTokens(
      'Use `cmd` and **bold `x` [docs](/docs)** with [site](https://musedesk.cc), [mail](mailto:hi@musedesk.cc), [xss](javascript:void), [proto](//evil.example/a).',
    );
    expect(tokens).toEqual([
      { type: 'text', text: 'Use ' },
      { type: 'code', code: 'cmd' },
      { type: 'text', text: ' and ' },
      {
        type: 'strong',
        children: [
          { type: 'text', text: 'bold ' },
          { type: 'code', code: 'x' },
          { type: 'text', text: ' ' },
          { type: 'internal-link', label: 'docs', href: '/docs' },
        ],
      },
      { type: 'text', text: ' with ' },
      { type: 'external-link', label: 'site', href: 'https://musedesk.cc' },
      { type: 'text', text: ', ' },
      { type: 'external-link', label: 'mail', href: 'mailto:hi@musedesk.cc' },
      { type: 'text', text: ', ' },
      { type: 'text', text: 'xss' },
      { type: 'text', text: ', ' },
      { type: 'text', text: 'proto' },
      { type: 'text', text: '.' },
    ]);
  });

  it('parses table rows/separators and all 7 block-level markdown constructs', () => {
    expect(splitTableRow('| Col A | Col B |')).toEqual(['Col A', 'Col B']);
    expect(isTableSeparator('| --- | :---: |')).toBe(true);
    expect(isTableSeparator('not a table')).toBe(false);

    const md = [
      '# Title H1',
      '## Section H2',
      '### Sub H3',
      '#### Detail H4',
      '---',
      '```ts',
      'const a = 1;',
      '```',
      '| Feature | Status |',
      '| --- | --- |',
      '| Sync | Ready |',
      '> Quoted line 1',
      '> Quoted line 2',
      '- Bullet 1',
      '* Bullet 2',
      '1. Step one',
      '2. Step two',
      'Paragraph line one',
      'line two',
    ].join('\n');

    const blocks = parseSeoMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'heading',
      'heading',
      'heading',
      'hr',
      'code',
      'table',
      'blockquote',
      'list',
      'list',
      'paragraph',
    ]);
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1, text: 'Title H1' });
    expect(blocks[3]).toMatchObject({ type: 'heading', level: 4, text: 'Detail H4' });
    expect(blocks[5]).toMatchObject({ type: 'code', code: 'const a = 1;' });
    expect(blocks[6]).toMatchObject({ type: 'table', headers: ['Feature', 'Status'], rows: [['Sync', 'Ready']] });
    expect(blocks[7]).toMatchObject({ type: 'blockquote', text: 'Quoted line 1 Quoted line 2' });
    expect(blocks[8]).toMatchObject({ type: 'list', ordered: false, items: ['Bullet 1', 'Bullet 2'] });
    expect(blocks[9]).toMatchObject({ type: 'list', ordered: true, items: ['Step one', 'Step two'] });
    expect(blocks[10]).toMatchObject({ type: 'paragraph', text: 'Paragraph line one line two' });
  });
});
