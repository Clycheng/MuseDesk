import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { renderDraftStatusBar } from '@/features/composer/ChatComposerChrome';
import { SidebarDraftBadge } from '@/features/sidebar/SidebarDraftBadge';
import { formatSidebarDraftPreview } from '@/features/sidebar/sidebarPreview';
import {
  buildThreadDraftKey,
  clearThreadDraft,
  flushThreadDraftByKey,
  getThreadDraft,
  MAX_THREAD_DRAFT_CHARS,
  MAX_THREAD_DRAFT_COUNT,
  readThreadDraftMap,
  resetThreadDraftsMemoryForTest,
  saveThreadDraft,
  type StorageLike,
  subscribeThreadDrafts,
} from './threadDrafts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

describe('Wave 16D: threadDrafts, sidebar preview & draft UI SSR (pure Node)', () => {
  afterEach(() => {
    resetThreadDraftsMemoryForTest();
  });

  it('isolates drafts by hostId::threadId, clears whitespace-only input, and truncates over 8000 chars', () => {
    const storage = createMemoryStorage();
    expect(buildThreadDraftKey('host-a', 't1')).toBe('host-a::t1');
    expect(buildThreadDraftKey('', 't1')).toBe('');

    saveThreadDraft('host-a', 't1', 'Draft on host A', { storage, nowMs: 100 });
    saveThreadDraft('host-b', 't1', 'Draft on host B', { storage, nowMs: 200 });
    expect(getThreadDraft('host-a', 't1', storage)).toBe('Draft on host A');
    expect(getThreadDraft('host-b', 't1', storage)).toBe('Draft on host B');

    // Whitespace-only input clears existing key
    saveThreadDraft('host-a', 't1', '   \n\t  ', { storage, nowMs: 300 });
    expect(getThreadDraft('host-a', 't1', storage)).toBe('');
    expect(getThreadDraft('host-b', 't1', storage)).toBe('Draft on host B');

    // Flush helper by composite key
    flushThreadDraftByKey('host-a::t1', 'Flushed text', { storage, nowMs: 350 });
    expect(getThreadDraft('host-a', 't1', storage)).toBe('Flushed text');
    clearThreadDraft('host-a', 't1', storage);
    expect(getThreadDraft('host-a', 't1', storage)).toBe('');

    // Truncates above MAX_THREAD_DRAFT_CHARS (8000)
    const huge = '中'.repeat(MAX_THREAD_DRAFT_CHARS + 25);
    saveThreadDraft('host-a', 't-long', huge, { storage, nowMs: 400 });
    expect(Array.from(getThreadDraft('host-a', 't-long', storage)).length).toBe(MAX_THREAD_DRAFT_CHARS);
  });

  it('evicts oldest drafts via LRU beyond 60 threads and degrades safely when storage throws', () => {
    const storage = createMemoryStorage();
    for (let i = 1; i <= MAX_THREAD_DRAFT_COUNT + 5; i += 1) {
      saveThreadDraft('h1', `t-${i}`, `draft ${i}`, { storage, nowMs: i * 10 });
    }
    const map = readThreadDraftMap(storage);
    expect(Object.keys(map).length).toBe(MAX_THREAD_DRAFT_COUNT);
    expect(getThreadDraft('h1', 't-1', storage)).toBe('');
    expect(getThreadDraft('h1', 't-5', storage)).toBe('');
    expect(getThreadDraft('h1', 't-6', storage)).toBe('draft 6');
    expect(getThreadDraft('h1', `t-${MAX_THREAD_DRAFT_COUNT + 5}`, storage)).toBe(`draft ${MAX_THREAD_DRAFT_COUNT + 5}`);

    // Throwing storage (Safari private mode / quota exceeded) never throws
    const brokenStorage: StorageLike = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(() => saveThreadDraft('h1', 't-err', 'hello', { storage: brokenStorage })).not.toThrow();
    expect(getThreadDraft('h1', 't-err', brokenStorage)).toBe('');

    // Default in-memory fallback + listener notification in pure Node (no localStorage)
    let notified = 0;
    const unsub = subscribeThreadDrafts(() => { notified += 1; });
    saveThreadDraft('h-mem', 't-mem', 'Memory draft');
    expect(getThreadDraft('h-mem', 't-mem')).toBe('Memory draft');
    expect(notified).toBe(1);
    clearThreadDraft('h-mem', 't-mem');
    expect(getThreadDraft('h-mem', 't-mem')).toBe('');
    expect(notified).toBe(2);
    unsub();
  });

  it('formats sidebar draft preview and renders SidebarDraftBadge & renderDraftStatusBar in ZH and EN (0 CJK)', () => {
    expect(formatSidebarDraftPreview('  hello \n\t  world  ')).toBe('hello world');
    expect(formatSidebarDraftPreview('   ')).toBe('');
    expect(formatSidebarDraftPreview('a'.repeat(60), 10)).toBe(`${'a'.repeat(10)}…`);

    const pickZh = (zh: string, _en: string) => zh;
    const pickEn = (_zh: string, en: string) => en;

    // Active thread or empty draft renders nothing
    expect(renderToStaticMarkup(createElement(SidebarDraftBadge, { active: true, draft: 'hi', pick: pickZh }))).toBe('');
    expect(renderToStaticMarkup(createElement(SidebarDraftBadge, { active: false, draft: '   ', pick: pickZh }))).toBe('');

    const badgeZh = renderToStaticMarkup(createElement(SidebarDraftBadge, { active: false, draft: 'WIP', pick: pickZh }));
    expect(badgeZh).toContain('data-testid="sidebar-draft-badge"');
    expect(badgeZh).toContain('[草稿]');

    const badgeEn = renderToStaticMarkup(createElement(SidebarDraftBadge, { active: false, draft: 'WIP', pick: pickEn }));
    expect(badgeEn).toContain('[Draft]');
    expect(badgeEn).not.toMatch(/[\u4e00-\u9fff]/);

    const barZh = renderToStaticMarkup(renderDraftStatusBar({ hasDraft: true, onClearDraft: () => {}, pick: pickZh }));
    expect(barZh).toContain('data-testid="composer-draft-bar"');
    expect(barZh).toContain('data-testid="composer-clear-draft-btn"');
    expect(barZh).toContain('已保存本地草稿');
    expect(barZh).toContain('清空草稿');
    expect(barZh).toContain('清空当前会话草稿');

    const barEn = renderToStaticMarkup(renderDraftStatusBar({ hasDraft: true, onClearDraft: () => {}, pick: pickEn }));
    expect(barEn).toContain('Draft saved locally');
    expect(barEn).toContain('Clear draft');
    expect(barEn).toContain('Clear draft for current chat');
    expect(barEn).not.toMatch(/[\u4e00-\u9fff]/);
    expect(renderDraftStatusBar({ hasDraft: false, onClearDraft: () => {}, pick: pickEn })).toBeNull();
  });
});
