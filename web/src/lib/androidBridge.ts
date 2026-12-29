import type { SpeechSynthesisLike, SpeechUtteranceLike } from '@/features/voice/useVoiceSummaryTTS';
import type {
  SpeechRecognitionCtorLike,
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionInstanceLike,
} from '@/features/voice/useWalkieTalkie';

export type AndroidHapticKind = 'tap' | 'confirm' | 'tick' | 'heavy';
export type AndroidBackResult = 'handled' | 'exit';

export interface MuseDeskAndroidBridge {
  getAppVersion?: (token: string) => string;
  isSpeechSupported?: (token: string) => boolean;
  startSpeech?: (token: string, lang: string) => boolean;
  stopSpeech?: (token: string) => void;
  cancelSpeech?: (token: string) => void;
  isTtsSupported?: (token: string) => boolean;
  speakText?: (token: string, text: string, lang: string) => boolean;
  stopSpeak?: (token: string) => void;
  haptic?: (token: string, kind: AndroidHapticKind) => void;
  setTheme?: (token: string, isDark: boolean) => void;
  notify?: (token: string, title: string, body: string, threadId: string) => void;
  saveBase64File?: (token: string, filename: string, mimeType: string, base64Data: string) => boolean;
  openServerSettings?: (token: string) => void;
}

export interface MuseDeskAndroidWindow {
  MuseDeskAndroid?: MuseDeskAndroidBridge;
  __musedeskBridgeToken?: string;
  __musedeskNativeSpeechEvent?: (jsonString: string) => void;
  __musedeskNativeTtsEvent?: (jsonString: string) => void;
  __musedeskHandleAndroidBack?: () => AndroidBackResult;
  __musedeskHandleAndroidResume?: () => void;
  __musedeskOpenThread?: (threadId: string) => void;
}

export interface AndroidBridgeLifecycleOptions {
  onResume?: () => void;
  onOpenThread?: (threadId: string) => void;
}

interface NativeSpeechEventPayload {
  type?: 'partial' | 'final' | 'end' | 'error';
  text?: string;
  code?: string;
}

interface NativeTtsEventPayload {
  type?: 'start' | 'end' | 'error';
}

function getAndroidWindow(): MuseDeskAndroidWindow | null {
  return typeof window === 'undefined' ? null : (window as unknown as MuseDeskAndroidWindow);
}

function parseBridgeJson<T extends object>(raw: string): T | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function getAndroidBridgeToken(): string {
  const raw = getAndroidWindow()?.__musedeskBridgeToken;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function getAndroidBridge(): MuseDeskAndroidBridge | null {
  const win = getAndroidWindow();
  const bridge = win?.MuseDeskAndroid;
  if (!bridge || typeof bridge !== 'object') return null;
  // Defense-in-depth (P0-1): sandboxed srcDoc iframes never receive the origin-scoped document-start token.
  if (!getAndroidBridgeToken()) return null;
  return bridge;
}

export function isAndroidApp(): boolean {
  return getAndroidBridge() !== null;
}

export function triggerAndroidHaptic(kind: AndroidHapticKind): void {
  const bridge = getAndroidBridge();
  const token = getAndroidBridgeToken();
  if (!bridge || !token || typeof bridge.haptic !== 'function') return;
  try {
    bridge.haptic(token, kind);
  } catch {
    // Ignore native bridge haptic errors
  }
}

export function syncAndroidTheme(isDark: boolean): void {
  const bridge = getAndroidBridge();
  const token = getAndroidBridgeToken();
  if (!bridge || !token || typeof bridge.setTheme !== 'function') return;
  try {
    bridge.setTheme(token, Boolean(isDark));
  } catch {
    // Ignore native bridge theme sync errors
  }
}

interface ActiveNativeSpeechSession {
  handleEvent: (payload: NativeSpeechEventPayload) => void;
}

let activeSpeechSession: ActiveNativeSpeechSession | null = null;

function dispatchNativeSpeechEvent(jsonString: string): void {
  const session = activeSpeechSession;
  if (!session) return;
  const payload = parseBridgeJson<NativeSpeechEventPayload>(jsonString);
  if (payload) session.handleEvent(payload);
}

/**
 * Adapts window.MuseDeskAndroid native SpeechRecognizer bridge into the exact
 * SpeechRecognitionCtorLike interface consumed by useWalkieTalkie.ts.
 * Preserves the full walkie-talkie state machine and voiceOrigin: true security red line.
 */
export function createAndroidNativeSpeechRecognitionCtor(): SpeechRecognitionCtorLike | null {
  const bridge = getAndroidBridge();
  const token = getAndroidBridgeToken();
  if (!bridge || !token || typeof bridge.startSpeech !== 'function') return null;
  if (typeof bridge.isSpeechSupported === 'function') {
    try {
      if (!bridge.isSpeechSupported(token)) return null;
    } catch {
      return null;
    }
  }

  return class AndroidNativeSpeechRecognition implements SpeechRecognitionInstanceLike {
    continuous = false;
    interimResults = false;
    lang = 'zh-CN';
    onresult: ((ev: SpeechRecognitionEventLike) => void) | null = null;
    onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null = null;
    onend: (() => void) | null = null;

    private ended = false;
    private readonly session: ActiveNativeSpeechSession = {
      handleEvent: (payload) => this.handleNativeEvent(payload),
    };

    private finish(): void {
      this.ended = true;
      if (activeSpeechSession === this.session) activeSpeechSession = null;
    }

    private handleNativeEvent(payload: NativeSpeechEventPayload): void {
      if (this.ended || activeSpeechSession !== this.session) return;
      if (payload.type === 'partial' || payload.type === 'final') {
        const transcript = typeof payload.text === 'string' ? payload.text : '';
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: payload.type === 'final', 0: { transcript } }] });
      } else if (payload.type === 'end') {
        this.finish();
        this.onend?.();
      } else if (payload.type === 'error') {
        this.finish();
        this.onerror?.({ error: typeof payload.code === 'string' && payload.code ? payload.code : 'unknown' });
      }
    }

    start(): void {
      const currentBridge = getAndroidBridge();
      const token = getAndroidBridgeToken();
      const win = getAndroidWindow();
      if (!currentBridge || !token || typeof currentBridge.startSpeech !== 'function' || !win) {
        throw new Error('Android speech bridge unavailable');
      }
      this.ended = false;
      activeSpeechSession = this.session;
      win.__musedeskNativeSpeechEvent = dispatchNativeSpeechEvent;
      if (currentBridge.startSpeech(token, this.lang || 'zh-CN') === false) {
        this.finish();
        throw new Error('Android native speech start rejected');
      }
    }

    stop(): void {
      if (this.ended) return;
      const token = getAndroidBridgeToken();
      if (!token) return;
      try {
        getAndroidBridge()?.stopSpeech?.(token);
      } catch {
        // Fallback flush timer in useWalkieTalkie handles completion
      }
    }

    abort(): void {
      if (this.ended) return;
      this.finish();
      const currentBridge = getAndroidBridge();
      const token = getAndroidBridgeToken();
      if (token) {
        try {
          if (typeof currentBridge?.cancelSpeech === 'function') currentBridge.cancelSpeech(token);
          else currentBridge?.stopSpeech?.(token);
        } catch {
          // Ignore native cancel errors
        }
      }
      this.onend?.();
    }
  };
}

let activeTtsUtterance: SpeechUtteranceLike | null = null;

function dispatchNativeTtsEvent(jsonString: string): void {
  const utterance = activeTtsUtterance;
  if (!utterance) return;
  const payload = parseBridgeJson<NativeTtsEventPayload>(jsonString);
  if (!payload) return;
  if (payload.type === 'start') {
    utterance.onstart?.();
  } else if (payload.type === 'end') {
    if (activeTtsUtterance === utterance) activeTtsUtterance = null;
    utterance.onend?.();
  } else if (payload.type === 'error') {
    if (activeTtsUtterance === utterance) activeTtsUtterance = null;
    utterance.onerror?.();
  }
}

/**
 * Adapts window.MuseDeskAndroid native TextToSpeech bridge into SpeechSynthesisLike
 * expected by useVoiceSummaryTTS.ts.
 */
export function createAndroidNativeSpeechSynthAdapter(): SpeechSynthesisLike | null {
  const bridge = getAndroidBridge();
  const initToken = getAndroidBridgeToken();
  if (!bridge || !initToken || typeof bridge.speakText !== 'function') return null;
  if (typeof bridge.isTtsSupported === 'function') {
    try {
      if (!bridge.isTtsSupported(initToken)) return null;
    } catch {
      return null;
    }
  }

  return {
    speak: (utterance: SpeechUtteranceLike) => {
      const currentBridge = getAndroidBridge();
      const token = getAndroidBridgeToken();
      const win = getAndroidWindow();
      if (!currentBridge || !token || typeof currentBridge.speakText !== 'function' || !win) {
        utterance.onerror?.();
        return;
      }
      activeTtsUtterance = utterance;
      win.__musedeskNativeTtsEvent = dispatchNativeTtsEvent;
      let started = false;
      try {
        started = currentBridge.speakText(token, utterance.text, utterance.lang || 'zh-CN');
      } catch {
        started = false;
      }
      if (started === false) {
        if (activeTtsUtterance === utterance) activeTtsUtterance = null;
        utterance.onerror?.();
      }
    },
    cancel: () => {
      activeTtsUtterance = null;
      const token = getAndroidBridgeToken();
      if (!token) return;
      try {
        getAndroidBridge()?.stopSpeak?.(token);
      } catch {
        // Ignore native TTS stop errors
      }
    },
  };
}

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
        // Dispatch on document when available so bubbling reaches both document and window listeners.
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
