import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const localeState = { locale: 'zh-CN' as 'zh-CN' | 'en' };

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: localeState.locale,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, en: string) => (localeState.locale === 'en' ? en : zh),
  }),
}));

import { KeyboardShortcutsContent } from '@/components/KeyboardShortcutsModal';
import {
  detectIsApplePlatform,
  formatShortcutKeyToken,
  isEditableShortcutTarget,
  KEYBOARD_SHORTCUT_GROUPS,
  KEYBOARD_SHORTCUT_ITEMS,
  shouldToggleShortcutsModal,
} from '@/lib/keyboardShortcuts';

describe('Wave 17B: keyboardShortcuts logic & modal SSR (pure Node)', () => {
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    localeState.locale = 'zh-CN';
    Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true });
  });

  it('detects Apple vs non-Apple platforms safely including SSR and maps keycap tokens', () => {
    expect(detectIsApplePlatform('MacIntel')).toBe(true);
    expect(detectIsApplePlatform('iPhone')).toBe(true);
    expect(detectIsApplePlatform('Win32')).toBe(false);
    expect(detectIsApplePlatform('Linux x86_64')).toBe(false);

    Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true });
    expect(detectIsApplePlatform()).toBe(false);

    Object.defineProperty(globalThis, 'navigator', { value: { platform: 'MacIntel', userAgent: '' }, configurable: true });
    expect(detectIsApplePlatform()).toBe(true);

    expect(formatShortcutKeyToken('Mod', true)).toBe('⌘');
    expect(formatShortcutKeyToken('Shift', true)).toBe('⇧');
    expect(formatShortcutKeyToken('Mod', false)).toBe('Ctrl');
    expect(formatShortcutKeyToken('Shift', false)).toBe('Shift');
    expect(formatShortcutKeyToken('Enter', true)).toBe('Enter');
  });

  it('contains exactly 12 verified active shortcuts across 3 groups with EN 0 CJK and excludes #', () => {
    expect(KEYBOARD_SHORTCUT_GROUPS.map((g) => g.id)).toEqual(['navigation', 'chat', 'composer']);
    expect(KEYBOARD_SHORTCUT_ITEMS).toHaveLength(12);
    expect(new Set(KEYBOARD_SHORTCUT_ITEMS.map((i) => i.id)).size).toBe(12);

    expect(KEYBOARD_SHORTCUT_ITEMS.filter((i) => i.group === 'navigation')).toHaveLength(4);
    expect(KEYBOARD_SHORTCUT_ITEMS.filter((i) => i.group === 'chat')).toHaveLength(2);
    expect(KEYBOARD_SHORTCUT_ITEMS.filter((i) => i.group === 'composer')).toHaveLength(6);
    expect(KEYBOARD_SHORTCUT_ITEMS.some((i) => i.id === 'prompt-history')).toBe(true);

    for (const group of KEYBOARD_SHORTCUT_GROUPS) {
      expect(group.en).not.toMatch(/[\u4e00-\u9fff]/);
    }
    for (const item of KEYBOARD_SHORTCUT_ITEMS) {
      expect(item.zh.trim().length).toBeGreaterThan(0);
      expect(item.en.trim().length).toBeGreaterThan(0);
      expect(item.en).not.toMatch(/[\u4e00-\u9fff]/);
      for (const chord of item.chords) {
        expect(chord).not.toContain('#');
      }
    }
  });

  it('identifies editable targets accurately for ? shortcut suppression', () => {
    expect(isEditableShortcutTarget(null)).toBe(false);
    expect(isEditableShortcutTarget(undefined)).toBe(false);
    expect(isEditableShortcutTarget({ tagName: 'DIV' })).toBe(false);
    expect(isEditableShortcutTarget({ tagName: 'BUTTON' })).toBe(false);

    expect(isEditableShortcutTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'textarea' })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'DIV', contentEditable: 'true' })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'DIV', contentEditable: '' })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'DIV', getAttribute: (n: string) => (n === 'role' ? 'textbox' : null) })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'SPAN', closest: () => ({ tagName: 'DIV' }) })).toBe(true);
    expect(isEditableShortcutTarget({ tagName: 'SPAN', closest: () => null })).toBe(false);
  });

  it('enforces IME, repeat, editable target, and blocking overlay guards in shouldToggleShortcutsModal', () => {
    const clean = { isOpen: false, hasBlockingOverlay: false };
    const blocked = { isOpen: false, hasBlockingOverlay: true };
    const opened = { isOpen: true, hasBlockingOverlay: true };

    // IME & repeat always blocked
    expect(shouldToggleShortcutsModal({ key: '?', isComposing: true }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '?', keyCode: 229 }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: 'Process' }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '/', metaKey: true, repeat: true }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '?', repeat: true }, clean)).toBe(false);

    // Cmd/Ctrl + /
    expect(shouldToggleShortcutsModal({ key: '/', metaKey: true }, clean)).toBe(true);
    expect(shouldToggleShortcutsModal({ key: '?', code: 'Slash', ctrlKey: true }, clean)).toBe(true);
    expect(shouldToggleShortcutsModal({ key: '/', metaKey: true }, blocked)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '/', metaKey: true }, opened)).toBe(true);
    expect(shouldToggleShortcutsModal({ key: '/', metaKey: true, altKey: true }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '/', metaKey: true, shiftKey: true }, clean)).toBe(false);

    // ? key
    expect(shouldToggleShortcutsModal({ key: '?', shiftKey: true, target: { tagName: 'BODY' } }, clean)).toBe(true);
    expect(shouldToggleShortcutsModal({ key: '?', target: { tagName: 'INPUT' } }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '?', target: { tagName: 'TEXTAREA' } }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '?', target: { tagName: 'DIV', isContentEditable: true } }, clean)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '?', target: { tagName: 'BODY' } }, blocked)).toBe(false);
    expect(shouldToggleShortcutsModal({ key: '?', target: { tagName: 'BODY' } }, opened)).toBe(true);
    expect(shouldToggleShortcutsModal({ key: '?', ctrlKey: true, target: { tagName: 'BODY' } }, clean)).toBe(false);
  });

  it('renders KeyboardShortcutsContent in ZH and EN with Mac/Win keycaps and EN 0 CJK', () => {
    localeState.locale = 'zh-CN';
    const zhMac = renderToStaticMarkup(createElement(KeyboardShortcutsContent, { isApple: true, onClose: vi.fn() }));
    expect(zhMac).toContain('快捷键指南');
    expect(zhMac).toContain('仅列出当前版本已生效的键盘操作');
    expect(zhMac).toContain('全局导航');
    expect(zhMac).toContain('会话与搜索');
    expect(zhMac).toContain('输入与媒体预览');
    expect(zhMac).toContain('⌘');
    expect(zhMac).toContain('按 Esc 或 ⌘ / 关闭');
    expect(zhMac).toContain('关闭面板');

    const zhWin = renderToStaticMarkup(createElement(KeyboardShortcutsContent, { isApple: false, onClose: vi.fn() }));
    expect(zhWin).toContain('Ctrl');
    expect(zhWin).toContain('按 Esc 或 Ctrl / 关闭');

    localeState.locale = 'en';
    const enMac = renderToStaticMarkup(createElement(KeyboardShortcutsContent, { isApple: true, onClose: vi.fn() }));
    expect(enMac).toContain('Keyboard shortcuts');
    expect(enMac).toContain('Only shortcuts active in this version are listed');
    expect(enMac).toContain('Global navigation');
    expect(enMac).toContain('Chat &amp; search');
    expect(enMac).toContain('Composer &amp; media preview');
    expect(enMac).toContain('Press Esc or ⌘ / to close');
    expect(enMac).toContain('Close panel');
    expect(enMac).not.toMatch(/[\u4e00-\u9fff]/);

    const enWin = renderToStaticMarkup(createElement(KeyboardShortcutsContent, { isApple: false, onClose: vi.fn() }));
    expect(enWin).toContain('Press Esc or Ctrl / to close');
    expect(enWin).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
