import { useEffect, useRef } from 'react';
import { registerAndroidBackConsumer, triggerAndroidHaptic } from '@/lib/androidBridge';
import { MOBILE_VIEWPORT_BREAKPOINT } from '@/lib/useMobileViewport';

export const EDGE_SWIPE_ZONE_PX = 28;
export const EDGE_SWIPE_THRESHOLD_PX = 56;
export const EDGE_SWIPE_DOMINANCE_RATIO = 1.5;

export interface EdgeSwipeGestureInput {
  sbOpen: boolean;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  viewportWidth: number;
}

export type EdgeSwipeAction = 'open' | 'close' | 'none';

/**
 * Pure gesture recognizer for mobile sidebar edge-swipe open/close.
 * - Ignored on desktop viewports (>= 768px) or vertical scrolling gestures.
 * - Opens sidebar only from the left screen edge (<= 28px) with horizontal drag >= 56px.
 * - Closes open sidebar on left horizontal drag <= -56px.
 */
export function evaluateEdgeSwipeGesture(input: EdgeSwipeGestureInput): EdgeSwipeAction {
  const { sbOpen, startX, startY, endX, endY, viewportWidth } = input;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0 || viewportWidth >= MOBILE_VIEWPORT_BREAKPOINT) {
    return 'none';
  }
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(startY) ||
    !Number.isFinite(endX) ||
    !Number.isFinite(endY)
  ) {
    return 'none';
  }

  const dx = endX - startX;
  const dy = endY - startY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  if (absDx <= absDy * EDGE_SWIPE_DOMINANCE_RATIO) {
    return 'none';
  }

  if (!sbOpen) {
    return startX <= EDGE_SWIPE_ZONE_PX && dx >= EDGE_SWIPE_THRESHOLD_PX ? 'open' : 'none';
  }

  return dx <= -EDGE_SWIPE_THRESHOLD_PX ? 'close' : 'none';
}

let registeredSidebarOpener: (() => void) | null = null;

/**
 * Registers the mobile sidebar opener callback from ChatHeaderBar so edge-swipe
 * can open the drawer smoothly without modifying WorkspacePage.tsx.
 */
export function useRegisterMobileSidebarOpener(onOpenSidebar: () => void): void {
  const openerRef = useRef(onOpenSidebar);
  openerRef.current = onOpenSidebar;

  useEffect(() => {
    const opener = () => openerRef.current();
    registeredSidebarOpener = opener;
    return () => {
      if (registeredSidebarOpener === opener) {
        registeredSidebarOpener = null;
      }
    };
  }, []);
}

function invokeMobileSidebarOpen(explicitOpener?: () => void): boolean {
  if (explicitOpener) {
    explicitOpener();
    return true;
  }
  if (registeredSidebarOpener) {
    registeredSidebarOpener();
    return true;
  }
  if (typeof document !== 'undefined') {
    const btn = document.querySelector<HTMLButtonElement>('[data-testid="mobile-sidebar-menu-btn"]');
    if (btn) {
      btn.click();
      return true;
    }
  }
  return false;
}

export interface UseMobileEdgeSwipeOptions {
  sbOpen: boolean;
  onCloseSidebar: () => void;
  onOpenSidebar?: () => void;
}

/**
 * Wires native-feeling mobile sidebar edge-swipe gestures and Android hardware Back
 * drawer dismissal (< 768px) with passive listeners so chat scrolling is never blocked.
 */
export function useMobileEdgeSwipe({ sbOpen, onCloseSidebar, onOpenSidebar }: UseMobileEdgeSwipeOptions): void {
  const sbOpenRef = useRef(sbOpen);
  sbOpenRef.current = sbOpen;
  const onCloseRef = useRef(onCloseSidebar);
  onCloseRef.current = onCloseSidebar;
  const onOpenRef = useRef(onOpenSidebar);
  onOpenRef.current = onOpenSidebar;

  useEffect(() => {
    if (!sbOpen || typeof window === 'undefined') return;
    return registerAndroidBackConsumer(() => {
      if (window.innerWidth >= MOBILE_VIEWPORT_BREAKPOINT) return false;
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        return false;
      }
      onCloseRef.current();
      return true;
    });
  }, [sbOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let activeTouch: { startX: number; startY: number; openAtStart: boolean } | null = null;

    const onTouchStart = (ev: TouchEvent) => {
      if (window.innerWidth >= MOBILE_VIEWPORT_BREAKPOINT) {
        activeTouch = null;
        return;
      }
      if (ev.touches.length !== 1) {
        activeTouch = null;
        return;
      }
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        activeTouch = null;
        return;
      }
      const touch = ev.touches[0];
      const openAtStart = sbOpenRef.current;
      if (!openAtStart && touch.clientX > EDGE_SWIPE_ZONE_PX) {
        activeTouch = null;
        return;
      }
      activeTouch = {
        startX: touch.clientX,
        startY: touch.clientY,
        openAtStart,
      };
    };

    const onTouchEnd = (ev: TouchEvent) => {
      if (!activeTouch) return;
      const start = activeTouch;
      activeTouch = null;
      const touch = ev.changedTouches[0];
      if (!touch) return;

      const action = evaluateEdgeSwipeGesture({
        sbOpen: start.openAtStart,
        startX: start.startX,
        startY: start.startY,
        endX: touch.clientX,
        endY: touch.clientY,
        viewportWidth: window.innerWidth,
      });

      if (action === 'open') {
        if (invokeMobileSidebarOpen(onOpenRef.current)) {
          triggerAndroidHaptic('tick');
        }
      } else if (action === 'close') {
        onCloseRef.current();
        triggerAndroidHaptic('tick');
      }
    };

    const onTouchCancel = () => {
      activeTouch = null;
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, []);
}
