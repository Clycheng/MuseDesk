import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { Agent, ChatMessage, Thread } from '@/types/musedesk';
import { ChatSearchBar } from './ChatSearchBar';
import {
  collectThreadSearchSenders,
  countSearchableLoadedMessages,
  searchThreadMessages,
  stepSearchMatchIndex,
} from './chatSearchHelpers';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

const AGENTS: Agent[] = [
  {
    id: 'h1::fe',
    rawId: 'fe',
    hostId: 'h1',
    name: 'MuseDesk前端工程师',
    role: '前端工程师',
    engine: 'Claude',
    grad: 1,
    workspace: '/Users/secret/repo',
    status: 'idle',
  },
  {
    id: 'h1::qa',
    rawId: 'qa',
    hostId: 'h1',
    name: 'QA Reviewer',
    role: 'QA',
    engine: 'Codex',
    grad: 2,
    workspace: '/Users/secret/repo',
    status: 'idle',
  },
];

const MESSAGES: ChatMessage[] = [
  {
    id: 'm1',
    dbId: 101,
    from: 'user',
    text: 'Please inspect Release Checklist today',
    attachments: [
      {
        id: 'att1',
        name: '/Users/secret/Desktop/release-notes.md',
        mimeType: 'text/markdown',
        path: '/Users/secret/private-dir/hidden-token.txt',
        size: 1024,
      },
    ],
  },
  {
    id: 'm2',
    dbId: 102,
    from: 'h1::fe',
    text: 'Build passed with zero lint issues.',
    citations: [{ kind: 'doc', id: 'd1', title: 'Wave 16C Spec' }],
  },
  {
    id: 'm3',
    dbId: 103,
    from: 'qa',
    text: 'RELEASE verified on staging.',
  },
  {
    id: 'm4',
    dbId: 104,
    from: 'system',
    text: 'Auto checkpoint saved.',
  },
  {
    id: 'm5',
    dbId: 105,
    from: 'relay',
    text: 'Relayed update to lead.',
  },
  {
    id: 'm6_hidden_approval',
    dbId: 106,
    from: 'h1::fe',
    text: '',
    approval: { cmd: 'rm -rf tmp', done: true, decision: 'approved' },
  },
  {
    id: 'm7_empty_stream',
    dbId: 107,
    from: 'h1::fe',
    text: '   ',
    streaming: true,
  },
];

const SAMPLE_THREAD: Thread = {
  id: 'h1::g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: 'Release Group',
  agentId: '',
  members: ['h1::fe', 'h1::qa'],
  lead: 'h1::fe',
  workspace: '/Users/secret/repo',
  changes: 0,
  writer: null,
  typing: [],
  hasMoreBefore: true,
  messages: MESSAGES,
};

describe('Wave 16C: chatSearchHelpers & ChatSearchBar (pure Node)', () => {
  afterEach(() => {
    useI18nStore.setState({ locale: INITIAL_LOCALE });
  });

  it('collects deduplicated senders in order and skips hidden approvals and empty streaming bubbles', () => {
    expect(countSearchableLoadedMessages(MESSAGES)).toBe(5);
    const zhSenders = collectThreadSearchSenders(MESSAGES, AGENTS, true);
    expect(zhSenders).toEqual([
      { id: 'user', label: '我' },
      { id: 'h1::fe', label: 'MuseDesk前端工程师' },
      { id: 'qa', label: 'QA Reviewer' },
      { id: 'system', label: '系统' },
      { id: 'relay', label: '协作中继' },
    ]);

    const enSenders = collectThreadSearchSenders(MESSAGES, AGENTS, false);
    expect(enSenders.map((s) => s.label)).toEqual([
      'User',
      'MuseDesk前端工程师',
      'QA Reviewer',
      'System',
      'Relay',
    ]);
  });

  it('matches text, attachment basename, and citation title case-insensitively without matching att.path', () => {
    expect(searchThreadMessages(MESSAGES, {})).toEqual([]);

    // Text case-insensitive across user & qa (skips m6 hidden completed approval)
    const releaseMatches = searchThreadMessages(MESSAGES, { query: 'release' });
    expect(releaseMatches.map((m) => m.messageId)).toEqual(['m1', 'm3']);

    // Attachment basename match works
    const attMatches = searchThreadMessages(MESSAGES, { query: 'RELEASE-NOTES.MD' });
    expect(attMatches.map((m) => m.messageId)).toEqual(['m1']);

    // Local absolute att.path and directory segments in att.name MUST NOT match
    expect(searchThreadMessages(MESSAGES, { query: 'private-dir' })).toEqual([]);
    expect(searchThreadMessages(MESSAGES, { query: 'hidden-token' })).toEqual([]);
    expect(searchThreadMessages(MESSAGES, { query: 'Desktop' })).toEqual([]);

    // Citation title match works
    expect(searchThreadMessages(MESSAGES, { query: 'wave 16c' }).map((m) => m.messageId)).toEqual(['m2']);

    // Sender-only & combined sender + query + custom hidden approval filter
    expect(searchThreadMessages(MESSAGES, { senderId: 'qa' }).map((m) => m.messageId)).toEqual(['m3']);
    expect(searchThreadMessages(MESSAGES, { query: 'release', senderId: 'qa' }).map((m) => m.messageId)).toEqual(['m3']);
    expect(searchThreadMessages(MESSAGES, { query: 'release', senderId: 'system' })).toEqual([]);
    expect(
      searchThreadMessages(MESSAGES, {
        query: 'release',
        isHiddenCompletedApproval: (m) => m.id === 'm3',
      }).map((m) => m.messageId),
    ).toEqual(['m1']);
  });

  it('wraps search match index cleanly for prev/next navigation', () => {
    expect(stepSearchMatchIndex(0, 0, 'next')).toBe(-1);
    expect(stepSearchMatchIndex(-1, 3, 'prev')).toBe(2);
    expect(stepSearchMatchIndex(-1, 3, 'next')).toBe(0);
    expect(stepSearchMatchIndex(2, 3, 'next')).toBe(0);
    expect(stepSearchMatchIndex(0, 3, 'prev')).toBe(2);
    expect(stepSearchMatchIndex(1, 3, 'prev')).toBe(0);
  });

  it('renders ChatSearchBar SSR for hits, zero-hit empty state, hasMoreBefore scope, and EN 0 CJK', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const zhHits = renderToStaticMarkup(
      createElement(ChatSearchBar, {
        thread: SAMPLE_THREAD,
        agents: AGENTS,
        hasMoreBefore: true,
        initialQuery: 'release',
        onHighlightMatch: NOOP,
        onLoadOlder: NOOP,
        onClose: NOOP,
      }),
    );
    expect(zhHits).toContain('data-testid="chat-search-input"');
    expect(zhHits).toContain('data-testid="chat-search-sender-select"');
    expect(zhHits).toContain('2 / 2');
    expect(zhHits).toContain('上一条命中');
    expect(zhHits).toContain('下一条命中');
    expect(zhHits).toContain('关闭搜索');
    expect(zhHits).toContain('仅检索已加载的 5 条消息');
    expect(zhHits).toContain('加载更早消息');

    const zhEmpty = renderToStaticMarkup(
      createElement(ChatSearchBar, {
        thread: SAMPLE_THREAD,
        agents: AGENTS,
        hasMoreBefore: true,
        loadingOlder: true,
        initialQuery: 'not-found-xyz',
        onHighlightMatch: NOOP,
        onLoadOlder: NOOP,
        onClose: NOOP,
      }),
    );
    expect(zhEmpty).toContain('0 / 0');
    expect(zhEmpty).toContain('当前已加载的 5 条消息中无匹配结果，可更换关键词或切换发言人。');
    expect(zhEmpty).toContain('加载中…');
    expect(zhEmpty).toContain('disabled=""');

    useI18nStore.setState({ locale: 'en' });
    const enThread: Thread = { ...SAMPLE_THREAD, messages: MESSAGES.filter((m) => m.from !== 'h1::fe') };
    const enEmpty = renderToStaticMarkup(
      createElement(ChatSearchBar, {
        thread: enThread,
        agents: AGENTS,
        hasMoreBefore: true,
        initialQuery: 'no-such-term',
        onHighlightMatch: NOOP,
        onLoadOlder: NOOP,
        onClose: NOOP,
      }),
    );
    expect(enEmpty).toContain('All senders');
    expect(enEmpty).toContain('Previous match');
    expect(enEmpty).toContain('Next match');
    expect(enEmpty).toContain('Close search');
    expect(enEmpty).toContain('Load older messages');
    expect(enEmpty).toContain('No matches in 4 loaded messages. Try another keyword or sender.');
    expect(enEmpty).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
