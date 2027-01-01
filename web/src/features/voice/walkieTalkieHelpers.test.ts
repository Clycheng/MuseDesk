import { describe, expect, it } from 'vitest';
import {
  extractTranscript,
  mapRecognitionError,
  resolveSpeechRecognitionCtor,
  shouldCancelByDrag,
  WALKIE_CANCEL_DRAG_PX,
} from './walkieTalkieHelpers';

describe('walkieTalkieHelpers (pure Node)', () => {
  it('maps all SpeechRecognition error codes including aborted -> null', () => {
    expect(mapRecognitionError('not-allowed')).toContain('麦克风权限');
    expect(mapRecognitionError('service-not-allowed')).toContain('麦克风权限');
    expect(mapRecognitionError('audio-capture')).toContain('麦克风设备');
    expect(mapRecognitionError('network')).toContain('网络不可用');
    expect(mapRecognitionError('no-speech')).toContain('未识别到清晰语音');
    expect(mapRecognitionError('aborted')).toBeNull();
    expect(mapRecognitionError('unknown-code')).toContain('暂时不可用');
  });

  it('extracts and trims concatenated transcript segments', () => {
    const results = [
      { isFinal: true, 0: { transcript: '  你好，' } },
      { isFinal: false, 0: { transcript: '' } },
      { isFinal: true, 0: { transcript: '开始巡检  ' } },
    ];
    expect(extractTranscript(results)).toBe('你好，开始巡检');
    expect(extractTranscript([])).toBe('');
  });

  it('evaluates drag-up cancellation threshold safely against null and non-finite inputs', () => {
    expect(shouldCancelByDrag(200, 200 - WALKIE_CANCEL_DRAG_PX)).toBe(true);
    expect(shouldCancelByDrag(200, 200 - WALKIE_CANCEL_DRAG_PX + 1)).toBe(false);
    expect(shouldCancelByDrag(null, 100)).toBe(false);
    expect(shouldCancelByDrag(Number.NaN, 100)).toBe(false);
    expect(shouldCancelByDrag(200, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('returns null speech recognition constructor in pure Node when window is absent', () => {
    expect(resolveSpeechRecognitionCtor()).toBeNull();
  });
});
