import { type ImeKeyEventLike, isImeComposingKeyEvent } from '@/lib/imeGuard';

export type ShortcutGroupId = 'navigation' | 'chat' | 'composer';

export interface ShortcutGroupMeta {
  id: ShortcutGroupId;
  zh: string;
  en: string;
}

export interface ShortcutItem {
  id: string;
  group: ShortcutGroupId;
  chords: readonly (readonly string[])[];
  sep?: '/' | '·' | 'or';
  zh: string;
  en: string;
}

export interface ShortcutKeyEventLike extends ImeKeyEventLike {
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  target?: unknown;
}

export const KEYBOARD_SHORTCUT_GROUPS: readonly ShortcutGroupMeta[] = [
  { id: 'navigation', zh: '全局导航', en: 'Global navigation' },
  { id: 'chat', zh: '会话与搜索', en: 'Chat & search' },
  { id: 'composer', zh: '输入与媒体预览', en: 'Composer & media preview' },
];

export const KEYBOARD_SHORTCUT_ITEMS: readonly ShortcutItem[] = [
  { id: 'open-palette', group: 'navigation', chords: [['Mod', 'K']], zh: '打开或关闭快速跳转与空间搜索', en: 'Toggle quick switch & search' },
  { id: 'toggle-shortcuts', group: 'navigation', chords: [['Mod', '/'], ['?']], sep: 'or', zh: '打开或关闭快捷键指南', en: 'Toggle keyboard shortcuts' },
  { id: 'palette-nav', group: 'navigation', chords: [['↑'], ['↓'], ['Enter']], sep: '·', zh: '在命令面板中切换并跳转会话', en: 'Navigate & open in palette' },
  { id: 'close-overlay', group: 'navigation', chords: [['Esc']], zh: '关闭当前弹窗、抽屉或搜索条', en: 'Close modal, drawer, or bar' },
  { id: 'thread-search', group: 'chat', chords: [['Mod', 'F']], zh: '在当前会话中搜索消息', en: 'Search messages in thread' },
  { id: 'search-step', group: 'chat', chords: [['Enter'], ['Shift', 'Enter']], sep: '/', zh: '跳到下一条或上一条搜索结果', en: 'Next / previous search match' },
  { id: 'send-message', group: 'composer', chords: [['Enter']], zh: '发送当前消息', en: 'Send message' },
  { id: 'insert-newline', group: 'composer', chords: [['Shift', 'Enter']], zh: '在输入框内换行', en: 'Insert a new line' },
  { id: 'prompt-history', group: 'composer', chords: [['↑'], ['↓']], sep: '/', zh: '空输入框回溯已发送的历史指令', en: 'Browse sent prompt history' },
  { id: 'group-mention', group: 'composer', chords: [['@'], ['↑'], ['↓'], ['Enter'], ['Tab']], sep: '·', zh: '在群聊中提及成员或全体成员', en: 'Mention a member or all' },
  { id: 'lightbox-nav', group: 'composer', chords: [['←'], ['→']], sep: '/', zh: '在图片预览中切换上一张或下一张', en: 'Previous / next image' },
  { id: 'lightbox-zoom', group: 'composer', chords: [['+'], ['-'], ['0']], sep: '/', zh: '在原图或 Mermaid 放大视图中缩放与重置', en: 'Zoom in, out, or reset view' },
];

const APPLE_PLATFORM_RE = /mac|iphone|ipad|ipod/i;
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_ANCESTOR_SELECTOR = '[contenteditable="true"],[role="textbox"]';

export function detectIsApplePlatform(platformOverride?: string): boolean {
  if (typeof platformOverride === 'string') return APPLE_PLATFORM_RE.test(platformOverride);
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
  return APPLE_PLATFORM_RE.test(raw);
}

export function formatShortcutKeyToken(token: string, isApple: boolean): string {
  if (token === 'Mod') return isApple ? '⌘' : 'Ctrl';
  if (token === 'Shift') return isApple ? '⇧' : 'Shift';
  return token;
}

export function isEditableShortcutTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    contentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };
  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) return true;
  if (el.isContentEditable === true) return true;
  if (typeof el.contentEditable === 'string') {
    const val = el.contentEditable.toLowerCase();
    if (val === '' || val === 'true' || val === 'plaintext-only') return true;
  }
  if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'textbox') return true;
  if (typeof el.closest === 'function' && Boolean(el.closest(EDITABLE_ANCESTOR_SELECTOR))) return true;
  return false;
}

export function shouldToggleShortcutsModal(
  e: ShortcutKeyEventLike,
  opts: { isOpen: boolean; hasBlockingOverlay: boolean },
): boolean {
  if (e.repeat || isImeComposingKeyEvent(e)) return false;

  const isModSlash = Boolean(
    (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === '/' || e.code === 'Slash'),
  );
  if (isModSlash) return opts.isOpen || !opts.hasBlockingOverlay;

  const isQuestion = Boolean(!e.metaKey && !e.ctrlKey && !e.altKey && e.key === '?');
  if (isQuestion) {
    if (isEditableShortcutTarget(e.target)) return false;
    return opts.isOpen || !opts.hasBlockingOverlay;
  }

  return false;
}
