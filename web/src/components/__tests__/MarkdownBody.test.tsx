import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import { MarkdownBody } from '@/components/MarkdownBody';
import {
  extractMarkdownHeadings,
  resolveSafeWorkspaceDocLink,
  sortMentionNamesDesc,
  splitTableRow,
  tokenizeMentions,
} from '@/components/markdownHelpers';
import { useI18nStore } from '@/lib/i18n';

describe('markdownHelpers pure parsers', () => {
  it('splits GFM table rows while preserving escaped pipes', () => {
    expect(splitTableRow('| a \\| b | c |')).toEqual(['a | b', 'c']);
    expect(splitTableRow('left \\| mid | right \\|')).toEqual(['left | mid', 'right |']);
    expect(splitTableRow('| col1 | col2 | col3 |')).toEqual(['col1', 'col2', 'col3']);
  });

  it('extracts H1-H3 headings outside fenced code blocks with deterministic slugs', () => {
    const md = [
      '# 架构总览',
      '```markdown',
      '# Fake Heading Inside Code',
      '## Another Fake',
      '```',
      '## 核心设计',
      '### 边界条件',
      '## 核心设计',
      '#### H4 Not In TOC',
    ].join('\n');

    const headings = extractMarkdownHeadings(md);
    expect(headings).toEqual([
      { level: 1, text: '架构总览', id: 'md-h-架构总览' },
      { level: 2, text: '核心设计', id: 'md-h-核心设计' },
      { level: 3, text: '边界条件', id: 'md-h-边界条件' },
      { level: 2, text: '核心设计', id: 'md-h-核心设计-2' },
    ]);
  });

  it('sorts mention names descending by length and guards broadcast/email boundaries', () => {
    expect(sortMentionNamesDesc(['测试', '测试工程师', '前端', '测试'])).toEqual([
      '测试工程师',
      '测试',
      '前端',
    ]);

    const tokens = tokenizeMentions(
      '请 @测试工程师 和 @测试 看下，@全体成员 @所有人 @All @all，忽略 foo@all.com 和 @allow',
      ['测试', '测试工程师'],
    );
    expect(tokens.filter((t) => t.kind === 'mention').map((t) => t.value)).toEqual([
      '@测试工程师',
      '@测试',
    ]);
    expect(tokens.filter((t) => t.kind === 'broadcast').map((t) => t.value)).toEqual([
      '@全体成员',
      '@所有人',
      '@All',
      '@all',
    ]);
    const joinedText = tokens
      .filter((t) => t.kind === 'text')
      .map((t) => t.value)
      .join('');
    expect(joinedText).toContain('foo@all.com');
    expect(joinedText).toContain('@allow');
  });

  it('resolves safe workspace markdown links and blocks traversal, protocols, and non-md files', () => {
    const root = '/Users/dev/repo';
    const current = '/Users/dev/repo/docs/guides/intro.md';

    expect(resolveSafeWorkspaceDocLink('./other.md', current, root)).toBe(
      '/Users/dev/repo/docs/guides/other.md',
    );
    expect(resolveSafeWorkspaceDocLink('../specs/design.markdown#top', current, root)).toBe(
      '/Users/dev/repo/docs/specs/design.markdown',
    );
    expect(resolveSafeWorkspaceDocLink('README.md', undefined, root)).toBe(
      '/Users/dev/repo/README.md',
    );

    // Unsafe traversal / prefix confusion / encoded traversal / protocols / non-md
    expect(resolveSafeWorkspaceDocLink('../../../../etc/passwd', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('../../../../etc/passwd.md', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('../../../repo-evil/secret.md', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('%2e%2e/%2e%2e/%2e%2e/secret.md', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('/etc/passwd.md', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('javascript:alert(1)', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('data:text/html,<script>', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('./script.sh', current, root)).toBeNull();
    expect(resolveSafeWorkspaceDocLink('#only-anchor', current, root)).toBeNull();
  });
});

describe('MarkdownBody & DocumentPreviewFrame SSR rendering', () => {
  const initialLocale = useI18nStore.getState().locale;

  afterEach(() => {
    vi.restoreAllMocks();
    useI18nStore.setState({ locale: initialLocale });
  });

  it('renders escaped pipes, <br/> breaks, strikethrough, italic, and task checkboxes safely', () => {
    const md = [
      '第一行<br/>第二行<br>第三行，还有 ~~删除线~~ 和 *斜体*，但 2*3*4 与 foo * bar * baz 与 `<br/>` 保持原样。',
      '',
      '- [ ] 待办任务',
      '- [x] 已完成任务',
      '- [X] 大写勾选任务',
      '',
      '| 字段 | 说明 |',
      '| --- | --- |',
      '| a \\| b | 第一行<br />第二行 |',
    ].join('\n');

    const html = renderToStaticMarkup(<MarkdownBody text={md} />);
    expect(html).toContain('第一行<br/>第二行<br/>第三行');
    expect(html).toContain('<del class="text-[var(--ink-2)] line-through">删除线</del>');
    expect(html).toContain('<em class="italic">斜体</em>');
    expect(html).toContain('2*3*4');
    expect(html).toContain('foo * bar * baz');
    expect(html).toContain('&lt;br/&gt;');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('checked=""');
    expect(html).toContain('a | b');
    expect(html).toContain('第一行<br/>第二行');
  });

  it('highlights descending-length @mentions and amber broadcast mentions without matching emails', () => {
    const html = renderToStaticMarkup(
      <MarkdownBody
        text="同步 @全体成员 和 @All：请 @测试工程师 复测，联系 foo@all.com"
        agentNames={['测试', '测试工程师']}
      />,
    );
    expect(html).toContain('bg-amber-500/15');
    expect(html).toContain('>@全体成员</span>');
    expect(html).toContain('>@All</span>');
    expect(html).toContain('>@测试工程师</span>');
    expect(html).not.toContain('>@测试</span>工程师');
    expect(html).toContain('foo@all.com');
  });

  it('renders document variant headings, callouts, sticky tables, and safe vs blocked links', () => {
    const md = [
      '# 发布指南',
      '',
      '> 核心提示：严格校验工作区路径边界。',
      '',
      '查看 [规格文档](../specs/a.md)，忽略 [越权](../../../../etc/passwd.md)、[XSS](javascript:alert(1))、[Data](data:text/html,hi)。',
      '',
      '## 检查项',
      '',
      '| 项 | 状态 |',
      '| --- | --- |',
      '| 测试 | 通过 |',
    ].join('\n');

    const html = renderToStaticMarkup(
      <MarkdownBody
        text={md}
        variant="document"
        currentFilePath="/Users/dev/repo/docs/release.md"
        workspaceRoot="/Users/dev/repo"
        onOpenLocalFile={() => {}}
      />,
    );

    expect(html).toContain('data-markdown-variant="document"');
    expect(html).toContain('<h1 id="md-h-发布指南"');
    expect(html).toContain('<h2 id="md-h-检查项"');
    expect(html).toContain('sticky top-0');
    expect(html).toContain('even:bg-[var(--fill-2)]/35');
    expect(html).toContain('data-doc-link="/Users/dev/repo/specs/a.md"');
    expect(html).not.toContain('etc/passwd');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).toContain('>越权</span>');
    expect(html).toContain('>XSS</span>');
  });

  it('renders DocumentPreviewFrame width toggle and TOC rail when >= 2 headings exist', () => {
    vi.spyOn(useI18nStore, 'getInitialState').mockReturnValue({
      ...useI18nStore.getState(),
      locale: 'zh-CN',
    });
    const multiHeadingHtml = renderToStaticMarkup(
      <DocumentPreviewFrame content={'# 第一章\n\n内容\n\n## 第二章\n\n更多内容'} />,
    );
    expect(multiHeadingHtml).toContain('data-testid="doc-width-toggle"');
    expect(multiHeadingHtml).toMatch(/标准 \(820px\)|Standard \(820px\)/);
    expect(multiHeadingHtml).toContain('data-testid="doc-toc-rail"');
    expect(multiHeadingHtml).toMatch(/目录 \(2\)|Outline \(2\)/);

    const wideSingleHeadingHtml = renderToStaticMarkup(
      <DocumentPreviewFrame content={'# 唯一标题\n\n正文'} wide />,
    );
    expect(wideSingleHeadingHtml).toMatch(/宽屏 \(1160px\)|Wide \(1160px\)/);
    expect(wideSingleHeadingHtml).toContain('max-w-[1160px]');
    expect(wideSingleHeadingHtml).not.toContain('data-testid="doc-toc-rail"');
  });
});
