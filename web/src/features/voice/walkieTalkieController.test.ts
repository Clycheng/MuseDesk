import { describe, expect, it, vi } from 'vitest';
import * as controllerMod from './walkieTalkieController';
import * as hookMod from './useWalkieTalkie';
import type {
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionInstanceLike,
} from './walkieTalkieController';

class FakeRecognition implements SpeechRecognitionInstanceLike {
  static last: FakeRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  aborted = 0;

  constructor() {
    FakeRecognition.last = this;
  }

  start() {}
  stop() {
    this.onend?.();
  }
  abort() {
    this.aborted += 1;
  }
}

describe('Wave 8F: walkieTalkieController decomposition & pure-Node regression', () => {
  it('preserves exact re-export parity from useWalkieTalkie.ts', () => {
    expect(hookMod.WALKIE_CANCEL_DRAG_PX).toBe(controllerMod.WALKIE_CANCEL_DRAG_PX);
    expect(hookMod.WALKIE_STOP_FLUSH_FALLBACK_MS).toBe(controllerMod.WALKIE_STOP_FLUSH_FALLBACK_MS);
    expect(hookMod.VOICE_UNSUPPORTED_HINT).toBe(controllerMod.VOICE_UNSUPPORTED_HINT);
    expect(hookMod.resolveSpeechRecognitionCtor).toBe(controllerMod.resolveSpeechRecognitionCtor);
    expect(hookMod.mapRecognitionError).toBe(controllerMod.mapRecognitionError);
    expect(hookMod.extractTranscript).toBe(controllerMod.extractTranscript);
    expect(hookMod.createWalkieTalkieController).toBe(controllerMod.createWalkieTalkieController);
  });

  it('maps all Web Speech error codes deterministically', () => {
    expect(controllerMod.mapRecognitionError('not-allowed')).toContain('麦克风权限被拒绝');
    expect(controllerMod.mapRecognitionError('service-not-allowed')).toContain('麦克风权限被拒绝');
    expect(controllerMod.mapRecognitionError('audio-capture')).toContain('未检测到可用麦克风');
    expect(controllerMod.mapRecognitionError('network')).toContain('网络不可用');
    expect(controllerMod.mapRecognitionError('no-speech')).toContain('未识别到清晰语音');
    expect(controllerMod.mapRecognitionError('aborted')).toBeNull();
    expect(controllerMod.mapRecognitionError('unknown-code')).toContain('暂时不可用');
  });

  it('extracts and trims multi-segment transcripts while ignoring empty chunks', () => {
    const out = controllerMod.extractTranscript([
      { isFinal: true, 0: { transcript: '  你好 ' } },
      { isFinal: false, 0: { transcript: '' } },
      { isFinal: true, 0: { transcript: '世界  ' } },
    ]);
    expect(out).toBe('你好 世界');
  });

  it('keeps clearError and dispose idempotent and never dispatches empty transcripts', () => {
    const onSendVoice = vi.fn();
    const onChange = vi.fn();
    const ctrl = controllerMod.createWalkieTalkieController({
      recognitionCtor: FakeRecognition,
      onSendVoice,
      onChange,
    });

    ctrl.clearError();
    expect(onChange).not.toHaveBeenCalled();

    expect(ctrl.startTalking(200)).toBe(true);
    FakeRecognition.last?.onresult?.({ results: [{ isFinal: true, 0: { transcript: '   ' } }] });
    ctrl.stopTalking();
    expect(onSendVoice).not.toHaveBeenCalled();

    expect(ctrl.startTalking(200)).toBe(true);
    FakeRecognition.last?.onerror?.({ error: 'network' });
    expect(ctrl.getSnapshot().error).toContain('网络不可用');
    ctrl.clearError();
    expect(ctrl.getSnapshot().error).toBeNull();

    const changesBefore = onChange.mock.calls.length;
    ctrl.clearError();
    ctrl.dispose();
    ctrl.dispose();
    expect(onChange.mock.calls.length).toBe(changesBefore);
  });
});
