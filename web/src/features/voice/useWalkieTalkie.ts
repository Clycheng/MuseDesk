import { useCallback, useEffect, useRef, useState } from 'react';
import { createAndroidNativeSpeechRecognitionCtor, triggerAndroidHaptic } from '@/lib/androidBridge';

export const WALKIE_CANCEL_DRAG_PX = 48;
export const WALKIE_STOP_FLUSH_FALLBACK_MS = 250;

export const VOICE_UNSUPPORTED_HINT =
  '当前浏览器暂不支持语音对讲（SpeechRecognition），请改用文字输入或升级 Chrome / Safari。';

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
}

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
  supported: boolean;
  recording: boolean;
  cancelling: boolean;
  interimTranscript: string;
  error: string | null;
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

function mapRecognitionError(code: string): string | null {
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

function extractTranscript(results: ArrayLike<SpeechRecognitionResultLike>): string {
  const parts: string[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const seg = results[i]?.[0]?.transcript ?? '';
    if (seg) parts.push(seg);
  }
  return parts.join('').trim();
}

/**
 * Pure half-duplex walkie-talkie state machine for Web Speech API.
 * - Immediately interrupts active TTS when talking starts.
 * - Supports hold-to-talk + drag-up cancel (>= 48px) + Escape cancel + tap-to-toggle.
 * - Guarantees at-most-once dispatch per utterance and zero dispatch on cancel.
 */
export function createWalkieTalkieController(opts: WalkieTalkieControllerOptions): WalkieTalkieController {
  const ctor = opts.recognitionCtor !== undefined ? opts.recognitionCtor : resolveSpeechRecognitionCtor();
  const lang = opts.lang ?? 'zh-CN';

  let recording = false;
  let cancelling = false;
  let interimTranscript = '';
  let error: string | null = ctor ? null : VOICE_UNSUPPORTED_HINT;
  let startY: number | null = null;
  let activeRec: SpeechRecognitionInstanceLike | null = null;
  let pendingCommit = false;
  let cancelledThisTurn = false;
  let dispatchedThisTurn = false;
  let stopFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const clearStopFlushTimer = () => {
    if (stopFlushTimer !== null) {
      clearTimeout(stopFlushTimer);
      stopFlushTimer = null;
    }
  };

  const snapshot = (): WalkieTalkieSnapshot => ({
    supported: Boolean(ctor),
    recording,
    cancelling,
    interimTranscript,
    error,
  });

  const emit = () => {
    opts.onChange?.(snapshot());
  };

  const flushCommit = () => {
    clearStopFlushTimer();
    if (cancelledThisTurn || dispatchedThisTurn) return;
    const text = interimTranscript.trim();
    dispatchedThisTurn = true;
    interimTranscript = '';
    if (text) {
      triggerAndroidHaptic('confirm');
      opts.onSendVoice(text);
    }
  };

  const resetSession = () => {
    clearStopFlushTimer();
    activeRec = null;
    recording = false;
    cancelling = false;
    startY = null;
    pendingCommit = false;
  };

  const startTalking = (pointerY?: number): boolean => {
    // Half-duplex red line: stop any active TTS immediately before listening.
    opts.onInterruptTTS?.();

    if (!ctor) {
      error = VOICE_UNSUPPORTED_HINT;
      emit();
      return false;
    }
    if (recording) return true;

    let rec: SpeechRecognitionInstanceLike;
    try {
      rec = new ctor();
    } catch {
      error = VOICE_UNSUPPORTED_HINT;
      emit();
      return false;
    }

    activeRec = rec;
    recording = true;
    cancelling = false;
    interimTranscript = '';
    error = null;
    startY = typeof pointerY === 'number' && Number.isFinite(pointerY) ? pointerY : null;
    pendingCommit = false;
    cancelledThisTurn = false;
    dispatchedThisTurn = false;

    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang;

    rec.onresult = (ev) => {
      if (rec !== activeRec || cancelledThisTurn) return;
      interimTranscript = extractTranscript(ev.results);
      emit();
    };

    rec.onerror = (ev) => {
      if (rec !== activeRec) return;
      const mapped = mapRecognitionError(ev.error);
      if (mapped) {
        error = mapped;
      }
      cancelledThisTurn = true;
      interimTranscript = '';
      resetSession();
      emit();
    };

    rec.onend = () => {
      if (rec !== activeRec) return;
      const shouldSend = pendingCommit && !cancelledThisTurn;
      resetSession();
      if (shouldSend) {
        flushCommit();
      }
      emit();
    };

    emit();
    try {
      rec.start();
      triggerAndroidHaptic('tap');
      return true;
    } catch {
      error = '无法启动麦克风语音识别，请确认浏览器权限后重试。';
      resetSession();
      emit();
      return false;
    }
  };

  const updatePointerY = (clientY: number) => {
    if (!recording || startY === null || !Number.isFinite(clientY)) return;
    const nextCancel = startY - clientY >= WALKIE_CANCEL_DRAG_PX;
    if (nextCancel !== cancelling) {
      cancelling = nextCancel;
      if (nextCancel) triggerAndroidHaptic('tick');
      emit();
    }
  };

  const cancelTalking = () => {
    cancelledThisTurn = true;
    pendingCommit = false;
    const rec = activeRec;
    interimTranscript = '';
    resetSession();
    if (rec) {
      try {
        rec.abort();
      } catch {
        // Ignore abort errors on already-stopped recognition
      }
    }
    emit();
  };

  const stopTalking = () => {
    if (!recording) return;
    if (cancelling) {
      cancelTalking();
      return;
    }
    pendingCommit = true;
    recording = false;
    cancelling = false;
    startY = null;
    const rec = activeRec;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Fallback if stop throws synchronously
      }
    }
    // Wait briefly for browser final onresult + onend so trailing words aren't clipped.
    if (!dispatchedThisTurn && pendingCommit) {
      clearStopFlushTimer();
      stopFlushTimer = setTimeout(() => {
        stopFlushTimer = null;
        if (pendingCommit && !cancelledThisTurn && !dispatchedThisTurn) {
          resetSession();
          flushCommit();
          emit();
        }
      }, WALKIE_STOP_FLUSH_FALLBACK_MS);
    }
    emit();
  };

  const toggleTalking = () => (recording ? stopTalking() : startTalking());

  const clearError = () => {
    if (error === null) return;
    error = null;
    emit();
  };

  const dispose = () => {
    clearStopFlushTimer();
    if (activeRec || recording) cancelTalking();
  };

  return { getSnapshot: snapshot, startTalking, updatePointerY, stopTalking, cancelTalking, toggleTalking, clearError, dispose };
}

export interface UseWalkieTalkieOptions {
  threadId?: string;
  lang?: string;
  onSendVoice: (transcript: string) => void;
  onInterruptTTS?: () => void;
}

export interface UseWalkieTalkieResult extends WalkieTalkieSnapshot {
  startTalking: (startY?: number) => boolean;
  updatePointerY: (clientY: number) => void;
  stopTalking: () => void;
  cancelTalking: () => void;
  toggleTalking: () => void;
  clearError: () => void;
}

export function useWalkieTalkie({ threadId, lang = 'zh-CN', onSendVoice, onInterruptTTS }: UseWalkieTalkieOptions): UseWalkieTalkieResult {
  const onSendRef = useRef(onSendVoice);
  onSendRef.current = onSendVoice;
  const onInterruptRef = useRef(onInterruptTTS);
  onInterruptRef.current = onInterruptTTS;

  const controllerRef = useRef<WalkieTalkieController | null>(null);
  const [snap, setSnap] = useState<WalkieTalkieSnapshot>(() => {
    const supported = Boolean(resolveSpeechRecognitionCtor());
    return { supported, recording: false, cancelling: false, interimTranscript: '', error: supported ? null : VOICE_UNSUPPORTED_HINT };
  });

  if (!controllerRef.current) {
    controllerRef.current = createWalkieTalkieController({
      lang,
      onSendVoice: (txt) => onSendRef.current(txt),
      onInterruptTTS: () => onInterruptRef.current?.(),
      onChange: (next) => setSnap(next),
    });
  }

  const prevThreadRef = useRef<string | undefined>(threadId);
  useEffect(() => {
    if (prevThreadRef.current !== threadId) {
      prevThreadRef.current = threadId;
      controllerRef.current?.cancelTalking();
    }
  }, [threadId]);

  useEffect(() => () => { controllerRef.current?.dispose(); }, []);

  useEffect(() => {
    if (!snap.recording || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        controllerRef.current?.cancelTalking();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snap.recording]);

  const startTalking = useCallback((y?: number) => controllerRef.current?.startTalking(y) ?? false, []);
  const updatePointerY = useCallback((y: number) => controllerRef.current?.updatePointerY(y), []);
  const stopTalking = useCallback(() => controllerRef.current?.stopTalking(), []);
  const cancelTalking = useCallback(() => controllerRef.current?.cancelTalking(), []);
  const toggleTalking = useCallback(() => controllerRef.current?.toggleTalking(), []);
  const clearError = useCallback(() => controllerRef.current?.clearError(), []);

  return { ...snap, startTalking, updatePointerY, stopTalking, cancelTalking, toggleTalking, clearError };
}
