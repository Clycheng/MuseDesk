import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createVoiceSummaryTTSController,
  getBrowserStorage,
  readStoredAutoRead,
  type VoiceSummaryTTSController,
} from './voiceSummaryTTSController';

export {
  createVoiceSummaryTTSController,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
  type StorageLike,
  VOICE_AUTO_READ_STORAGE_KEY,
  type VoiceSummaryTTSController,
  type VoiceSummaryTTSDeps,
} from './voiceSummaryTTSController';

export interface UseVoiceSummaryTTSResult {
  supported: boolean;
  speaking: boolean;
  autoReadEnabled: boolean;
  setAutoReadEnabled: (enabled: boolean) => void;
  speak: (text: string) => boolean;
  stop: () => void;
}

export function useVoiceSummaryTTS(threadId?: string, lang = 'zh-CN'): UseVoiceSummaryTTSResult {
  const [state, setState] = useState<{ speaking: boolean; autoReadEnabled: boolean }>(() => ({
    speaking: false,
    autoReadEnabled: readStoredAutoRead(getBrowserStorage()),
  }));

  const controllerRef = useRef<VoiceSummaryTTSController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createVoiceSummaryTTSController({
      lang,
      onStateChange: (next) => setState(next),
    });
  }

  const prevThreadIdRef = useRef<string | undefined>(threadId);
  useEffect(() => {
    if (prevThreadIdRef.current !== threadId) {
      prevThreadIdRef.current = threadId;
      controllerRef.current?.stop();
    }
  }, [threadId]);

  useEffect(() => {
    return () => {
      controllerRef.current?.stop();
    };
  }, []);

  const speak = useCallback((text: string) => controllerRef.current?.speak(text) ?? false, []);
  const stop = useCallback(() => controllerRef.current?.stop(), []);
  const setAutoReadEnabled = useCallback((enabled: boolean) => {
    controllerRef.current?.setAutoReadEnabled(enabled);
  }, []);

  return {
    supported: controllerRef.current.supported,
    speaking: state.speaking,
    autoReadEnabled: state.autoReadEnabled,
    setAutoReadEnabled,
    speak,
    stop,
  };
}
