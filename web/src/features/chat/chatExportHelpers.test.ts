import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { redactSensitiveTokens } from '@/lib/markdownExport';
import type { Agent, Thread } from '@/types/musedesk';
import { ChatExportMenuItems } from './ChatExportMenuItems';
import {
  buildThreadChatMarkdown,
  buildThreadExportFilename,
  getExportableChatMessages,
} from './chatExportHelpers';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;

const AGENTS: Agent[] = [
  {
    id: 'h1::fe',
    rawId: 'fe',
    hostId: 'h1',
    name: 'MuseDesk前端工程师',
    role: '前端工程师',
    engine: 'Claude',
    grad: 1,
    workspace: '/Users/secret/private-repo',
    status: 'idle',
  },
  {
    id: 'h1::qa',
    rawId: 'qa',
    hostId: 'h1',
    name: 'Alice',
    role: 'Reviewer',
    engine: 'Codex',
    grad: 2,
    workspace: '/Users/secret/private-repo',
    status: 'idle',
  },
];

const GROUP_THREAD: Thread = {
  id: 'h1::g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: '## 发布\n复盘群',
  agentId: '',
  members: ['h1::fe', 'h1::qa'],
  lead: 'h1::fe',
  workspace: '/Users/secret/local-abs-workspace',
  changes: 0,
  writer: null,
  typing: [],
  messages: [
    {
      id: 'm1',
      from: 'user',
      senderName: 'Xiaolei',
      text: '请排查鉴权日志：\n```ts\nconst token = "sk-ant-secret12345678";\n\tconst hdr = "Bearer eyJhbGciOiJIUzI1NiJ9";\n```',
      ts: Date.UTC(2027, 0, 2, 10, 15),
      attachments: [
        {
          id: 'att1',
          name: '/Users/secret/Desktop/auth-log.txt',
          mimeType: 'text/plain',
          path: '/Users/secret/Desktop/auth-log.txt',
          size: 2048,
          previewUrl: 'data:text/plain;base64,c2VjcmV0',
        },
      ],
      citations: [
        {
          kind: 'doc',
          id: 'd1',
          title: 'Auth Guide (ghp_abcdef1234567890)',
        },
      ],
    },
    {
      id: 'm2',
      from: 'h1::fe',
      engine: 'Claude',
      text: '已复现并修复，详见 sk-proj-999999999999 与 AKIAIOSFODNN7EXAMPLE。',
      ts: Date.UTC(2027, 0, 2, 10, 18),
      interrupted: true,
      textTruncated: true,
    },
    {
      id: 'm3',
      from: 'qa',
      text: 'Reviewed AIzaSyA1234567890 ok.',
      ts: Date.UTC(2027, 0, 2, 10, 20),
    },
    {
      id: 'm4',
      from: 'system',
      text: 'Gate check completed.',
      ts: Date.UTC(2027, 0, 2, 10, 21),
    },
    {
      id: 'm5',
      from: 'relay',
      text: 'Handed off to QA.',
      ts: Date.UTC(2027, 0, 2, 10, 22),
    },
    {
      id: 'm6',
      from: 'unknown_agent',
      senderName: 'External Helper',
      text: 'Ready.',
    },
    {
      id: 'm7',
      from: 'h1::fe',
      text: '   ',
      streaming: true,
    },
  ],
};

const EMPTY_DM_THREAD: Thread = {
  id: 'h1::dm1',
  rawId: 'dm1',
  hostId: 'h1',
  type: 'dm',
  name: 'Solo Chat',
  agentId: 'h1::fe',
  members: ['h1::fe'],
  lead: 'h1::fe',
  workspace: '/Users/secret/dm-path',
  changes: 0,
  writer: null,
  typing: [],
  messages: [{ id: 'm_empty', from: 'h1::fe', text: '', streaming: true }],
};

describe('Wave 16B: chatExportHelpers & ChatExportMenuItems (pure Node)', () => {
  afterEach(() => {
    useI18nStore.setState({ locale: INITIAL_LOCALE });
  });

  it('preserves multiline code blocks and indentation while redacting secrets', () => {
    const input = 'line1\r\n```sh\n\techo sk-ant-secret12345678\n\tcurl -H "Bearer eyJhbGciOiJIUzI1NiJ9"\n```\x00';
    const out = redactSensitiveTokens(input, { preserveNewlines: true });
    expect(out).toContain('line1\n```sh\n\techo [REDACTED]\n\tcurl -H "Bearer [REDACTED]"\n```');
    expect(out).not.toContain('\r');
    expect(out).not.toContain('\x00');
  });

  it('builds redacted group Markdown without leaking workspace, attachment paths, or secrets', () => {
    const fixedTs = Date.UTC(2027, 0, 2, 15, 30);
    expect(getExportableChatMessages(GROUP_THREAD)).toHaveLength(6);

    const mdZh = buildThreadChatMarkdown({
      thread: GROUP_THREAD,
      agents: AGENTS,
      isZh: true,
      generatedAtMs: fixedTs,
    });
    expect(mdZh).toContain('# 发布 复盘群');
    expect(mdZh).toContain('- 会话类型: 群聊');
    expect(mdZh).toContain('- 已加载消息数: 6');
    expect(mdZh).toContain('### Xiaolei ·');
    expect(mdZh).toContain('```ts\nconst token = "[REDACTED]";\n\tconst hdr = "Bearer [REDACTED]";\n```');
    expect(mdZh).toContain('### MuseDesk前端工程师 (Claude) ·');
    expect(mdZh).toContain('[已中断]');
    expect(mdZh).toContain('> [注：该消息正文已截断，未展开全文]');
    expect(mdZh).toContain('### Alice · Reviewer (Codex) ·');
    expect(mdZh).toContain('### 系统 ·');
    expect(mdZh).toContain('### 协作中继 ·');
    expect(mdZh).toContain('### External Helper');
    expect(mdZh).toContain('- auth-log.txt (text/plain, 2.0 KB)');
    expect(mdZh).toContain('- doc: Auth Guide ([REDACTED])');

    // Privacy assertions: zero workspace, zero attachment absolute path, zero previewUrl, zero raw secrets
    for (const forbidden of [
      '/Users/secret',
      'local-abs-workspace',
      'c2VjcmV0',
      'sk-ant-secret12345678',
      'sk-proj-999999999999',
      'ghp_abcdef1234567890',
      'eyJhbGciOiJIUzI1NiJ9',
      'AIzaSyA1234567890',
      'AKIAIOSFODNN7EXAMPLE',
    ]) {
      expect(mdZh).not.toContain(forbidden);
    }
  });

  it('builds EN DM Markdown with 0 CJK characters and safe sanitized filenames', () => {
    const fixedTs = new Date(2027, 0, 2, 12, 0).getTime();
    const dmWithMsg: Thread = {
      ...EMPTY_DM_THREAD,
      messages: [
        { id: 'u1', from: 'user', text: 'Check build status', ts: fixedTs },
        { id: 'a1', from: 'h1::qa', text: 'All green.', interrupted: true, textTruncated: true, ts: fixedTs },
      ],
    };
    const mdEn = buildThreadChatMarkdown({
      thread: dmWithMsg,
      agents: AGENTS,
      isZh: false,
      generatedAtMs: fixedTs,
    });
    expect(mdEn).toContain('# Solo Chat');
    expect(mdEn).toContain('- Thread Type: DM');
    expect(mdEn).toContain('- Loaded Messages: 2');
    expect(mdEn).toContain('### User ·');
    expect(mdEn).toContain('### Alice · Reviewer (Codex) ·');
    expect(mdEn).toContain('[Interrupted]');
    expect(mdEn).toContain('> [Note: Message body was truncated]');
    expect(mdEn).not.toContain('/Users/secret');
    expect(mdEn).not.toMatch(/[\u4e00-\u9fff]/);

    expect(buildThreadExportFilename('../prod/chat:v2*?<>"|\n', fixedTs)).toBe('thread-prod-chat-v2-20270102.md');
    expect(buildThreadExportFilename('   ///...   ', fixedTs)).toBe('thread-chat-20270102.md');
  });

  it('renders ChatExportMenuItems in ZH and EN (0 CJK) for both populated and empty threads', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const zhPopulated = renderToStaticMarkup(createElement(ChatExportMenuItems, { thread: GROUP_THREAD, agents: AGENTS }));
    expect(zhPopulated).toContain('data-testid="chat-export-copy-md"');
    expect(zhPopulated).toContain('data-testid="chat-export-download-md"');
    expect(zhPopulated).toContain('复制对话 Markdown');
    expect(zhPopulated).toContain('下载对话 .md');
    expect(zhPopulated).not.toContain('disabled=""');
    expect(zhPopulated).not.toContain('chat-export-empty-hint');

    const zhEmpty = renderToStaticMarkup(createElement(ChatExportMenuItems, { thread: EMPTY_DM_THREAD, agents: AGENTS }));
    expect(zhEmpty).toContain('disabled=""');
    expect(zhEmpty).toContain('chat-export-empty-hint');
    expect(zhEmpty).toContain('当前会话暂无已加载消息，发送或加载消息后即可导出。');

    useI18nStore.setState({ locale: 'en' });
    const enPopulated = renderToStaticMarkup(createElement(ChatExportMenuItems, { thread: GROUP_THREAD, agents: AGENTS }));
    expect(enPopulated).toContain('Copy Chat Markdown');
    expect(enPopulated).toContain('Download Chat .md');
    expect(enPopulated).not.toMatch(/[\u4e00-\u9fff]/);

    const enEmpty = renderToStaticMarkup(createElement(ChatExportMenuItems, { thread: EMPTY_DM_THREAD, agents: AGENTS }));
    expect(enEmpty).toContain('disabled=""');
    expect(enEmpty).toContain('No loaded messages yet. Send or load messages to export.');
    expect(enEmpty).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
