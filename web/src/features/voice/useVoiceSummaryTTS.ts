import { useCallback, useEffect, useRef, useState } from 'react';
import { extractVoiceSummary } from '@/features/voice/voiceSummary';
import { createAndroidNativeSpeechSynthAdapter } from '@/lib/androidBridge';

export const VOICE_AUTO_READ_STORAGE_KEY = 'musedesk.voice.autoRead.v1';

export interface SpeechUtteranceLike {
  text: string;
  lang: string;
  rate: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynthesisLike {
  speak: (utterance: SpeechUtteranceLike) => void;
  cancel: () => void;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface VoiceSummaryTTSDeps {
  synth?: SpeechSynthesisLike | null;
  createUtterance?: (text: string) => SpeechUtteranceLike;
  storage?: StorageLike | null;
  lang?: string;
  onStateChange?: (state: { speaking: boolean; autoReadEnabled: boolean }) => void;
}

export interface VoiceSummaryTTSController {
  readonly supported: boolean;
  isSpeaking: () => boolean;
  isAutoReadEnabled: () => boolean;
  setAutoReadEnabled: (enabled: boolean) => void;
  speak: (text: string) => boolean;
  stop: () => void;
}

function getBrowserSynth(): SpeechSynthesisLike | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  return window.speechSynthesis as unknown as SpeechSynthesisLike;
}

function getBrowserStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function makeDefaultUtterance(text: string): SpeechUtteranceLike | null {
  if (typeof SpeechSynthesisUtterance === 'undefined') return null;
  return new SpeechSynthesisUtterance(text) as unknown as SpeechUtteranceLike;
}

function readStoredAutoRead(storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(VOICE_AUTO_READ_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeStoredAutoRead(storage: StorageLike | null, enabled: boolean): void {
  if (!storage) return;
  try {
    storage.setItem(VOICE_AUTO_READ_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

function makePlainUtterance(text: string): SpeechUtteranceLike {
  return {
    text,
    lang: 'zh-CN',
    rate: 1.05,
    onstart: null,
    onend: null,
    onerror: null,
  };
}

function resolveDefaultSynth(): {
  synth: SpeechSynthesisLike | null;
  createUtterance?: (text: string) => SpeechUtteranceLike;
} {
  const androidSynth = createAndroidNativeSpeechSynthAdapter();
  if (androidSynth) {
    return { synth: androidSynth, createUtterance: makePlainUtterance };
  }
  return { synth: getBrowserSynth() };
}

/**
 * Pure controller wrapping Web SpeechSynthesis for short 3-line summary TTS
 * with immediate tap-to-interrupt and persisted opt-in autoReadEnabled (default false).
 */
export function createVoiceSummaryTTSController(deps: VoiceSummaryTTSDeps = {}): VoiceSummaryTTSController {
  const defaultRuntime = deps.synth !== undefined ? null : resolveDefaultSynth();
  const synth = deps.synth !== undefined ? deps.synth : (defaultRuntime?.synth ?? null);
  const storage = deps.storage !== undefined ? deps.storage : getBrowserStorage();
  const makeUtterance = deps.createUtterance ?? defaultRuntime?.createUtterance ?? makeDefaultUtterance;
  const lang = deps.lang ?? 'zh-CN';
  const supported = Boolean(
    synth && (deps.createUtterance || defaultRuntime?.createUtterance || typeof SpeechSynthesisUtterance !== 'undefined'),
  );

  let speaking = false;
  let autoReadEnabled = readStoredAutoRead(storage);
  let activeGeneration = 0;

  const notify = () => {
    deps.onStateChange?.({ speaking, autoReadEnabled });
  };

  const stop = () => {
    activeGeneration += 1;
    if (synth) {
      try {
        synth.cancel();
      } catch {
        // Ignore cancel errors on unsupported browsers
      }
    }
    if (speaking) {
      speaking = false;
      notify();
    }
  };

  const speak = (rawText: string): boolean => {
    if (!supported || !synth) return false;
    const summary = extractVoiceSummary(rawText);
    if (!summary) return false;

    const utterance = makeUtterance(summary);
    if (!utterance) return false;

    activeGeneration += 1;
    const gen = activeGeneration;
    try {
      synth.cancel();
    } catch {
      // Ignore pre-speak cancel errors
    }

    utterance.lang = lang;
    utterance.rate = 1.05;
    utterance.onstart = () => {
      if (gen !== activeGeneration) return;
      speaking = true;
      notify();
    };
    utterance.onend = () => {
      if (gen !== activeGeneration) return;
      speaking = false;
      notify();
    };
    utterance.onerror = () => {
      if (gen !== activeGeneration) return;
      speaking = false;
      notify();
    };

    speaking = true;
    notify();
    try {
      synth.speak(utterance);
      return true;
    } catch {
      speaking = false;
      notify();
      return false;
    }
  };

  const setAutoReadEnabled = (enabled: boolean) => {
    autoReadEnabled = enabled;
    writeStoredAutoRead(storage, enabled);
    if (!enabled) {
      stop();
    }
    notify();
  };

  return {
    supported,
    isSpeaking: () => speaking,
    isAutoReadEnabled: () => autoReadEnabled,
    setAutoReadEnabled,
    speak,
    stop,
  };
}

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
