import { triggerAndroidHaptic } from '@/lib/androidBridge';
import {
  extractTranscript,
  mapRecognitionError,
  resolveSpeechRecognitionCtor,
  shouldCancelByDrag,
  type SpeechRecognitionInstanceLike,
  VOICE_UNSUPPORTED_HINT,
  WALKIE_STOP_FLUSH_FALLBACK_MS,
  type WalkieTalkieController,
  type WalkieTalkieControllerOptions,
  type WalkieTalkieSnapshot,
} from './walkieTalkieHelpers';

export {
  extractTranscript,
  mapRecognitionError,
  resolveSpeechRecognitionCtor,
  shouldCancelByDrag,
  VOICE_UNSUPPORTED_HINT,
  WALKIE_CANCEL_DRAG_PX,
  WALKIE_STOP_FLUSH_FALLBACK_MS,
} from './walkieTalkieHelpers';
export type {
  SpeechRecognitionCtorLike,
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionInstanceLike,
  SpeechRecognitionResultLike,
  WalkieTalkieController,
  WalkieTalkieControllerOptions,
  WalkieTalkieSnapshot,
} from './walkieTalkieHelpers';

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
    if (stopFlushTimer !== null) { clearTimeout(stopFlushTimer); stopFlushTimer = null; }
  };
  const snapshot = (): WalkieTalkieSnapshot => ({
    supported: Boolean(ctor), recording, cancelling, interimTranscript, error,
  });
  const emit = () => { opts.onChange?.(snapshot()); };

  const flushCommit = () => {
    clearStopFlushTimer();
    if (cancelledThisTurn || dispatchedThisTurn) return;
    const text = interimTranscript.trim();
    dispatchedThisTurn = true;
    interimTranscript = '';
    if (text) { triggerAndroidHaptic('confirm'); opts.onSendVoice(text); }
  };

  const resetSession = () => {
    clearStopFlushTimer();
    activeRec = null; recording = false; cancelling = false; startY = null; pendingCommit = false;
  };

  const startTalking = (pointerY?: number): boolean => {
    opts.onInterruptTTS?.();
    if (!ctor) { error = VOICE_UNSUPPORTED_HINT; emit(); return false; }
    if (recording) return true;
    let rec: SpeechRecognitionInstanceLike;
    try { rec = new ctor(); } catch { error = VOICE_UNSUPPORTED_HINT; emit(); return false; }

    activeRec = rec; recording = true; cancelling = false; interimTranscript = ''; error = null;
    startY = typeof pointerY === 'number' && Number.isFinite(pointerY) ? pointerY : null;
    pendingCommit = false; cancelledThisTurn = false; dispatchedThisTurn = false;
    rec.continuous = true; rec.interimResults = true; rec.lang = lang;

    rec.onresult = (ev) => {
      if (rec !== activeRec || cancelledThisTurn) return;
      interimTranscript = extractTranscript(ev.results);
      emit();
    };
    rec.onerror = (ev) => {
      if (rec !== activeRec) return;
      const mapped = mapRecognitionError(ev.error);
      if (mapped) error = mapped;
      cancelledThisTurn = true; interimTranscript = ''; resetSession(); emit();
    };
    rec.onend = () => {
      if (rec !== activeRec) return;
      const shouldSend = pendingCommit && !cancelledThisTurn;
      resetSession();
      if (shouldSend) flushCommit();
      emit();
    };

    emit();
    try {
      rec.start(); triggerAndroidHaptic('tap'); return true;
    } catch {
      error = '无法启动麦克风语音识别，请确认浏览器权限后重试。';
      resetSession(); emit(); return false;
    }
  };

  const updatePointerY = (clientY: number) => {
    if (!recording || startY === null || !Number.isFinite(clientY)) return;
    const nextCancel = shouldCancelByDrag(startY, clientY);
    if (nextCancel !== cancelling) {
      cancelling = nextCancel;
      if (nextCancel) triggerAndroidHaptic('tick');
      emit();
    }
  };

  const cancelTalking = () => {
    cancelledThisTurn = true; pendingCommit = false;
    const rec = activeRec; interimTranscript = ''; resetSession();
    if (rec) { try { rec.abort(); } catch { /* ignore already-stopped */ } }
    emit();
  };

  const stopTalking = () => {
    if (!recording) return;
    if (cancelling) { cancelTalking(); return; }
    pendingCommit = true; recording = false; cancelling = false; startY = null;
    const rec = activeRec;
    if (rec) { try { rec.stop(); } catch { /* fallback to timer */ } }
    if (!dispatchedThisTurn && pendingCommit) {
      clearStopFlushTimer();
      stopFlushTimer = setTimeout(() => {
        stopFlushTimer = null;
        if (pendingCommit && !cancelledThisTurn && !dispatchedThisTurn) { resetSession(); flushCommit(); emit(); }
      }, WALKIE_STOP_FLUSH_FALLBACK_MS);
    }
    emit();
  };

  const toggleTalking = () => (recording ? stopTalking() : startTalking());
  const clearError = () => { if (error === null) return; error = null; emit(); };
  const dispose = () => { clearStopFlushTimer(); if (activeRec || recording) cancelTalking(); };

  return { getSnapshot: snapshot, startTalking, updatePointerY, stopTalking, cancelTalking, toggleTalking, clearError, dispose };
}
