import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useI18nStore: { getState: () => ({ locale: 'zh-CN' }) },
  useT: () => ({
    locale: 'zh-CN',
    t: (k: string) => k,
    pick: (zh: string) => zh,
  }),
}));

import { createMessagesSlice } from '@/stores/slices/messages';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { hostWS } from '@/lib/ws';
import {
  createVoiceSummaryTTSController,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
  type StorageLike,
  VOICE_AUTO_READ_STORAGE_KEY,
} from '@/features/voice/useVoiceSummaryTTS';
import {
  createWalkieTalkieController,
  type SpeechRecognitionInstanceLike,
  VOICE_UNSUPPORTED_HINT,
  WALKIE_CANCEL_DRAG_PX,
  WALKIE_STOP_FLUSH_FALLBACK_MS,
} from '@/features/voice/useWalkieTalkie';
import {
  detectNewlyCompletedAgentMessage,
  extractVoiceSummary,
} from '@/features/voice/voiceSummary';
import {
  WalkieTalkieButton,
  WalkieTalkieToolbarButton,
} from '@/features/voice/WalkieTalkieButton';
import type { ChatMessage, Thread } from '@/types/musedesk';

class MockSpeechRecognition implements SpeechRecognitionInstanceLike {
  static instances: MockSpeechRecognition[] = [];
  continuous = false;
  interimResults = false;
  lang = '';
  started = false;
  stopped = false;
  aborted = false;
  onresult: SpeechRecognitionInstanceLike['onresult'] = null;
  onerror: SpeechRecognitionInstanceLike['onerror'] = null;
  onend: SpeechRecognitionInstanceLike['onend'] = null;

  constructor() {
    MockSpeechRecognition.instances.push(this);
  }

  start() {
    this.started = true;
  }

  stop() {
    this.stopped = true;
    this.onend?.();
  }

  abort() {
    this.aborted = true;
    this.onend?.();
  }

  emitTranscript(text: string, isFinal = false) {
    this.onresult?.({
      results: [{ isFinal, 0: { transcript: text } }],
    });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }
}

function createMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

function createMockSynth() {
  const spoken: SpeechUtteranceLike[] = [];
  let cancelCount = 0;
  const synth: SpeechSynthesisLike = {
    speak: (u) => {
      spoken.push(u);
      u.onstart?.();
    },
    cancel: () => {
      cancelCount += 1;
    },
  };
  const createUtterance = (text: string): SpeechUtteranceLike => ({
    text,
    lang: '',
    rate: 1,
    onstart: null,
    onend: null,
    onerror: null,
  });
  return {
    synth,
    createUtterance,
    spoken,
    getCancelCount: () => cancelCount,
  };
}

describe('US-03W2 voiceSummary & newly completed agent message detection', () => {
  it('strips fenced code blocks, <!--MUSEDESK_DETAILS-->, markdown syntax, tables, and URLs, capping <=3 lines and <=160 chars', () => {
    const raw = [
      '## 今日结论',
      '- 已完成 **登录态修复** 并通过 `go test -race` 验收，详情见 [PR #42](https://example.com/pr/42)',
      '```ts',
      'const secret = "should never be read aloud";',
      '<!--MUSEDESK_DETAILS-->',
      '```',
      '| 指标 | 数值 |',
      '| --- | --- |',
      '| 通过率 | 100% |',
      '> 下一步：等待你点击确认后执行发布。',
      '第四行不应该被读出来。',
      '<!--MUSEDESK_DETAILS-->',
      '这里是折叠详情里的长篇日志与 diff，绝不能进入语音播报。',
    ].join('\n');

    const summary = extractVoiceSummary(raw);
    const lines = summary.split('\n');
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(Array.from(summary).length).toBeLessThanOrEqual(160);
    expect(summary).toContain('今日结论');
    expect(summary).toContain('已完成 登录态修复 并通过 go test -race 验收');
    expect(summary).toContain('下一步：等待你点击确认后执行发布。');
    expect(summary).not.toContain('should never be read aloud');
    expect(summary).not.toContain('https://example.com');
    expect(summary).not.toContain('通过率');
    expect(summary).not.toContain('第四行');
    expect(summary).not.toContain('折叠详情');
    expect(summary).not.toContain('MUSEDESK_DETAILS');
  });

  it('truncates overly long single-line replies to <=160 chars with ellipsis', () => {
    const longLine = `结论：${'进度一切正常并已完成核心验证，'.repeat(20)}`;
    const summary = extractVoiceSummary(longLine, 3, 160);
    expect(Array.from(summary).length).toBeLessThanOrEqual(160);
    expect(summary.endsWith('…')).toBe(true);
  });

  it('detects only newly completed agent messages and ignores historical replay or duplicates', () => {
    const histMsg: ChatMessage = { id: 'm1', from: 'ag1', text: '历史消息', ts: 1 };
    // Switching threads -> must NOT trigger auto-read (historical replay)
    const afterSwitch = detectNewlyCompletedAgentMessage(
      { threadId: 't_old', tailId: null, tailStreaming: false, count: 0 },
      't_new',
      [histMsg],
      null,
    );
    expect(afterSwitch.message).toBeNull();

    // Streaming message arrives -> must NOT trigger yet
    const streamingMsg: ChatMessage = { id: 'm2', from: 'ag1', text: '正在生成…', streaming: true, ts: 2 };
    const whileStreaming = detectNewlyCompletedAgentMessage(
      afterSwitch.nextSnapshot,
      't_new',
      [histMsg, streamingMsg],
      null,
    );
    expect(whileStreaming.message).toBeNull();

    // Streaming completes -> triggers once
    const doneMsg: ChatMessage = { ...streamingMsg, text: '任务已完成。', streaming: false };
    const onComplete = detectNewlyCompletedAgentMessage(
      whileStreaming.nextSnapshot,
      't_new',
      [histMsg, doneMsg],
      null,
    );
    expect(onComplete.message?.id).toBe('m2');

    // Re-running with same spoken ID -> must NOT re-trigger
    const dup = detectNewlyCompletedAgentMessage(
      onComplete.nextSnapshot,
      't_new',
      [histMsg, doneMsg],
      'm2',
    );
    expect(dup.message).toBeNull();

    // paged_history_v1 initial page hydration (0 -> N old messages after thread switch) -> must NOT auto-speak
    const switchEmpty = detectNewlyCompletedAgentMessage(
      { threadId: 't_old', tailId: 'm0', tailStreaming: false, count: 1, enteredAtMs: 10_000 },
      't_paged',
      [],
      null,
      20_000,
    );
    expect(switchEmpty.message).toBeNull();
    const initialMultiPage = detectNewlyCompletedAgentMessage(
      switchEmpty.nextSnapshot,
      't_paged',
      [
        { id: 'h1', from: 'user', text: '旧问题', ts: 5_000 },
        { id: 'h2', from: 'ag1', text: '旧历史答复', ts: 5_100 },
      ],
      null,
      20_050,
    );
    expect(initialMultiPage.message).toBeNull();

    // Single historical message loaded from paged_history_v1 with old timestamp -> must NOT auto-speak
    const initialSingleOld = detectNewlyCompletedAgentMessage(
      switchEmpty.nextSnapshot,
      't_paged',
      [{ id: 'h_single', from: 'ag1', text: '单条旧历史答复', ts: 15_000 }],
      null,
      20_050,
    );
    expect(initialSingleOld.message).toBeNull();

    // Brand new live reply arriving in previously empty thread (ts >= enteredAtMs) -> DOES trigger
    const liveReplyInEmpty = detectNewlyCompletedAgentMessage(
      switchEmpty.nextSnapshot,
      't_paged',
      [{ id: 'm_live', from: 'ag1', text: '刚刚生成的新回复', ts: 20_500 }],
      null,
      20_500,
    );
    expect(liveReplyInEmpty.message?.id).toBe('m_live');
  });
});

describe('US-03W2 half-duplex walkie-talkie controller, voiceOrigin dispatch, cancel, and TTS interrupt', () => {
  it('hold-to-talk interrupts active TTS on start and dispatches voiceOrigin: true over thread.send', () => {
    MockSpeechRecognition.instances = [];
    const mockSynth = createMockSynth();
    const storage = createMemoryStorage();
    const tts = createVoiceSummaryTTSController({
      synth: mockSynth.synth,
      createUtterance: mockSynth.createUtterance,
      storage,
    });

    // Start TTS playback first
    expect(tts.isAutoReadEnabled()).toBe(false);
    expect(tts.speak('第一行摘要\n第二行摘要')).toBe(true);
    expect(tts.isSpeaking()).toBe(true);

    // Wire real messages slice with a spied hostWS.send
    const thread: Thread = {
      id: 'h1:dm-a1',
      rawId: 'dm-a1',
      hostId: 'h1',
      type: 'dm',
      name: '秘书',
      agentId: 'h1:a1',
      members: [],
      lead: '',
      workspace: '/tmp/ws',
      changes: 0,
      writer: null,
      typing: [],
      messages: [],
    };
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    let state = {
      activeThreadId: thread.id,
      threads: [thread],
      queuedMessages: {},
      markThreadRead: vi.fn(),
    } as unknown as WorkspaceStore;
    const set: StoreSet = (partial) => {
      const next = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...next };
    };
    const get: StoreGet = () => state;
    const messagesSlice = createMessagesSlice(set, get);

    const walkie = createWalkieTalkieController({
      recognitionCtor: MockSpeechRecognition,
      onInterruptTTS: () => tts.stop(),
      onSendVoice: (transcript) => messagesSlice.sendMessage(transcript, { voiceOrigin: true }),
    });

    // Starting hold-to-talk MUST interrupt TTS immediately (half-duplex)
    expect(walkie.startTalking(300)).toBe(true);
    expect(tts.isSpeaking()).toBe(false);
    expect(mockSynth.getCancelCount()).toBeGreaterThanOrEqual(2);

    const rec = MockSpeechRecognition.instances[0];
    rec.emitTranscript('帮我看一下今天三个空间的进度', true);
    expect(walkie.getSnapshot().interimTranscript).toBe('帮我看一下今天三个空间的进度');

    // Release -> dispatches with voiceOrigin: true
    walkie.stopTalking();
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [type, tid, _aid, body] = sendSpy.mock.calls[0];
    expect(type).toBe('thread.send');
    expect(tid).toBe('dm-a1');
    expect(body).toMatchObject({
      threadId: 'dm-a1',
      text: '帮我看一下今天三个空间的进度',
      voiceOrigin: true,
    });

    sendSpy.mockRestore();
  });

  it('drag-up cancel gesture discards transcript without sending', () => {
    MockSpeechRecognition.instances = [];
    const onSendVoice = vi.fn();
    const walkie = createWalkieTalkieController({
      recognitionCtor: MockSpeechRecognition,
      onSendVoice,
    });

    walkie.startTalking(400);
    const rec = MockSpeechRecognition.instances[0];
    rec.emitTranscript('删掉所有分支', false);
    walkie.updatePointerY(400 - WALKIE_CANCEL_DRAG_PX - 10);
    expect(walkie.getSnapshot().cancelling).toBe(true);

    // Release while cancelling -> aborts and never dispatches
    walkie.stopTalking();
    expect(rec.aborted).toBe(true);
    expect(onSendVoice).not.toHaveBeenCalled();
    expect(walkie.getSnapshot().recording).toBe(false);
    expect(walkie.getSnapshot().interimTranscript).toBe('');
  });

  it('shows clean non-blocking hint when SpeechRecognition is unsupported or mic permission denied', () => {
    const onSendVoice = vi.fn();
    const unsupported = createWalkieTalkieController({
      recognitionCtor: null,
      onSendVoice,
    });
    expect(unsupported.getSnapshot().supported).toBe(false);
    expect(unsupported.getSnapshot().error).toBe(VOICE_UNSUPPORTED_HINT);
    expect(unsupported.startTalking()).toBe(false);
    expect(onSendVoice).not.toHaveBeenCalled();

    const html = renderToStaticMarkup(
      <WalkieTalkieButton
        modeActive
        supported={false}
        recording={false}
        cancelling={false}
        interimTranscript=""
        error={VOICE_UNSUPPORTED_HINT}
        ttsSupported={false}
        ttsSpeaking={false}
        autoReadEnabled={false}
        onToggleAutoRead={() => {}}
        onStopTTS={() => {}}
        onStartTalking={() => {}}
        onUpdatePointerY={() => {}}
        onStopTalking={() => {}}
        onCancelTalking={() => {}}
        onToggleTalking={() => {}}
        onCloseMode={() => {}}
      />,
    );
    expect(html).toContain('data-testid="walkie-error-hint"');
    expect(html).toContain(VOICE_UNSUPPORTED_HINT);
    expect(html).toContain('data-testid="voice-security-badge"');

    // Permission denied error maps cleanly
    MockSpeechRecognition.instances = [];
    const denied = createWalkieTalkieController({
      recognitionCtor: MockSpeechRecognition,
      onSendVoice,
    });
    denied.startTalking();
    MockSpeechRecognition.instances[0].emitError('not-allowed');
    expect(denied.getSnapshot().recording).toBe(false);
    expect(denied.getSnapshot().error).toContain('麦克风权限被拒绝');
  });

  it('tap-to-interrupt stops TTS cleanly and autoReadEnabled persists in localStorage (default false)', () => {
    const mockSynth = createMockSynth();
    const storage = createMemoryStorage();
    const tts = createVoiceSummaryTTSController({
      synth: mockSynth.synth,
      createUtterance: mockSynth.createUtterance,
      storage,
    });

    expect(tts.isAutoReadEnabled()).toBe(false);
    tts.setAutoReadEnabled(true);
    expect(storage.data.get(VOICE_AUTO_READ_STORAGE_KEY)).toBe('true');

    // Speak long markdown -> only clean 3-line summary passed to speechSynthesis
    expect(tts.speak('# 总结\n已修复构建失败。\n<!--MUSEDESK_DETAILS-->\n超长细节')).toBe(true);
    expect(tts.isSpeaking()).toBe(true);
    expect(mockSynth.spoken[0].text).toBe('总结\n已修复构建失败。');

    // Render active speaking UI with prominent 1-tap interrupt pill (zh-CN)
    const speakingHtml = renderToStaticMarkup(
      <WalkieTalkieButton
        modeActive
        supported
        recording={false}
        cancelling={false}
        interimTranscript="正在听取"
        error={null}
        ttsSupported
        ttsSpeaking={tts.isSpeaking()}
        autoReadEnabled={tts.isAutoReadEnabled()}
        onToggleAutoRead={() => {}}
        onStopTTS={() => tts.stop()}
        onStartTalking={() => {}}
        onUpdatePointerY={() => {}}
        onStopTalking={() => {}}
        onCancelTalking={() => {}}
        onToggleTalking={() => {}}
        onCloseMode={() => {}}
      />,
    );
    expect(speakingHtml).toContain('data-testid="tts-interrupt-pill"');
    expect(speakingHtml).toContain('点此打断播报');
    expect(speakingHtml).toContain('语音安全保护中（高危操作需点击确认）');
    expect(speakingHtml).toContain('按住说话 / 松开发送（上滑取消）');
    expect(speakingHtml).toContain('data-testid="walkie-interim-pill"');

    // Tap-to-interrupt stops playback immediately
    tts.stop();
    expect(tts.isSpeaking()).toBe(false);
    expect(mockSynth.getCancelCount()).toBeGreaterThanOrEqual(2);

    // Toolbar toggle renders cleanly with 40px mobile tap target
    const toolbarBtnHtml = renderToStaticMarkup(
      <WalkieTalkieToolbarButton active recording={false} speaking={false} onToggle={() => {}} />,
    );
    expect(toolbarBtnHtml).toContain('data-testid="walkie-mode-toggle"');
    expect(toolbarBtnHtml).toContain('min-h-[40px]');
  });

  it('preserves trailing words emitted between stop() and async onend, and falls back after timeout', () => {
    vi.useFakeTimers();
    try {
      class AsyncStopRecognition extends MockSpeechRecognition {
        override stop() {
          this.stopped = true;
          // Do NOT call onend synchronously (matches real Chrome/Safari behavior).
        }
      }

      MockSpeechRecognition.instances = [];
      const onSendVoice = vi.fn();
      const walkie = createWalkieTalkieController({
        recognitionCtor: AsyncStopRecognition,
        onSendVoice,
      });

      walkie.startTalking(300);
      const rec1 = MockSpeechRecognition.instances[0];
      rec1.emitTranscript('帮我看下', false);
      walkie.stopTalking();

      // Not dispatched prematurely while waiting for trailing final onresult + onend
      expect(onSendVoice).not.toHaveBeenCalled();

      // Browser delivers trailing words 80ms later, then fires onend
      rec1.emitTranscript('帮我看下今天进度', true);
      rec1.onend?.();
      expect(onSendVoice).toHaveBeenCalledTimes(1);
      expect(onSendVoice).toHaveBeenCalledWith('帮我看下今天进度');

      // Fallback timer commits if browser never fires onend
      walkie.startTalking(300);
      const rec2 = MockSpeechRecognition.instances[1];
      rec2.emitTranscript('兜底提交测试', false);
      walkie.stopTalking();
      expect(onSendVoice).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(WALKIE_STOP_FLUSH_FALLBACK_MS + 10);
      expect(onSendVoice).toHaveBeenCalledTimes(2);
      expect(onSendVoice).toHaveBeenLastCalledWith('兜底提交测试');
    } finally {
      vi.useRealTimers();
    }
  });
});
