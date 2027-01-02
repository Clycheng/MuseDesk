import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localeState = { locale: 'zh-CN' as 'zh-CN' | 'en' };

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: localeState.locale,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, en: string) => (localeState.locale === 'en' ? en : zh),
  }),
}));

import { ChatStarredBar, findLoadedStarredMessage } from '@/features/chat/ChatStarredBar';
import {
  buildStarredDigestMarkdown,
  buildStarredExcerpt,
  buildStarredThreadKey,
  EMPTY_STARRED_LIST,
  getStarredMessages,
  MAX_STARRED_EXCERPT_CHARS,
  MAX_STARRED_GLOBAL,
  MAX_STARRED_PER_THREAD,
  readStarredMessagesMap,
  removeStarredMessage,
  resetStarredMessagesMemoryForTest,
  STARRED_MESSAGES_STORAGE_KEY,
  type StorageLike,
  toggleStarredMessage,
} from '@/lib/starredMessages';
import type { Thread } from '@/types/musedesk';

function createMemStorage(): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
    removeItem: (k) => { delete data[k]; },
  };
}

const SAMPLE_THREAD: Thread = {
  id: 'h1:t1',
  rawId: 't1',
  hostId: 'h1',
  type: 'group',
  name: '架构讨论组',
  agentId: '',
  members: [],
  lead: '',
  workspace: '/Users/secret/private-repo',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

describe('Wave 17D: starredMessages pure local store & ChatStarredBar SSR (pure Node)', () => {
  beforeEach(() => {
    localeState.locale = 'zh-CN';
    resetStarredMessagesMemoryForTest();
  });

  afterEach(() => {
    localeState.locale = 'zh-CN';
    resetStarredMessagesMemoryForTest();
    vi.restoreAllMocks();
  });

  it('isolates starred items by hostId::threadId, strips/redacts secrets, clips to 180 chars, and stores zero path fields', () => {
    expect(buildStarredThreadKey('', 't1')).toBe('');
    expect(buildStarredThreadKey('h1', '  ')).toBe('');
    expect(buildStarredThreadKey('h1', 't1')).toBe('h1::t1');

    const storage = createMemStorage();
    const raw = `结论：使用 \`sk-proj-secret123456\` 与 Bearer abcdefgh123456\n<!--MUSEDESK_DETAILS-->\n${'长'.repeat(220)}`;
    const excerpt = buildStarredExcerpt(raw);
    expect(excerpt).toContain('[REDACTED]');
    expect(excerpt).not.toContain('sk-proj-secret123456');
    expect(excerpt).not.toContain('abcdefgh123456');
    expect(excerpt).not.toContain('MUSEDESK_DETAILS');
    expect(Array.from(excerpt).length).toBeLessThanOrEqual(MAX_STARRED_EXCERPT_CHARS + 1);

    const added = toggleStarredMessage('h1', 't1', {
      messageId: 'm1', dbId: 42, senderLabel: '后端工程师', rawText: raw, ts: 1735800000000,
    }, { storage, nowMs: 1000 });
    expect(added.starred).toBe(true);
    expect(added.items).toHaveLength(1);

    // Cross-host and cross-thread strict isolation
    expect(getStarredMessages('h2', 't1', storage)).toEqual([]);
    expect(getStarredMessages('h1', 't2', storage)).toEqual([]);
    expect(getStarredMessages('h1', 't1', storage)).toHaveLength(1);

    // Persisted JSON contains strictly whitelisted keys only (zero path/workspace/rawText)
    const rawJson = storage.data[STARRED_MESSAGES_STORAGE_KEY];
    expect(rawJson).toBeTruthy();
    expect(rawJson).not.toContain('sk-proj-secret123456');
    const savedRec = JSON.parse(rawJson)['h1::t1'][0];
    expect(Object.keys(savedRec).sort()).toEqual(['dbId', 'excerpt', 'messageId', 'senderLabel', 'starredAt', 'ts']);

    // Toggle again removes the star and cleans empty thread key
    const removed = toggleStarredMessage('h1', 't1', {
      messageId: 'm1', senderLabel: '后端工程师', rawText: raw,
    }, { storage, nowMs: 2000 });
    expect(removed.starred).toBe(false);
    expect(removed.items).toEqual([]);
    expect(STARRED_MESSAGES_STORAGE_KEY in storage.data).toBe(false);
  });

  it('enforces per-thread 30 and global 150 LRU eviction caps and supports removeStarredMessage', () => {
    const storage = createMemStorage();
    for (let i = 1; i <= 35; i += 1) {
      toggleStarredMessage('h1', 't_heavy', {
        messageId: `m_${i}`, senderLabel: 'Agent', rawText: `内容 ${i}`, ts: i * 1000,
      }, { storage, nowMs: i * 100 });
    }
    const heavy = getStarredMessages('h1', 't_heavy', storage);
    expect(heavy).toHaveLength(MAX_STARRED_PER_THREAD);
    expect(heavy[0].messageId).toBe('m_35');
    expect(heavy[heavy.length - 1].messageId).toBe('m_6');

    // Fill 6 threads * 30 = 180 items -> global cap trims to 150 newest
    for (let t = 1; t <= 6; t += 1) {
      for (let i = 1; i <= 30; i += 1) {
        toggleStarredMessage('h1', `t_${t}`, {
          messageId: `g_${t}_${i}`, senderLabel: 'Agent', rawText: `item ${t}-${i}`,
        }, { storage, nowMs: 10000 + t * 1000 + i });
      }
    }
    const allMap = readStarredMessagesMap(storage);
    const total = Object.values(allMap).reduce((sum, list) => sum + list.length, 0);
    expect(total).toBe(MAX_STARRED_GLOBAL);
    expect(allMap['h1::t_heavy']).toBeUndefined();

    expect(removeStarredMessage('h1', 't_6', 'g_6_30', { storage })).toBe(true);
    expect(removeStarredMessage('h1', 't_6', 'nonexistent', { storage })).toBe(false);
  });

  it('survives corrupt/throwing storage gracefully and keeps Object.is stable snapshots for React 19', () => {
    const badStorage: StorageLike = {
      getItem: () => '{invalid json',
      setItem: () => { throw new Error('quota exceeded'); },
    };
    expect(readStarredMessagesMap(badStorage)).toEqual({});

    // Empty thread returns exact EMPTY_STARRED_LIST constant
    expect(Object.is(getStarredMessages('h_empty', 't_empty'), EMPTY_STARRED_LIST)).toBe(true);

    // Default memory store returns exact same array reference across reads
    toggleStarredMessage('h1', 't_stable', { messageId: 'm1', senderLabel: 'PM', rawText: '稳定快照验证', ts: 1000 }, { nowMs: 1000 });
    const snap1 = getStarredMessages('h1', 't_stable');
    const snap2 = getStarredMessages('h1', 't_stable');
    expect(Object.is(snap1, snap2)).toBe(true);
  });

  it('generates redacted Markdown digests and renders ChatStarredBar SSR in ZH and EN with EN 0 CJK', () => {
    const items = [
      { messageId: 'm1', dbId: 10, senderLabel: '架构师', excerpt: '确认改用本地存储并脱敏 [REDACTED]', ts: 1735800000000, starredAt: 1000 },
    ];
    const zhMd = buildStarredDigestMarkdown({ threadTitle: '核心方案', items, isZh: true });
    expect(zhMd).toContain('# 收藏消息摘要 — 核心方案');
    expect(zhMd).toContain('确认改用本地存储并脱敏 [REDACTED]');

    const enItems = [
      { messageId: 'm1', dbId: 10, senderLabel: 'Architect', excerpt: 'Confirmed local storage with [REDACTED]', ts: 1735800000000, starredAt: 1000 },
    ];
    const enMd = buildStarredDigestMarkdown({ threadTitle: 'Core Plan', items: enItems, isZh: false });
    expect(enMd).toContain('# Starred Messages Digest — Core Plan');
    expect(enMd).not.toMatch(/[\u4e00-\u9fff]/);

    // ZH empty & populated SSR
    localeState.locale = 'zh-CN';
    const zhEmpty = renderToStaticMarkup(createElement(ChatStarredBar, {
      thread: SAMPLE_THREAD, items: [], onJumpToMessage: vi.fn(), onRemoveStar: vi.fn(), onClose: vi.fn(),
    }));
    expect(zhEmpty).toContain('尚未收藏消息，悬停任意消息点击「收藏」即可保存关键结论');

    const zhList = renderToStaticMarkup(createElement(ChatStarredBar, {
      thread: SAMPLE_THREAD, items, onJumpToMessage: vi.fn(), onRemoveStar: vi.fn(), onClose: vi.fn(),
    }));
    expect(zhList).toContain('复制摘要');
    expect(zhList).toContain('确认改用本地存储并脱敏 [REDACTED]');

    // EN empty & populated SSR -> strictly 0 CJK
    localeState.locale = 'en';
    const enThread: Thread = { ...SAMPLE_THREAD, name: 'Architecture Group' };
    const enEmpty = renderToStaticMarkup(createElement(ChatStarredBar, {
      thread: enThread, items: [], onJumpToMessage: vi.fn(), onRemoveStar: vi.fn(), onClose: vi.fn(),
    }));
    expect(enEmpty).toContain('No starred messages yet — hover any message and click &quot;Star&quot; to save key takeaways');
    expect(enEmpty).not.toMatch(/[\u4e00-\u9fff]/);

    const enList = renderToStaticMarkup(createElement(ChatStarredBar, {
      thread: enThread, items: enItems, onJumpToMessage: vi.fn(), onRemoveStar: vi.fn(), onClose: vi.fn(),
    }));
    expect(enList).toContain('Copy digest');
    expect(enList).toContain('Confirmed local storage with [REDACTED]');
    expect(enList).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('matches loaded starred messages by dbId fallback when client messageId differs (Wave 18B P3 closure)', () => {
    const messages = [
      { id: 'server-msg-42', dbId: 42 },
      { id: 'server-msg-99', dbId: 99 },
    ];
    expect(findLoadedStarredMessage(messages, { messageId: 'local-temp-id', dbId: 42 })).toEqual({ id: 'server-msg-42', dbId: 42 });
    expect(findLoadedStarredMessage(messages, { messageId: 'server-msg-99' })).toEqual({ id: 'server-msg-99', dbId: 99 });
    expect(findLoadedStarredMessage(messages, { messageId: 'missing-id', dbId: 777 })).toBeUndefined();
  });
});
