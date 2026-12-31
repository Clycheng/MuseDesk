import type { SpeechSynthesisLike, SpeechUtteranceLike } from '@/features/voice/useVoiceSummaryTTS';
import type {
  SpeechRecognitionCtorLike,
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionInstanceLike,
} from '@/features/voice/useWalkieTalkie';
import { getAndroidBridge, getAndroidBridgeToken, getAndroidWindow, parseBridgeJson } from '@/lib/androidBridgeCore';

interface NativeSpeechEventPayload { type?: 'partial' | 'final' | 'end' | 'error'; text?: string; code?: string; }
interface NativeTtsEventPayload { type?: 'start' | 'end' | 'error'; }
interface ActiveNativeSpeechSession { handleEvent: (payload: NativeSpeechEventPayload) => void; }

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
