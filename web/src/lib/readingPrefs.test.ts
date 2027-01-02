import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReadingPrefsSection } from '@/features/settings/modals/ReadingPrefsSection';
import { setSsrLocaleOverride } from '@/lib/i18n';
import {
  DEFAULT_READING_PREFS,
  getReadingPrefs,
  getServerReadingPrefs,
  normalizeReadingPrefs,
  READING_PREFS_STORAGE_KEY,
  setReadingPrefs,
  subscribeReadingPrefs,
} from '@/lib/readingPrefs';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
}

describe('Wave 18C: readingPrefs local storage, snapshot stability & ReadingPrefsSection SSR (pure Node)', () => {
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    setSsrLocaleOverride(null);
    Object.defineProperty(globalThis, 'localStorage', { value: originalLocalStorage, configurable: true });
    setReadingPrefs(DEFAULT_READING_PREFS);
    vi.restoreAllMocks();
  });

  it('returns default prefs, persists valid patches, and falls back safely on corrupt JSON or unknown enums', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });

    expect(getReadingPrefs()).toBe(DEFAULT_READING_PREFS);
    expect(getReadingPrefs()).toEqual({ fontSize: 'default', density: 'comfortable' });

    const updated = setReadingPrefs({ fontSize: 'large' });
    expect(updated).toEqual({ fontSize: 'large', density: 'comfortable' });
    expect(JSON.parse(mem.getItem(READING_PREFS_STORAGE_KEY)!)).toEqual({ fontSize: 'large', density: 'comfortable' });

    const both = setReadingPrefs({ density: 'relaxed' });
    expect(both).toEqual({ fontSize: 'large', density: 'relaxed' });

    // Unknown enum values fall back per field
    mem.setItem(READING_PREFS_STORAGE_KEY, JSON.stringify({ fontSize: 'huge', density: 'compact' }));
    expect(getReadingPrefs()).toEqual({ fontSize: 'default', density: 'compact' });

    // Corrupt JSON falls back to full default
    mem.setItem(READING_PREFS_STORAGE_KEY, '{broken json');
    expect(getReadingPrefs()).toBe(DEFAULT_READING_PREFS);

    // Direct normalizer guard
    expect(normalizeReadingPrefs(null)).toEqual(DEFAULT_READING_PREFS);
    expect(normalizeReadingPrefs({ fontSize: 'xlarge', density: 'bad' })).toEqual({
      fontSize: 'xlarge',
      density: 'comfortable',
    });
  });

  it('degrades cleanly to in-memory storage when localStorage throws or is unavailable', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('QuotaExceededError'); },
      },
      configurable: true,
    });

    const next = setReadingPrefs({ fontSize: 'xlarge', density: 'compact' });
    expect(next).toEqual({ fontSize: 'xlarge', density: 'compact' });
    expect(getReadingPrefs()).toEqual({ fontSize: 'xlarge', density: 'compact' });
    expect(Object.is(getReadingPrefs(), next)).toBe(true);
  });

  it('maintains frozen Object.is snapshot stability and suppresses notifications on no-op writes', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });

    expect(getServerReadingPrefs()).toBe(DEFAULT_READING_PREFS);
    expect(Object.isFrozen(DEFAULT_READING_PREFS)).toBe(true);

    const listener = vi.fn();
    const unsub = subscribeReadingPrefs(listener);
    try {
      const snap1 = getReadingPrefs();
      const snap2 = getReadingPrefs();
      expect(Object.is(snap1, snap2)).toBe(true);

      // No-op write does not notify or change reference
      const noop = setReadingPrefs({ fontSize: 'default', density: 'comfortable' });
      expect(Object.is(noop, snap1)).toBe(true);
      expect(listener).not.toHaveBeenCalled();

      // Real change notifies once and freezes snapshot
      const changed = setReadingPrefs({ fontSize: 'large' });
      expect(listener).toHaveBeenCalledTimes(1);
      expect(Object.isFrozen(changed)).toBe(true);
      expect(Object.is(getReadingPrefs(), changed)).toBe(true);

      // Duplicate write with identical value is ignored
      const dup = setReadingPrefs({ fontSize: 'large' });
      expect(Object.is(dup, changed)).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it('renders ReadingPrefsSection in ZH and EN with exact Spec §4 microcopy and EN 0 CJK', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });
    setReadingPrefs(DEFAULT_READING_PREFS);

    setSsrLocaleOverride('zh-CN');
    const zhHtml = renderToStaticMarkup(createElement(ReadingPrefsSection));
    expect(zhHtml).toContain('消息字号');
    expect(zhHtml).toContain('仅调整会话消息正文大小，本机保存');
    expect(zhHtml).toContain('消息间距');
    expect(zhHtml).toContain('控制对话列表的紧凑程度，即时生效');
    expect(zhHtml).toContain('选择消息字号');
    expect(zhHtml).toContain('选择消息间距');
    expect(zhHtml).toContain('>标准<');
    expect(zhHtml).toContain('>偏大<');
    expect(zhHtml).toContain('>大号<');
    expect(zhHtml).toContain('>紧凑<');
    expect(zhHtml).toContain('>宽松<');
    expect(zhHtml).toContain('role="radiogroup"');
    expect(zhHtml).toContain('role="radio"');
    expect(zhHtml).toContain('aria-checked="true"');

    setSsrLocaleOverride('en');
    const enHtml = renderToStaticMarkup(createElement(ReadingPrefsSection));
    expect(enHtml).toContain('Message font size');
    expect(enHtml).toContain('Adjusts chat message text size on this device');
    expect(enHtml).toContain('Message spacing');
    expect(enHtml).toContain('Controls chat message spacing immediately');
    expect(enHtml).toContain('Select message font size');
    expect(enHtml).toContain('Select message spacing');
    expect(enHtml).toContain('>Default<');
    expect(enHtml).toContain('>Large<');
    expect(enHtml).toContain('>XL<');
    expect(enHtml).toContain('>Compact<');
    expect(enHtml).toContain('>Relaxed<');
    expect(/[\u4e00-\u9fff]/.test(enHtml)).toBe(false);
  });

  it('scopes global.css reading preference overrides strictly to non-default chat message selectors', () => {
    const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), '../styles/global.css');
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toContain('[data-chat-density="compact"]');
    expect(css).toContain('[data-chat-density="relaxed"]');
    expect(css).toContain('[data-chat-font="large"] [data-markdown-variant="chat"]');
    expect(css).toContain('[data-chat-font="large"] [data-chat-msg-text]');
    expect(css).toContain('[data-chat-font="xlarge"] [data-markdown-variant="chat"]');
    expect(css).toContain('[data-chat-font="xlarge"] [data-chat-msg-text]');
    expect(css).not.toContain('[data-chat-font="default"]');
    expect(css).not.toContain('[data-chat-density="comfortable"]');
    expect(css).not.toContain('[data-markdown-variant="document"]');
  });
});
