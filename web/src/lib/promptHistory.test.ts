import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPromptHistoryKey,
  getPromptHistory,
  isCursorOnFirstLine,
  isCursorOnLastLine,
  MAX_PROMPT_HISTORY_CHARS,
  MAX_PROMPT_HISTORY_PER_THREAD,
  MAX_PROMPT_HISTORY_THREADS,
  PROMPT_HISTORY_STORAGE_KEY,
  readPromptHistoryMap,
  recordPromptHistory,
  resetPromptHistoryMemoryForTest,
  resolveEffectivePromptHistory,
  type StorageLike,
  stepPromptHistory,
} from '@/lib/promptHistory';

function createMemStorage(): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
    removeItem: (k) => { delete data[k]; },
  };
}

describe('Wave 18A: promptHistory pure store, backfill & state machine (pure Node)', () => {
  beforeEach(() => resetPromptHistoryMemoryForTest());
  afterEach(() => resetPromptHistoryMemoryForTest());

  it('isolates by hostId::threadId, dedupes adjacent entries, clips 4000 chars, and enforces 30/thread + 40-thread LRU', () => {
    expect(buildPromptHistoryKey('', 't1')).toBe('');
    expect(buildPromptHistoryKey('h1', '  ')).toBe('');
    expect(buildPromptHistoryKey('h1', 't1')).toBe('h1::t1');

    const storage = createMemStorage();
    expect(recordPromptHistory('h1', 't1', '   ', { storage })).toBe(false);
    expect(recordPromptHistory('h1', 't1', '第一条指令', { storage, nowMs: 1000 })).toBe(true);
    // Adjacent duplicate refreshes updatedAt without duplicating entry
    expect(recordPromptHistory('h1', 't1', '第一条指令', { storage, nowMs: 2000 })).toBe(true);
    expect(getPromptHistory('h1', 't1', storage)).toEqual(['第一条指令']);
    expect(readPromptHistoryMap(storage)['h1::t1'].updatedAt).toBe(2000);

    // Cross-host and cross-thread isolation
    expect(getPromptHistory('h2', 't1', storage)).toEqual([]);
    expect(getPromptHistory('h1', 't2', storage)).toEqual([]);

    // 4000-char clipping
    const huge = '字'.repeat(MAX_PROMPT_HISTORY_CHARS + 50);
    recordPromptHistory('h1', 't1', huge, { storage, nowMs: 3000 });
    expect(Array.from(getPromptHistory('h1', 't1', storage)[0]).length).toBe(MAX_PROMPT_HISTORY_CHARS);

    // 30 per-thread cap
    for (let i = 1; i <= 35; i += 1) {
      recordPromptHistory('h1', 't_cap', `cmd-${i}`, { storage, nowMs: 4000 + i });
    }
    const capped = getPromptHistory('h1', 't_cap', storage);
    expect(capped).toHaveLength(MAX_PROMPT_HISTORY_PER_THREAD);
    expect(capped[0]).toBe('cmd-35');
    expect(capped[capped.length - 1]).toBe('cmd-6');

    // 40-thread global LRU cap
    for (let t = 1; t <= 45; t += 1) {
      recordPromptHistory('h1', `t_lru_${t}`, `hello ${t}`, { storage, nowMs: 10000 + t });
    }
    const allKeys = Object.keys(readPromptHistoryMap(storage));
    expect(allKeys).toHaveLength(MAX_PROMPT_HISTORY_THREADS);
    expect(allKeys).not.toContain('h1::t1');
    expect(allKeys).not.toContain('h1::t_lru_1');
    expect(allKeys).toContain('h1::t_lru_45');
  });

  it('survives corrupt/throwing storage and backfills read-only from loaded user messages stripping file ref headers', () => {
    const badStorage: StorageLike = {
      getItem: () => '{broken json',
      setItem: () => { throw new Error('quota exceeded'); },
    };
    expect(readPromptHistoryMap(badStorage)).toEqual({});
    expect(recordPromptHistory('h1', 't_mem', '内存降级指令', { nowMs: 1000 })).toBe(true);
    expect(getPromptHistory('h1', 't_mem')).toEqual(['内存降级指令']);

    const storage = createMemStorage();
    const loaded = [
      { from: 'user', text: '旧命令 A' },
      { from: 'agent', text: 'AI 回复不应进入历史' },
      { from: 'user', text: '[引用本机文件]\n- a.ts (`/Users/secret/repo/a.ts`)\n\n检查这个文件' },
      { from: 'user', text: '检查这个文件' }, // adjacent duplicate
      { from: 'user', streaming: true, text: '流式未完成消息不应进入' },
      { from: 'user', text: '   ' },
      { from: 'user', text: '最新命令 B' },
    ];
    const resolved = resolveEffectivePromptHistory('h1', 't_backfill', loaded, storage);
    expect(resolved).toEqual(['最新命令 B', '检查这个文件', '旧命令 A']);
    // Read-only backfill must NOT write to localStorage
    expect(PROMPT_HISTORY_STORAGE_KEY in storage.data).toBe(false);

    // Once local history exists, it takes precedence
    recordPromptHistory('h1', 't_backfill', '本地记录优先', { storage, nowMs: 5000 });
    expect(resolveEffectivePromptHistory('h1', 't_backfill', loaded, storage)).toEqual(['本地记录优先']);
  });

  it('detects first/last lines accurately and drives ↑/↓/Esc state machine with strict guards', () => {
    const multi = 'line 1\nline 2\nline 3';
    expect(isCursorOnFirstLine(multi, 0)).toBe(true);
    expect(isCursorOnFirstLine(multi, 6)).toBe(true);
    expect(isCursorOnFirstLine(multi, 7)).toBe(false);
    expect(isCursorOnLastLine(multi, multi.length)).toBe(true);
    expect(isCursorOnLastLine(multi, 14)).toBe(true);
    expect(isCursorOnLastLine(multi, 13)).toBe(false);

    const history = ['最新指令', '多行第一行\n多行第二行', '最早指令'];

    // Guards: IME, modifiers, popovers, non-collapsed selection, empty history, non-empty input when not browsing
    expect(stepPromptHistory({ event: { key: 'ArrowUp', isComposing: true }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: null })).toBeNull();
    expect(stepPromptHistory({ event: { key: 'ArrowUp', keyCode: 229 }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: null })).toBeNull();
    expect(stepPromptHistory({ event: { key: 'ArrowUp', metaKey: true }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: null })).toBeNull();
    expect(stepPromptHistory({ event: { key: 'ArrowUp', shiftKey: true }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: null })).toBeNull();
    expect(stepPromptHistory({ event: { key: 'ArrowUp' }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: true, history, nav: null })).toBeNull();
    expect(stepPromptHistory({ event: { key: 'ArrowUp' }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history: [], nav: null })).toBeNull();
    expect(stepPromptHistory({ event: { key: 'ArrowUp' }, input: '已有草稿', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: null })).toBeNull();

    // Enter browse mode from empty input with ArrowUp -> index 0, cursor at start
    const s1 = stepPromptHistory({ event: { key: 'ArrowUp' }, input: '', selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: null });
    expect(s1).toEqual({ nextInput: '最新指令', nextNav: { index: 0, total: 3, savedDraft: '' }, cursorPlacement: 'start' });

    // Non-collapsed selection while browsing does not hijack ArrowUp
    expect(stepPromptHistory({ event: { key: 'ArrowUp' }, input: s1!.nextInput, selectionStart: 0, selectionEnd: 2, popoversOpen: false, history, nav: s1!.nextNav })).toBeNull();

    // Step older to multiline entry -> cursor placed at start
    const s2 = stepPromptHistory({ event: { key: 'ArrowUp' }, input: s1!.nextInput, selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: s1!.nextNav });
    expect(s2).toEqual({ nextInput: '多行第一行\n多行第二行', nextNav: { index: 1, total: 3, savedDraft: '' }, cursorPlacement: 'start' });

    // ArrowUp on line 2 of multiline entry is NOT intercepted
    expect(stepPromptHistory({ event: { key: 'ArrowUp' }, input: s2!.nextInput, selectionStart: 8, selectionEnd: 8, popoversOpen: false, history, nav: s2!.nextNav })).toBeNull();
    // ArrowDown on line 1 of multiline entry is NOT intercepted
    expect(stepPromptHistory({ event: { key: 'ArrowDown' }, input: s2!.nextInput, selectionStart: 2, selectionEnd: 2, popoversOpen: false, history, nav: s2!.nextNav })).toBeNull();

    // ArrowUp on line 1 reaches oldest entry and stays clamped
    const s3 = stepPromptHistory({ event: { key: 'ArrowUp' }, input: s2!.nextInput, selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: s2!.nextNav });
    expect(s3).toEqual({ nextInput: '最早指令', nextNav: { index: 2, total: 3, savedDraft: '' }, cursorPlacement: 'start' });
    const s3Clamped = stepPromptHistory({ event: { key: 'ArrowUp' }, input: s3!.nextInput, selectionStart: 0, selectionEnd: 0, popoversOpen: false, history, nav: s3!.nextNav });
    expect(s3Clamped?.nextNav?.index).toBe(2);

    // ArrowDown steps newer with cursor at end, then exits past index 0 restoring savedDraft
    const sBack1 = stepPromptHistory({ event: { key: 'ArrowDown' }, input: s3!.nextInput, selectionStart: 4, selectionEnd: 4, popoversOpen: false, history, nav: s3!.nextNav });
    expect(sBack1).toEqual({ nextInput: '多行第一行\n多行第二行', nextNav: { index: 1, total: 3, savedDraft: '' }, cursorPlacement: 'end' });
    const sBack0 = stepPromptHistory({ event: { key: 'ArrowDown' }, input: sBack1!.nextInput, selectionStart: sBack1!.nextInput.length, selectionEnd: sBack1!.nextInput.length, popoversOpen: false, history, nav: sBack1!.nextNav });
    expect(sBack0).toEqual({ nextInput: '最新指令', nextNav: { index: 0, total: 3, savedDraft: '' }, cursorPlacement: 'end' });
    const sExit = stepPromptHistory({ event: { key: 'ArrowDown' }, input: sBack0!.nextInput, selectionStart: 4, selectionEnd: 4, popoversOpen: false, history, nav: sBack0!.nextNav });
    expect(sExit).toEqual({ nextInput: '', nextNav: null, cursorPlacement: 'end' });

    // Escape immediately exits and restores savedDraft
    const sEsc = stepPromptHistory({ event: { key: 'Escape' }, input: '最早指令', selectionStart: 0, selectionEnd: 2, popoversOpen: false, history, nav: { index: 2, total: 3, savedDraft: '原草稿' } });
    expect(sEsc).toEqual({ nextInput: '原草稿', nextNav: null, cursorPlacement: 'end' });
  });
});
