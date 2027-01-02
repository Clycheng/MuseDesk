import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { MessageBubbleActionsBar } from './MessageBubbleActionsBar';
import {
  buildQuotedReplyText,
  mergeQuoteIntoDraft,
  stripMessageCopyText,
} from './messageQuickActions';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

describe('Wave 16E: messageQuickActions & MessageBubbleActionsBar (pure Node)', () => {
  afterEach(() => {
    useI18nStore.setState({ locale: INITIAL_LOCALE });
  });

  it('strips MUSEDESK_DETAILS markers while preserving multiline Markdown and code block indentation', () => {
    const raw = [
      'Summary conclusion',
      '',
      '  <!--MUSEDESK_DETAILS-->  ',
      '',
      '',
      '```ts',
      'function run() {',
      '  return 42;',
      '}',
      '```',
      '<!-- musedesk_details -->',
    ].join('\n');

    const cleaned = stripMessageCopyText(raw);
    expect(cleaned).not.toContain('MUSEDESK_DETAILS');
    expect(cleaned).not.toContain('musedesk_details');
    expect(cleaned).toContain('Summary conclusion\n\n```ts\nfunction run() {\n  return 42;\n}\n```');
  });

  it('builds truncated quoted replies with group @Agent prefix and zero local path leakage', () => {
    const zhGroupQuote = buildQuotedReplyText({
      rawText: '## 结论\n<!--MUSEDESK_DETAILS-->\n已完成部署并验证通过',
      senderLabel: 'MuseDesk前端工程师',
      mentionAgentName: 'MuseDesk前端工程师',
      isZh: true,
    });
    expect(zhGroupQuote).toBe('> **MuseDesk前端工程师**：结论 已完成部署并验证通过\n\n@MuseDesk前端工程师 ');

    const enTruncated = buildQuotedReplyText({
      rawText: `> ${'a'.repeat(150)}`,
      senderLabel: 'Reviewer',
      isZh: false,
      maxSnippetChars: 20,
    });
    expect(enTruncated).toBe(`> **Reviewer**: ${'a'.repeat(20)}…\n\n`);
    expect(enTruncated).not.toMatch(/[\u4e00-\u9fff]/);
    expect(buildQuotedReplyText({ rawText: '<!--MUSEDESK_DETAILS-->', senderLabel: 'Bot', isZh: true })).toBe('');
  });

  it('merges quote into existing draft without overwriting and avoids duplicate prepends', () => {
    const quote = '> **Alice**：Fix ready\n\n@Alice ';
    expect(mergeQuoteIntoDraft('', quote)).toBe(quote);
    expect(mergeQuoteIntoDraft('   ', quote)).toBe(quote);

    const merged = mergeQuoteIntoDraft('please double check CI', quote);
    expect(merged).toBe('> **Alice**：Fix ready\n\n@Alice please double check CI');

    // Calling merge again with the same quote header does not duplicate it
    expect(mergeQuoteIntoDraft(merged, quote)).toBe(merged);

    // Agent name containing spaces keeps existing draft on the @mention reply line
    expect(mergeQuoteIntoDraft('请复核', '> **MuseDesk 负责人**：已核准\n\n@MuseDesk 负责人 ')).toBe(
      '> **MuseDesk 负责人**：已核准\n\n@MuseDesk 负责人 请复核',
    );

    // Quote without @mention keeps blank line before existing draft
    expect(mergeQuoteIntoDraft('follow up note', '> **User**：Done\n\n')).toBe('> **User**：Done\n\nfollow up note');
  });

  it('renders MessageBubbleActionsBar in ZH and EN (0 CJK), hiding quote in readonly and preserving pin button', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const zhFull = renderToStaticMarkup(
      createElement(MessageBubbleActionsBar, {
        align: 'left',
        copyText: 'Hello <!--MUSEDESK_DETAILS--> world',
        onQuoteReply: NOOP,
        pinButton: {
          label: '存为空间规则',
          title: '存为当前空间长期规则',
          testId: 'save-message-memory-btn',
          onClick: NOOP,
        },
      }),
    );
    expect(zhFull).toContain('data-testid="msg-copy-btn"');
    expect(zhFull).toContain('复制消息');
    expect(zhFull).toContain('data-testid="msg-quote-reply-btn"');
    expect(zhFull).toContain('引用回复');
    expect(zhFull).toContain('data-testid="save-message-memory-btn"');
    expect(zhFull).toContain('存为空间规则');

    // Readonly shared view: no onQuoteReply, no pinButton
    const zhReadonly = renderToStaticMarkup(
      createElement(MessageBubbleActionsBar, {
        align: 'right',
        copyText: 'Shared reply',
      }),
    );
    expect(zhReadonly).toContain('data-testid="msg-copy-btn"');
    expect(zhReadonly).not.toContain('msg-quote-reply-btn');
    expect(zhReadonly).not.toContain('save-message-memory-btn');

    // English mode: 0 CJK
    useI18nStore.setState({ locale: 'en' });
    const enFull = renderToStaticMarkup(
      createElement(MessageBubbleActionsBar, {
        align: 'left',
        copyText: 'English reply',
        onQuoteReply: NOOP,
      }),
    );
    expect(enFull).toContain('Copy message');
    expect(enFull).toContain('Quote reply');
    expect(enFull).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
