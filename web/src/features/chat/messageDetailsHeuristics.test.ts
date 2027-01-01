import { describe, expect, it } from 'vitest';
import {
  countMessageChars,
  findAutoCollapseSplit,
  scanHiddenDetailRisks,
  walkLinesWithFenceState,
} from './messageDetailsHeuristics';

describe('messageDetailsHeuristics', () => {
  it('tracks backtick/tilde fences, ignores nested shorter fences, and detects unclosed fences', () => {
    const visited: string[] = [];
    const closed = walkLinesWithFenceState(
      ['outside-1', '````md', '```', 'inside-nested', '```', '````', '~~~', 'tilde-body', '~~~', 'outside-2'],
      (line) => { visited.push(line); },
    );
    expect(closed.endsInFence).toBe(false);
    expect(visited).toEqual(['outside-1', 'outside-2']);

    const unclosed = walkLinesWithFenceState(['intro', '```ts', 'const a = 1;']);
    expect(unclosed.endsInFence).toBe(true);
    expect(countMessageChars('  你好a  ')).toBe(3);
  });

  it('strips code/benign phrases, skips summary-mentioned risks, and caps hidden risk badges at 3', () => {
    const benignDetails = [
      '全部检查通过：0 errors，无风险，禁止删除线上数据。',
      '```ts',
      'throw new Error("BLOCKED P0 FAILED 阻断");',
      '```',
      '行内代码 `FAILED` 也不触发。',
    ].join('\n');
    expect(scanHiddenDetailRisks('已完成检查', benignDetails)).toEqual([]);

    const riskyDetails = '发现 BLOCKED 项、P0 故障、P1 回归、FAILED 用例、额外阻断问题。';
    expect(scanHiddenDetailRisks('已提示 P0 问题', riskyDetails)).toEqual(['BLOCKED', 'P1', 'FAIL']);
  });

  it('applies hr > heading > para > fallback priority, avoids unclosed fences and tables, and enforces min details', () => {
    const longBody = '这是一段足够长的详细分析内容，用来超过自动折叠所需的最小详情字符数门槛并包含多条验收记录与证据说明。'.repeat(3);

    const withHrAndHeading = ['首行结论摘要在此处。', '', '---', '## 详细证据', longBody];
    const hrSplit = findAutoCollapseSplit(withHrAndHeading, withHrAndHeading.join('\n'));
    expect(hrSplit?.summary).toBe('首行结论摘要在此处。');
    expect(hrSplit?.details).toContain('## 详细证据');

    const withHeading = ['首行结论摘要在此处。', '## 详细证据', longBody];
    const headingSplit = findAutoCollapseSplit(withHeading, withHeading.join('\n'));
    expect(headingSplit?.summary).toBe('首行结论摘要在此处。');
    expect(headingSplit?.details.startsWith('## 详细证据')).toBe(true);

    const withTable = ['结论已生成，请查看下方对照表：', '| 列1 | 列2 |', '| --- | --- |', `| A | ${longBody} |`];
    const tableSplit = findAutoCollapseSplit(withTable, withTable.join('\n'));
    expect(tableSplit?.summary).toBe('结论已生成，请查看下方对照表：');
    expect(tableSplit?.details.startsWith('| 列1 | 列2 |')).toBe(true);

    const fenced = ['```ts', 'const x = 1;', '---', longBody, '```'];
    expect(findAutoCollapseSplit(fenced, fenced.join('\n'))).toBeNull();

    const shortDetails = ['首行结论摘要在此处，正文偏长但详情过短。'.repeat(6), '---', '很短的详情'];
    expect(findAutoCollapseSplit(shortDetails, shortDetails.join('\n'))).toBeNull();
  });
});
