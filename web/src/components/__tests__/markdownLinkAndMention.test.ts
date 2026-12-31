import { describe, expect, it } from 'vitest';
import {
  resolveSafeWorkspaceDocLink as reExportResolve,
  sortMentionNamesDesc as reExportSort,
  tokenizeMentions as reExportTokenize,
} from '@/components/markdownHelpers';
import {
  resolveSafeWorkspaceDocLink,
  sortMentionNamesDesc,
  tokenizeMentions,
} from '@/components/markdownLinkAndMention';

describe('markdownLinkAndMention security sandbox & mention tokenizer (pure Node)', () => {
  it('re-exports identical function references from markdownHelpers.ts', () => {
    expect(reExportResolve).toBe(resolveSafeWorkspaceDocLink);
    expect(reExportSort).toBe(sortMentionNamesDesc);
    expect(reExportTokenize).toBe(tokenizeMentions);
  });

  it('resolveSafeWorkspaceDocLink allows workspace-contained markdown and blocks traversal/protocols/non-md', () => {
    const root = '/Users/demo/ws';
    const cur = '/Users/demo/ws/docs/guide.md';

    expect(resolveSafeWorkspaceDocLink('./spec.md', cur, root)).toBe('/Users/demo/ws/docs/spec.md');
    expect(resolveSafeWorkspaceDocLink('sub/plan.markdown#s1?v=2', cur, root)).toBe('/Users/demo/ws/docs/sub/plan.markdown');
    expect(resolveSafeWorkspaceDocLink('/Users/demo/ws/README.md', cur, root)).toBe('/Users/demo/ws/README.md');
    expect(resolveSafeWorkspaceDocLink('../README.md', cur, root)).toBe('/Users/demo/ws/README.md');

    // Escape / traversal / injection / non-md must all return null
    expect(resolveSafeWorkspaceDocLink('../../secret.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('%2e%2e/%2e%2e/secret.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('a\0.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('//evil.example/a.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('javascript:alert(1).md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('https://example.com/a.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('..\\..\\etc\\passwd.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('./notes.txt', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('/etc/passwd.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('%E0%A4%A.md', cur, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('./spec.md', cur, undefined)).toBeNull();
  });

  it('tokenizeMentions avoids prefix truncation, handles broadcast case, and guards email boundaries', () => {
    expect(sortMentionNamesDesc(['测试', '测试工程师', '测试', ''])).toEqual(['测试工程师', '测试']);

    expect(tokenizeMentions('请 @测试工程师 和 @测试 复核', ['测试', '测试工程师'])).toEqual([
      { kind: 'text', value: '请 ' },
      { kind: 'mention', value: '@测试工程师' },
      { kind: 'text', value: ' 和 ' },
      { kind: 'mention', value: '@测试' },
      { kind: 'text', value: ' 复核' },
    ]);

    expect(tokenizeMentions('@All @全体成员 @所有人 同步进度', ['all'])).toEqual([
      { kind: 'broadcast', value: '@All' },
      { kind: 'text', value: ' ' },
      { kind: 'broadcast', value: '@全体成员' },
      { kind: 'text', value: ' ' },
      { kind: 'broadcast', value: '@所有人' },
      { kind: 'text', value: ' 同步进度' },
    ]);

    // Email & ASCII word boundaries must NEVER be falsely tokenized
    expect(tokenizeMentions('联系 a@all.com 或 user@dev.io 与 @devOps', ['dev'])).toEqual([
      { kind: 'text', value: '联系 a@all.com 或 user@dev.io 与 @devOps' },
    ]);
  });
});
