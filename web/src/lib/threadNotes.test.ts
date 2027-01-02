import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatHeaderQuickButtons } from '@/features/chat/ChatHeaderQuickButtons';
import { ChatScratchpadBar } from '@/features/chat/ChatScratchpadBar';
import { setSsrLocaleOverride } from '@/lib/i18n';
import {
  buildThreadNoteKey,
  clearThreadNote,
  flushThreadNoteByKey,
  getThreadNote,
  MAX_THREAD_NOTE_CHARS,
  MAX_THREAD_NOTE_THREADS,
  readThreadNoteMap,
  setThreadNote,
  subscribeThreadNotes,
  THREAD_NOTES_STORAGE_KEY,
} from '@/lib/threadNotes';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
}

describe('Wave 18D: threadNotes local store, LRU, isolation & ChatScratchpadBar SSR (pure Node)', () => {
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    setSsrLocaleOverride(null);
    Object.defineProperty(globalThis, 'localStorage', { value: originalLocalStorage, configurable: true });
    vi.restoreAllMocks();
  });

  it('isolates notes by hostId::threadId, deletes empty notes, and removes storage key when empty', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });

    expect(buildThreadNoteKey('', 't1')).toBeNull();
    expect(buildThreadNoteKey('h1', '  ')).toBeNull();
    expect(setThreadNote('', 't1', 'ignored')).toBe(false);

    expect(setThreadNote('h1', 't1', 'First thread idea', 100)).toBe(true);
    expect(setThreadNote('h1', 't2', 'Second thread idea', 200)).toBe(true);
    expect(setThreadNote('h2', 't1', 'Other host same thread id', 300)).toBe(true);

    expect(getThreadNote('h1', 't1')).toBe('First thread idea');
    expect(getThreadNote('h1', 't2')).toBe('Second thread idea');
    expect(getThreadNote('h2', 't1')).toBe('Other host same thread id');

    // Whitespace-only note deletes key; clearing last note removes storage entry
    expect(setThreadNote('h1', 't1', '   \n\t  ')).toBe(true);
    expect(getThreadNote('h1', 't1')).toBe('');
    expect(clearThreadNote('h1', 't2')).toBe(true);
    expect(clearThreadNote('h2', 't1')).toBe(true);
    expect(mem.getItem(THREAD_NOTES_STORAGE_KEY)).toBeNull();
    // Clearing non-existent note is a no-op
    expect(clearThreadNote('h1', 't1')).toBe(false);
  });

  it('truncates by Unicode code points to 12,000 chars and evicts oldest threads beyond 60 LRU cap', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });

    const astral = '🚀'.repeat(MAX_THREAD_NOTE_CHARS + 25);
    setThreadNote('h1', 'long', astral, 1000);
    expect(Array.from(getThreadNote('h1', 'long')).length).toBe(MAX_THREAD_NOTE_CHARS);

    mem.clear();
    for (let i = 1; i <= MAX_THREAD_NOTE_THREADS + 5; i += 1) {
      setThreadNote('h1', `t-${i}`, `note-${i}`, i * 10);
    }
    const map = readThreadNoteMap();
    expect(Object.keys(map).length).toBe(MAX_THREAD_NOTE_THREADS);
    expect(getThreadNote('h1', 't-1')).toBe('');
    expect(getThreadNote('h1', 't-5')).toBe('');
    expect(getThreadNote('h1', 't-6')).toBe('note-6');
    expect(getThreadNote('h1', `t-${MAX_THREAD_NOTE_THREADS + 5}`)).toBe(`note-${MAX_THREAD_NOTE_THREADS + 5}`);
  });

  it('recovers from corrupt JSON, degrades to memory on throwing localStorage, and keeps frozen Object.is snapshots', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });
    mem.setItem(THREAD_NOTES_STORAGE_KEY, '{corrupt json');
    expect(readThreadNoteMap()).toEqual({});

    const snap1 = readThreadNoteMap();
    const snap2 = readThreadNoteMap();
    expect(Object.is(snap1, snap2)).toBe(true);
    expect(Object.isFrozen(snap1)).toBe(true);

    // Cross-thread flushThreadNoteByKey writes strictly to previous key without bleeding into target thread
    const keyA = buildThreadNoteKey('host-a', 'thread-a');
    const keyB = buildThreadNoteKey('host-a', 'thread-b');
    expect(flushThreadNoteByKey(keyA, 'Draft A before switch', 500)).toBe(true);
    expect(getThreadNote('host-a', 'thread-a')).toBe('Draft A before switch');
    expect(getThreadNote('host-a', 'thread-b')).toBe('');
    expect(flushThreadNoteByKey(keyB, 'Draft B after switch', 600)).toBe(true);
    expect(getThreadNote('host-a', 'thread-a')).toBe('Draft A before switch');
    expect(getThreadNote('host-a', 'thread-b')).toBe('Draft B after switch');

    // Duplicate identical flush suppresses listener notification
    const listener = vi.fn();
    const unsub = subscribeThreadNotes(listener);
    try {
      expect(flushThreadNoteByKey(keyA, 'Draft A before switch', 700)).toBe(false);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsub();
    }

    // Throwing localStorage degrades cleanly to memory
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('QuotaExceededError'); },
      },
      configurable: true,
    });
    expect(setThreadNote('h-mem', 't-mem', 'in-memory note', 900)).toBe(true);
    expect(getThreadNote('h-mem', 't-mem')).toBe('in-memory note');
  });

  it('renders ChatScratchpadBar and topbar notes trigger in ZH and EN with exact Spec §4 microcopy and EN 0 CJK', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });
    setThreadNote('h1', 't1', 'Check API retry logic', 100);

    setSsrLocaleOverride('zh-CN');
    const zhBar = renderToStaticMarkup(
      createElement(ChatScratchpadBar, { hostId: 'h1', threadId: 't1', onInsertToInput: () => {}, onClose: () => {} }),
    );
    expect(zhBar).toContain('本机便签');
    expect(zhBar).toContain('随手记下要点、待办或分段思路，仅保存在本机浏览器…');
    expect(zhBar).toContain('插入输入框');
    expect(zhBar).toContain('复制');
    expect(zhBar).toContain('清空便签');
    expect(zhBar).toContain('收起便签');
    expect(zhBar).toContain('Check API retry logic');

    const zhBtnWithDot = renderToStaticMarkup(
      createElement(ChatHeaderQuickButtons, {
        showSearchButton: true, notesOpen: false, hasNote: true, onToggleNotes: () => {},
        showFilesButton: false, showDocsButton: false, showDiffButton: false,
        visibleDocsCount: 0, diffChangesCount: 0,
        onOpenFiles: () => {}, onOpenDocs: () => {}, onOpenDiff: () => {},
      }),
    );
    expect(zhBtnWithDot).toContain('打开本机便签');
    expect(zhBtnWithDot).toContain('data-testid="topbar-chat-notes-btn"');
    expect(zhBtnWithDot).toContain('data-testid="topbar-chat-notes-dot"');

    setSsrLocaleOverride('en');
    const enBar = renderToStaticMarkup(
      createElement(ChatScratchpadBar, { hostId: 'h1', threadId: 't1', onInsertToInput: () => {}, onClose: () => {} }),
    );
    expect(enBar).toContain('Local scratchpad');
    expect(enBar).toContain('Jot down notes, tasks, or rough ideas — saved only in this browser…');
    expect(enBar).toContain('Insert into input');
    expect(enBar).toContain('Copy');
    expect(enBar).toContain('Clear notes');
    expect(enBar).toContain('Close scratchpad');
    expect(/[\u4e00-\u9fff]/.test(enBar)).toBe(false);

    const enBtnNoDot = renderToStaticMarkup(
      createElement(ChatHeaderQuickButtons, {
        showSearchButton: true, notesOpen: false, hasNote: false, onToggleNotes: () => {},
        showFilesButton: false, showDocsButton: false, showDiffButton: false,
        visibleDocsCount: 0, diffChangesCount: 0,
        onOpenFiles: () => {}, onOpenDocs: () => {}, onOpenDiff: () => {},
      }),
    );
    expect(enBtnNoDot).toContain('Open local scratchpad');
    expect(enBtnNoDot).not.toContain('topbar-chat-notes-dot');
    expect(/[\u4e00-\u9fff]/.test(enBtnNoDot)).toBe(false);
  });
});
