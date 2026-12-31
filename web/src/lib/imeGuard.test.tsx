import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookState = {
  cells: [] as Array<{ value: unknown }>,
  cursor: 0,
};

// Intentionally mock ONLY useState/useMemo/useRef/useEffect (NO useCallback) to match
// quickWorkspaceCreate.test.tsx shallow harness and enforce Pitfall #1 permanently.
vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: typeof initial === 'function' ? (initial as () => unknown)() : initial };
      }
      const setState = (next: unknown) => {
        hookState.cells[idx].value =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookState.cells[idx].value) : next;
      };
      return [hookState.cells[idx].value, setState];
    },
    useMemo: <T,>(fn: () => T) => fn(),
    useRef: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: { current: initial } };
      return hookState.cells[idx].value;
    },
    useEffect: () => {},
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

import { AccountAddInlineForm } from '@/components/AccountAddInlineForm';
import { AgentProfilePromptsSection } from '@/components/AgentProfilePromptsSection';
import { shouldIgnorePaletteKeyEvent } from '@/features/sidebar/commandPaletteLogic';
import { InlineQuickWorkspaceCreator } from '@/features/team/InlineQuickWorkspaceCreator';
import {
  IME_POST_COMPOSITION_GUARD_MS,
  isImeComposingKeyEvent,
  shouldSuppressImeConfirmKey,
} from '@/lib/imeGuard';

type AnyEl = ReactElement<Record<string, unknown>>;

function findElements(node: ReactNode, pred: (el: AnyEl) => boolean, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  const el = node as AnyEl;
  if (pred(el)) out.push(el);
  if (el.props?.children) findElements(el.props.children as ReactNode, pred, out);
  return out;
}

function makeKeyEvent(opts: { key: string; keyCode?: number; isComposing?: boolean }) {
  let defaultPrevented = false;
  return {
    key: opts.key,
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault: () => {
      defaultPrevented = true;
    },
    nativeEvent: {
      keyCode: opts.keyCode ?? 0,
      isComposing: Boolean(opts.isComposing),
    },
  };
}

describe('imeGuard shared 4-layer macOS IME guard (pure Node)', () => {
  it('detects native & SyntheticEvent IME states and enforces exact 0..119ms vs >=120ms boundary', () => {
    expect(isImeComposingKeyEvent({ key: 'Enter', isComposing: true })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', nativeEvent: { isComposing: true, keyCode: 13 } })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 } })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Process', nativeEvent: { isComposing: false, keyCode: 0 } })).toBe(true);
    expect(isImeComposingKeyEvent({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);

    // CommandPalette logic delegates to shared helper including SyntheticEvent + Process
    expect(shouldIgnorePaletteKeyEvent({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(true);
    expect(shouldIgnorePaletteKeyEvent({ key: 'Enter', nativeEvent: { keyCode: 229 } })).toBe(true);
    expect(shouldIgnorePaletteKeyEvent({ key: 'Process' })).toBe(true);
    expect(shouldIgnorePaletteKeyEvent({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);

    expect(
      shouldSuppressImeConfirmKey({ key: 'Enter', keyCode: 13, isComposing: false, composingRef: true, lastCompositionEndAt: 0, now: 1000 }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1000,
      }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_POST_COMPOSITION_GUARD_MS - 1,
      }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Tab',
        keyCode: 9,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_POST_COMPOSITION_GUARD_MS - 1,
      }),
    ).toBe(true);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_POST_COMPOSITION_GUARD_MS,
      }),
    ).toBe(false);
    expect(
      shouldSuppressImeConfirmKey({
        key: 'Escape',
        keyCode: 27,
        isComposing: false,
        composingRef: false,
        lastCompositionEndAt: 1000,
        now: 1020,
      }),
    ).toBe(false);
  });

  describe('shallow hook harness secondary input regressions (zero useCallback)', () => {
    beforeEach(() => {
      hookState.cells = [];
      hookState.cursor = 0;
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-31T02:00:00.000Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('guards InlineQuickWorkspaceCreator Enter under IME while keeping Escape and normal Enter intact', async () => {
      const onCreateWorkspace = vi.fn().mockResolvedValue({
        ok: true,
        workspace: { id: 'ws_1', name: '财务部', path: '/tmp/fin' },
      });
      const onCreated = vi.fn();

      const render = () => {
        hookState.cursor = 0;
        return InlineQuickWorkspaceCreator({ onCreateWorkspace, onCreated });
      };

      // Open form
      const openBtn = findElements(render(), (el) => el.props['data-testid'] === 'inline-quick-ws-open-btn')[0];
      expect(openBtn).toBeDefined();
      (openBtn.props.onClick as () => void)();

      // Type workspace name
      let input = findElements(render(), (el) => el.props['data-testid'] === 'inline-quick-ws-input')[0];
      expect(input).toBeDefined();
      (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '财务部' } });

      input = findElements(render(), (el) => el.props['data-testid'] === 'inline-quick-ws-input')[0];
      const onCompStart = input.props.onCompositionStart as () => void;
      const onCompEnd = input.props.onCompositionEnd as () => void;
      const onKeyDown = input.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void;

      // Active composition + <120ms post-compositionend + keyCode=229 + Process all blocked
      onCompStart();
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      onCompEnd();
      vi.advanceTimersByTime(40);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      vi.advanceTimersByTime(120);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 229 }));
      onKeyDown(makeKeyEvent({ key: 'Process', keyCode: 0 }));
      expect(onCreateWorkspace).not.toHaveBeenCalled();

      // Normal Enter >=120ms submits cleanly
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      await Promise.resolve();
      expect(onCreateWorkspace).toHaveBeenCalledTimes(1);
      expect(onCreateWorkspace).toHaveBeenCalledWith({ name: '财务部', switchActive: false });
    });

    it('guards AccountAddInlineForm Enter during IME and post-compositionend window', () => {
      const onCreate = vi.fn();
      hookState.cursor = 0;
      const tree = AccountAddInlineForm({
        engineFullName: 'Claude Code',
        adding: true,
        newName: '备用号',
        onStartAdd: vi.fn(),
        onChangeName: vi.fn(),
        onCancel: vi.fn(),
        onCreate,
      });
      const input = findElements(tree, (el) => el.type === 'input')[0];
      expect(input).toBeDefined();

      const onCompStart = input.props.onCompositionStart as () => void;
      const onCompEnd = input.props.onCompositionEnd as () => void;
      const onKeyDown = input.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void;

      onCompStart();
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      onCompEnd();
      vi.advanceTimersByTime(80);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      expect(onCreate).not.toHaveBeenCalled();

      vi.advanceTimersByTime(50);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it('guards AgentProfilePromptsSection strength tag Enter during IME and commits at >=120ms', () => {
      const onChangeStrengths = vi.fn();
      const render = () => {
        hookState.cursor = 0;
        return AgentProfilePromptsSection({
          strengths: [],
          examplePrompts: [],
          inputBg: '',
          chipBg: '',
          onChangeStrengths,
          onChangeExamplePrompts: vi.fn(),
        });
      };

      let input = findElements(render(), (el) => el.props['data-testid'] === 'profile-strength-input')[0];
      expect(input).toBeDefined();
      (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '竞品对比' } });

      input = findElements(render(), (el) => el.props['data-testid'] === 'profile-strength-input')[0];
      const onCompStart = input.props.onCompositionStart as () => void;
      const onCompEnd = input.props.onCompositionEnd as () => void;
      const onKeyDown = input.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void;

      onCompStart();
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      onCompEnd();
      vi.advanceTimersByTime(100);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      expect(onChangeStrengths).not.toHaveBeenCalled();

      vi.advanceTimersByTime(25);
      onKeyDown(makeKeyEvent({ key: 'Enter', keyCode: 13 }));
      expect(onChangeStrengths).toHaveBeenCalledWith(['竞品对比']);
    });
  });
});
