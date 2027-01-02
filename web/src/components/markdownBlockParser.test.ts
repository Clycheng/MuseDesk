import { describe, expect, it } from 'vitest';
import { parseMarkdownTextBlocks } from './markdownBlockParser';

describe('markdownBlockParser (pure Node)', () => {
  it('parses hr, headings h1-h4, blockquotes, custom-start ol, tables, warnings, and paragraphs', () => {
    const raw = [
      '# Title',
      '#### Subheading',
      '---',
      '> quote line 1',
      '>',
      '> quote line 2',
      '3. Third item',
      '4. Fourth item',
      '| Name | Score |',
      '| :--- | ---: |',
      '| Alice | 99 |',
      '⚠ Watch out for drift',
      'Paragraph line 1',
      'Paragraph line 2',
    ].join('\n');

    const blocks = parseMarkdownTextBlocks(raw);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'heading',
      'hr',
      'blockquote',
      'ol',
      'table',
      'warning',
      'paragraph',
    ]);
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, text: 'Title' });
    expect(blocks[1]).toEqual({ type: 'heading', level: 4, text: 'Subheading' });
    expect(blocks[3]).toEqual({ type: 'blockquote', lines: ['quote line 1', '', 'quote line 2'] });
    expect(blocks[4]).toEqual({ type: 'ol', startNum: 3, items: ['Third item', 'Fourth item'] });
    expect(blocks[5]).toEqual({
      type: 'table',
      headers: ['Name', 'Score'],
      aligns: ['left', 'right'],
      rows: [['Alice', '99']],
    });
    expect(blocks[6]).toEqual({ type: 'warning', text: '⚠ Watch out for drift' });
    expect(blocks[7]).toEqual({ type: 'paragraph', text: 'Paragraph line 1\nParagraph line 2' });
  });

  it('distinguishes all-task lists from mixed bullet/task lists across [x]/[X]/[ ]', () => {
    const allTasks = parseMarkdownTextBlocks('- [x] Done lower\n* [X] Done upper\n• [ ] Todo');
    expect(allTasks).toEqual([
      {
        type: 'ul',
        allTasks: true,
        items: [
          { isTask: true, checked: true, text: 'Done lower' },
          { isTask: true, checked: true, text: 'Done upper' },
          { isTask: true, checked: false, text: 'Todo' },
        ],
      },
    ]);

    const mixed = parseMarkdownTextBlocks('- Plain item\n- [x] Checked task');
    expect(mixed).toEqual([
      {
        type: 'ul',
        allTasks: false,
        items: [
          { isTask: false, checked: false, text: 'Plain item' },
          { isTask: true, checked: true, text: 'Checked task' },
        ],
      },
    ]);
  });
});
