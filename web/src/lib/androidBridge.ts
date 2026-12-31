import {
  getAndroidWindow,
  isAndroidApp,
  syncAndroidTheme,
  type AndroidBackResult,
  type AndroidBridgeLifecycleOptions,
} from '@/lib/androidBridgeCore';

export {
  getAndroidBridge,
  getAndroidBridgeToken,
  isAndroidApp,
  syncAndroidTheme,
  triggerAndroidHaptic,
  type AndroidBackResult,
  type AndroidBridgeLifecycleOptions,
  type AndroidHapticKind,
  type MuseDeskAndroidBridge,
  type MuseDeskAndroidWindow,
} from '@/lib/androidBridgeCore';
export {
  createAndroidNativeSpeechRecognitionCtor,
  createAndroidNativeSpeechSynthAdapter,
} from '@/lib/androidBridgeSpeech';

const backConsumers: Array<() => boolean> = [];

/**
 * Registers a LIFO Android hardware/gesture back consumer.
 * Return true from the consumer to indicate the back press was handled.
 */
export function registerAndroidBackConsumer(fn: () => boolean): () => void {
  backConsumers.push(fn);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const idx = backConsumers.lastIndexOf(fn);
    if (idx !== -1) backConsumers.splice(idx, 1);
  };
}

function createEscapeKeyEvent(): KeyboardEvent {
  const init = { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true };
  return typeof KeyboardEvent === 'function'
    ? new KeyboardEvent('keydown', init)
    : ({ type: 'keydown', ...init } as KeyboardEvent);
}

function detectDarkTheme(): boolean {
  if (typeof document !== 'undefined' && document.documentElement?.classList?.contains('dark')) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Installs global Android bridge lifecycle callbacks (Back, Resume, OpenThread)
 * and syncs dark/light theme changes automatically to Android system bars.
 */
export function installAndroidBridgeLifecycle(opts: AndroidBridgeLifecycleOptions = {}): () => void {
  const win = getAndroidWindow();
  if (!win) return () => {};

  const handleBack = (): AndroidBackResult => {
    const snapshot = [...backConsumers];
    for (let i = snapshot.length - 1; i >= 0; i -= 1) {
      try {
        if (snapshot[i]()) return 'handled';
      } catch {
        // Continue down the stack if a consumer throws
      }
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        const escEvent = createEscapeKeyEvent();
        if (typeof document.dispatchEvent === 'function') document.dispatchEvent(escEvent);
        else if (typeof window.dispatchEvent === 'function') window.dispatchEvent(escEvent);
        return 'handled';
      }
    }
    return 'exit';
  };

  const handleResume = (): void => {
    try {
      opts.onResume?.();
    } catch {
      // Never throw across WebView JS bridge boundary
    }
  };

  const handleOpenThread = (threadId: string): void => {
    if (typeof threadId !== 'string' || !threadId.trim()) return;
    try {
      opts.onOpenThread?.(threadId.trim());
    } catch {
      // Never throw across WebView JS bridge boundary
    }
  };

  win.__musedeskHandleAndroidBack = handleBack;
  win.__musedeskHandleAndroidResume = handleResume;
  win.__musedeskOpenThread = handleOpenThread;

  let observer: MutationObserver | null = null;
  let mediaQuery: MediaQueryList | null = null;
  const onThemeChange = () => syncAndroidTheme(detectDarkTheme());

  if (isAndroidApp()) {
    onThemeChange();
    if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
      observer = new MutationObserver(onThemeChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
    if (typeof window.matchMedia === 'function') {
      try {
        mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        mediaQuery.addEventListener?.('change', onThemeChange);
      } catch {
        mediaQuery = null;
      }
    }
  }

  return () => {
    observer?.disconnect();
    mediaQuery?.removeEventListener?.('change', onThemeChange);
    if (win.__musedeskHandleAndroidBack === handleBack) delete win.__musedeskHandleAndroidBack;
    if (win.__musedeskHandleAndroidResume === handleResume) delete win.__musedeskHandleAndroidResume;
    if (win.__musedeskOpenThread === handleOpenThread) delete win.__musedeskOpenThread;
  };
}
