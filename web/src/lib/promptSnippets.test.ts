import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ComposerSnippetsButton } from '@/features/composer/ComposerSnippetsButton';
import { ComposerSnippetsPopover } from '@/features/composer/ComposerSnippetsPopover';
import { useI18nStore, type Locale } from '@/lib/i18n';
import {
  addCustomPromptSnippet,
  appendSnippetToDraft,
  deleteCustomPromptSnippet,
  filterPromptSnippets,
  getBuiltinPromptSnippets,
  MAX_CUSTOM_SNIPPETS,
  MAX_SNIPPET_CONTENT_CHARS,
  MAX_SNIPPET_TITLE_CHARS,
  type PromptSnippet,
  readCustomPromptSnippets,
  resetPromptSnippetsMemoryForTest,
  type StorageLike,
  subscribePromptSnippets,
} from './promptSnippets';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

describe('Wave 16F: promptSnippets & ComposerSnippets UI SSR (pure Node)', () => {
  afterEach(() => {
    resetPromptSnippetsMemoryForTest();
    useI18nStore.setState({ locale: INITIAL_LOCALE });
  });

  it('provides 4 read-only ZH/EN built-in snippets with 0 CJK in EN', () => {
    const zh = getBuiltinPromptSnippets(true);
    const en = getBuiltinPromptSnippets(false);
    expect(zh).toHaveLength(4);
    expect(en).toHaveLength(4);
    for (const item of en) {
      expect(item.builtin).toBe(true);
      expect(item.title).not.toMatch(/[\u4e00-\u9fff]/);
      expect(item.content).not.toMatch(/[\u4e00-\u9fff]/);
    }
    const storage = createMemoryStorage();
    expect(deleteCustomPromptSnippet(zh[0].id, storage)).toBe(false);
  });

  it('handles custom add/delete, truncation, 40-item limit, storage errors, and stable snapshot identity', () => {
    const storage = createMemoryStorage();
    expect(addCustomPromptSnippet('ignored', '   ', { storage })).toEqual({ ok: false, error: 'empty_content' });

    const created = addCustomPromptSnippet('', 'Inspect failing build logs and cite exact lines', { storage, nowMs: 100 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.item.title).toBe('Inspect failing build lo');
    expect(readCustomPromptSnippets(storage)).toHaveLength(1);

    const longRes = addCustomPromptSnippet('T'.repeat(80), 'C'.repeat(MAX_SNIPPET_CONTENT_CHARS + 50), { storage, nowMs: 200 });
    expect(longRes.ok).toBe(true);
    if (longRes.ok) {
      expect(Array.from(longRes.item.title).length).toBe(MAX_SNIPPET_TITLE_CHARS);
      expect(Array.from(longRes.item.content).length).toBe(MAX_SNIPPET_CONTENT_CHARS);
    }

    expect(deleteCustomPromptSnippet(created.item.id, storage)).toBe(true);
    expect(deleteCustomPromptSnippet('missing-id', storage)).toBe(false);

    // Fill to MAX_CUSTOM_SNIPPETS (40) and verify limit_reached
    for (let i = readCustomPromptSnippets(storage).length; i < MAX_CUSTOM_SNIPPETS; i += 1) {
      const r = addCustomPromptSnippet(`S${i}`, `Body ${i}`, { storage, nowMs: 300 + i });
      expect(r.ok).toBe(true);
    }
    expect(addCustomPromptSnippet('Overflow', 'Too many', { storage, nowMs: 999 })).toEqual({ ok: false, error: 'limit_reached' });

    // Throwing storage degrades safely without throwing
    const broken: StorageLike = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(() => addCustomPromptSnippet('Safe', 'Body', { storage: broken })).not.toThrow();

    // Default memory store keeps stable reference identity across reads until mutated
    let calls = 0;
    const unsub = subscribePromptSnippets(() => { calls += 1; });
    const snap1 = readCustomPromptSnippets();
    const snap2 = readCustomPromptSnippets();
    expect(snap1).toBe(snap2);
    const added = addCustomPromptSnippet('Mem', 'Check diff');
    expect(added.ok).toBe(true);
    expect(calls).toBe(1);
    const snap3 = readCustomPromptSnippets();
    expect(snap3).not.toBe(snap1);
    expect(readCustomPromptSnippets()).toBe(snap3);
    unsub();
  });

  it('filters snippets case-insensitively and appends to existing draft without overwriting', () => {
    const builtins = getBuiltinPromptSnippets(false);
    expect(filterPromptSnippets(builtins, 'root cause')).toHaveLength(1);
    expect(filterPromptSnippets(builtins, 'NON_EXISTENT_XYZ')).toHaveLength(0);

    expect(appendSnippetToDraft('', 'Check logs')).toBe('Check logs');
    expect(appendSnippetToDraft('   ', 'Check logs')).toBe('Check logs');
    expect(appendSnippetToDraft('Existing draft line', 'Check logs')).toBe('Existing draft line\n\nCheck logs');
    expect(appendSnippetToDraft('Existing draft', '   ')).toBe('Existing draft');
  });

  it('renders ComposerSnippetsButton & ComposerSnippetsPopover SSR in ZH and EN (0 CJK)', () => {
    const customList: PromptSnippet[] = [
      { id: 'custom-1', title: 'My Review Prompt', content: 'Review PR for edge cases', createdAt: 10 },
    ];

    useI18nStore.setState({ locale: 'zh-CN' });
    const btnZh = renderToStaticMarkup(createElement(ComposerSnippetsButton, { open: false, onToggle: NOOP }));
    expect(btnZh).toContain('data-testid="composer-snippets-btn"');
    expect(btnZh).toContain('使用指令模板');
    expect(btnZh).toContain('模板');

    const popZh = renderToStaticMarkup(
      createElement(ComposerSnippetsPopover, {
        open: true,
        currentInput: '先看报错日志再定位根因',
        onSelectSnippet: NOOP,
        onClose: NOOP,
        customSnippetsOverride: customList,
      }),
    );
    expect(popZh).toContain('新建模板');
    expect(popZh).toContain('存当前输入为模板');
    expect(popZh).toContain('我的模板');
    expect(popZh).toContain('内置模板');
    expect(popZh).toContain('data-testid="snippet-delete-custom-1"');
    expect(popZh).not.toContain('snippet-delete-builtin:');

    const emptyZh = renderToStaticMarkup(
      createElement(ComposerSnippetsPopover, {
        open: true,
        currentInput: '',
        initialQuery: 'no-such-match-xyz',
        initialCreateOpen: true,
        onSelectSnippet: NOOP,
        onClose: NOOP,
        customSnippetsOverride: [],
      }),
    );
    expect(emptyZh).toContain('保存模板');
    expect(emptyZh).toContain('未找到匹配的指令模板，可更换关键词或点击「新建模板」。');

    useI18nStore.setState({ locale: 'en' });
    const popEn = renderToStaticMarkup(
      createElement(ComposerSnippetsPopover, {
        open: true,
        currentInput: 'Check CI logs first',
        initialQuery: 'no-such-match-xyz',
        onSelectSnippet: NOOP,
        onClose: NOOP,
        customSnippetsOverride: customList,
      }),
    );
    expect(popEn).toContain('New snippet');
    expect(popEn).toContain('Save input as snippet');
    expect(popEn).toContain('No matching snippets. Try another keyword or click New snippet.');
    expect(popEn).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
