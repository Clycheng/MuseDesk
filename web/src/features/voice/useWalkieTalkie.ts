import { useCallback, useEffect, useRef, useState } from 'react';
import {
  VOICE_UNSUPPORTED_HINT,
  createWalkieTalkieController,
  resolveSpeechRecognitionCtor,
  type WalkieTalkieController,
  type WalkieTalkieSnapshot,
} from './walkieTalkieController';

export {
  VOICE_UNSUPPORTED_HINT,
  WALKIE_CANCEL_DRAG_PX,
  WALKIE_STOP_FLUSH_FALLBACK_MS,
  createWalkieTalkieController,
  extractTranscript,
  mapRecognitionError,
  resolveSpeechRecognitionCtor,
} from './walkieTalkieController';

export type {
  SpeechRecognitionCtorLike,
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionInstanceLike,
  SpeechRecognitionResultLike,
  WalkieTalkieController,
  WalkieTalkieControllerOptions,
  WalkieTalkieSnapshot,
} from './walkieTalkieController';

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

export function useWalkieTalkie({
  threadId,
  lang = 'zh-CN',
  onSendVoice,
  onInterruptTTS,
}: UseWalkieTalkieOptions): UseWalkieTalkieResult {
  const onSendRef = useRef(onSendVoice);
  onSendRef.current = onSendVoice;
  const onInterruptRef = useRef(onInterruptTTS);
  onInterruptRef.current = onInterruptTTS;

  const controllerRef = useRef<WalkieTalkieController | null>(null);
  const [snap, setSnap] = useState<WalkieTalkieSnapshot>(() => {
    const supported = Boolean(resolveSpeechRecognitionCtor());
    return {
      supported,
      recording: false,
      cancelling: false,
      interimTranscript: '',
      error: supported ? null : VOICE_UNSUPPORTED_HINT,
    };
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
