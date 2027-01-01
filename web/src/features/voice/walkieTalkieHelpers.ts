import { createAndroidNativeSpeechRecognitionCtor } from '@/lib/androidBridge';

export const WALKIE_CANCEL_DRAG_PX = 48;
export const WALKIE_STOP_FLUSH_FALLBACK_MS = 250;

export const VOICE_UNSUPPORTED_HINT =
  '当前浏览器暂不支持语音对讲（SpeechRecognition），请改用文字输入或升级 Chrome / Safari。';

export interface SpeechRecognitionResultLike { isFinal: boolean; 0: { transcript: string }; }
export interface SpeechRecognitionEventLike { resultIndex?: number; results: ArrayLike<SpeechRecognitionResultLike>; }
export interface SpeechRecognitionErrorEventLike { error: string; }

export interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionCtorLike = new () => SpeechRecognitionInstanceLike;

export interface WalkieTalkieSnapshot {
  supported: boolean; recording: boolean; cancelling: boolean; interimTranscript: string; error: string | null;
}

export interface WalkieTalkieControllerOptions {
  recognitionCtor?: SpeechRecognitionCtorLike | null;
  lang?: string;
  onSendVoice: (transcript: string) => void;
  onInterruptTTS?: () => void;
  onChange?: (snapshot: WalkieTalkieSnapshot) => void;
}

export interface WalkieTalkieController {
  getSnapshot: () => WalkieTalkieSnapshot;
  startTalking: (startY?: number) => boolean;
  updatePointerY: (clientY: number) => void;
  stopTalking: () => void;
  cancelTalking: () => void;
  toggleTalking: () => void;
  clearError: () => void;
  dispose: () => void;
}

export function resolveSpeechRecognitionCtor(): SpeechRecognitionCtorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtorLike;
    webkitSpeechRecognition?: SpeechRecognitionCtorLike;
  };
  return createAndroidNativeSpeechRecognitionCtor() ?? win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function mapRecognitionError(code: string): string | null {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '麦克风权限被拒绝，请在浏览器设置中允许麦克风访问，或直接文字输入。';
    case 'audio-capture':
      return '未检测到可用麦克风设备，请检查输入设备后重试。';
    case 'network':
      return '语音识别网络不可用，请检查网络或改用文字输入。';
    case 'no-speech':
      return '未识别到清晰语音，请靠近麦克风按住重试。';
    case 'aborted':
      return null;
    default:
      return '语音识别暂时不可用，请重试或改用文字输入。';
  }
}

export function extractTranscript(results: ArrayLike<SpeechRecognitionResultLike>): string {
  const parts: string[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const seg = results[i]?.[0]?.transcript ?? '';
    if (seg) parts.push(seg);
  }
  return parts.join('').trim();
}

export function shouldCancelByDrag(startY: number | null, clientY: number): boolean {
  if (startY === null || !Number.isFinite(startY) || !Number.isFinite(clientY)) return false;
  return startY - clientY >= WALKIE_CANCEL_DRAG_PX;
}
