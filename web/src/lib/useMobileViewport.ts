import { useEffect, useState } from 'react';

export const MOBILE_VIEWPORT_BREAKPOINT = 768;
export const KEYBOARD_OPEN_THRESHOLD_PX = 120;

export interface MobileViewportMetrics {
  heightPx: number;
  keyboardOpen: boolean;
  offsetTopPx: number;
}

/**
 * Pure computation for mobile visualViewport height and soft-keyboard state.
 * Falls back cleanly when visualViewport is unavailable or dimensions are invalid.
 */
export function computeMobileViewportMetrics(
  innerHeight: number,
  vvHeight?: number | null,
  vvOffsetTop = 0,
): MobileViewportMetrics {
  const safeInner = Number.isFinite(innerHeight) && innerHeight > 0 ? Math.round(innerHeight) : 0;
  const hasVisualViewport = typeof vvHeight === 'number' && Number.isFinite(vvHeight) && vvHeight > 0;
  if (!hasVisualViewport) {
    return { heightPx: safeInner, keyboardOpen: false, offsetTopPx: 0 };
  }
  const heightPx = Math.max(0, Math.round(vvHeight));
  const offsetTopPx = Number.isFinite(vvOffsetTop) && vvOffsetTop > 0 ? Math.round(vvOffsetTop) : 0;
  const shrink = safeInner > 0 ? safeInner - heightPx : 0;
  return {
    heightPx,
    keyboardOpen: shrink >= KEYBOARD_OPEN_THRESHOLD_PX,
    offsetTopPx,
  };
}

/**
 * Tracks mobile soft-keyboard viewport contraction (< 768px) and writes `--app-vh`
 * on `:root`. Always clears `--app-vh` on desktop resize (>= 768px) and unmount.
 */
export function useMobileViewport(): { keyboardOpen: boolean } {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const root = document.documentElement;
    const vv = window.visualViewport;

    const clearAppVh = () => {
      root.style.removeProperty('--app-vh');
    };

    const sync = () => {
      if (window.innerWidth >= MOBILE_VIEWPORT_BREAKPOINT) {
        clearAppVh();
        setKeyboardOpen(false);
        return;
      }
      if (!vv) {
        clearAppVh();
        setKeyboardOpen(false);
        return;
      }
      const metrics = computeMobileViewportMetrics(window.innerHeight, vv.height, vv.offsetTop);
      if (metrics.heightPx > 0) {
        root.style.setProperty('--app-vh', `${metrics.heightPx}px`);
      } else {
        clearAppVh();
      }
      setKeyboardOpen(metrics.keyboardOpen);
    };

    sync();
    window.addEventListener('resize', sync);
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);

    return () => {
      window.removeEventListener('resize', sync);
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      clearAppVh();
    };
  }, []);

  return { keyboardOpen };
}
