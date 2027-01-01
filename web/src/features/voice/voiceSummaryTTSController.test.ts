import { describe, expect, it } from 'vitest';
import {
  createVoiceSummaryTTSController,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
  type StorageLike,
  VOICE_AUTO_READ_STORAGE_KEY,
} from './voiceSummaryTTSController';

function makeUtteranceFactory() {
  const created: SpeechUtteranceLike[] = [];
  const createUtterance = (text: string): SpeechUtteranceLike => {
    const u: SpeechUtteranceLike = { text, lang: '', rate: 1, onstart: null, onend: null, onerror: null };
    created.push(u);
    return u;
  };
  return { created, createUtterance };
}

function makeMemoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
  };
}

describe('voiceSummaryTTSController', () => {
  it('degrades safely when speech synthesis is unavailable and rejects blank summaries', () => {
    const unsupported = createVoiceSummaryTTSController({ synth: null, storage: null });
    expect(unsupported.supported).toBe(false);
    expect(unsupported.speak('结论已生成')).toBe(false);
    expect(() => unsupported.stop()).not.toThrow();

    const { createUtterance } = makeUtteranceFactory();
    const synth: SpeechSynthesisLike = { speak: () => {}, cancel: () => {} };
    const ctrl = createVoiceSummaryTTSController({ synth, createUtterance, storage: null });
    expect(ctrl.supported).toBe(true);
    expect(ctrl.speak('   \n\t  ')).toBe(false);
  });

  it('guards against stale callbacks across stop() and consecutive speak() calls', () => {
    const { created, createUtterance } = makeUtteranceFactory();
    const events: Array<{ speaking: boolean; autoReadEnabled: boolean }> = [];
    let cancels = 0;
    const synth: SpeechSynthesisLike = { speak: () => {}, cancel: () => { cancels += 1; } };
    const ctrl = createVoiceSummaryTTSController({ synth, createUtterance, storage: null, onStateChange: (s) => events.push(s) });

    expect(ctrl.speak('第一条播报摘要')).toBe(true);
    expect(ctrl.isSpeaking()).toBe(true);
    const first = created[0];

    expect(ctrl.speak('第二条播报摘要')).toBe(true);
    const second = created[1];
    first.onend?.();
    expect(ctrl.isSpeaking()).toBe(true);

    ctrl.stop();
    expect(ctrl.isSpeaking()).toBe(false);
    expect(cancels).toBeGreaterThanOrEqual(3);
    second.onstart?.();
    expect(ctrl.isSpeaking()).toBe(false);
    expect(events.at(-1)?.speaking).toBe(false);
  });

  it('resets speaking state when synth.speak throws and interrupts on setAutoReadEnabled(false)', () => {
    const { createUtterance } = makeUtteranceFactory();
    const throwingSynth: SpeechSynthesisLike = {
      cancel: () => {},
      speak: () => { throw new Error('tts failed'); },
    };
    const throwingCtrl = createVoiceSummaryTTSController({ synth: throwingSynth, createUtterance, storage: null });
    expect(throwingCtrl.speak('异常回退测试')).toBe(false);
    expect(throwingCtrl.isSpeaking()).toBe(false);

    const storage = makeMemoryStorage({ [VOICE_AUTO_READ_STORAGE_KEY]: 'true' });
    let canceled = 0;
    const synth: SpeechSynthesisLike = { speak: () => {}, cancel: () => { canceled += 1; } };
    const ctrl = createVoiceSummaryTTSController({ synth, createUtterance, storage });
    expect(ctrl.isAutoReadEnabled()).toBe(true);
    expect(ctrl.speak('自动朗读播报')).toBe(true);
    ctrl.setAutoReadEnabled(false);
    expect(ctrl.isAutoReadEnabled()).toBe(false);
    expect(ctrl.isSpeaking()).toBe(false);
    expect(storage.data[VOICE_AUTO_READ_STORAGE_KEY]).toBe('false');
    expect(canceled).toBeGreaterThanOrEqual(2);
  });

  it('tolerates throwing storage adapters without crashing', () => {
    const brokenStorage: StorageLike = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
    };
    const ctrl = createVoiceSummaryTTSController({ synth: null, storage: brokenStorage });
    expect(ctrl.isAutoReadEnabled()).toBe(false);
    expect(() => ctrl.setAutoReadEnabled(true)).not.toThrow();
    expect(ctrl.isAutoReadEnabled()).toBe(true);
  });
});
