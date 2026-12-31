import { useRef } from 'react';

export const IME_POST_COMPOSITION_GUARD_MS = 120;

export interface ImeKeyEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  nativeEvent?: {
    keyCode?: number;
    isComposing?: boolean;
  };
}

export interface ImeConfirmKeyCheck {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  composingRef: boolean;
  lastCompositionEndAt: number;
  now: number;
}

export function isImeComposingKeyEvent(e: ImeKeyEventLike): boolean {
  const isComposing = e.nativeEvent?.isComposing ?? e.isComposing;
  const keyCode = e.nativeEvent?.keyCode ?? e.keyCode;
  return isComposing === true || keyCode === 229 || e.key === 'Process';
}

export function shouldSuppressImeConfirmKey(check: ImeConfirmKeyCheck): boolean {
  if (check.composingRef) return true;
  if (isImeComposingKeyEvent(check)) return true;
  if (
    (check.key === 'Enter' || check.key === 'Tab') &&
    check.lastCompositionEndAt > 0 &&
    check.now - check.lastCompositionEndAt >= 0 &&
    check.now - check.lastCompositionEndAt < IME_POST_COMPOSITION_GUARD_MS
  ) {
    return true;
  }
  return false;
}

export interface ImeGuardHandle {
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  shouldSuppressConfirmKey: (e: ImeKeyEventLike) => boolean;
}

/**
 * Shared 4-layer macOS IME Enter/Tab confirmation guard hook.
 * Uses ONLY `useRef` (zero useCallback/useState/useEffect) to stay 100%
 * compatible with shallow pure-Node Vitest hook harnesses and SSR.
 */
export function useImeGuard(): ImeGuardHandle {
  const stateRef = useRef({ composing: false, lastCompositionEndAt: 0 });
  return {
    onCompositionStart: () => {
      stateRef.current.composing = true;
      stateRef.current.lastCompositionEndAt = 0;
    },
    onCompositionEnd: () => {
      stateRef.current.composing = false;
      stateRef.current.lastCompositionEndAt = Date.now();
    },
    shouldSuppressConfirmKey: (e: ImeKeyEventLike) =>
      shouldSuppressImeConfirmKey({
        key: e.key,
        keyCode: e.nativeEvent?.keyCode ?? e.keyCode,
        isComposing: e.nativeEvent?.isComposing ?? e.isComposing,
        composingRef: stateRef.current.composing,
        lastCompositionEndAt: stateRef.current.lastCompositionEndAt,
        now: Date.now(),
      }),
  };
}
