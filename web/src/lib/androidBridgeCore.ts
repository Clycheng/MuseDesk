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

export function getAndroidWindow(): MuseDeskAndroidWindow | null {
  return typeof window === 'undefined' ? null : (window as unknown as MuseDeskAndroidWindow);
}

export function parseBridgeJson<T extends object>(raw: string): T | null {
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
