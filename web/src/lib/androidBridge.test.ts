import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVoiceSummaryTTSController } from '@/features/voice/useVoiceSummaryTTS';
import {
  createWalkieTalkieController,
  resolveSpeechRecognitionCtor,
  WALKIE_CANCEL_DRAG_PX,
} from '@/features/voice/useWalkieTalkie';
import {
  createAndroidNativeSpeechRecognitionCtor,
  createAndroidNativeSpeechSynthAdapter,
  getAndroidBridge,
  installAndroidBridgeLifecycle,
  isAndroidApp,
  type MuseDeskAndroidBridge,
  type MuseDeskAndroidWindow,
  registerAndroidBackConsumer,
  syncAndroidTheme,
  triggerAndroidHaptic,
} from '@/lib/androidBridge';
import {
  EDGE_SWIPE_THRESHOLD_PX,
  EDGE_SWIPE_ZONE_PX,
  evaluateEdgeSwipeGesture,
} from '@/lib/useMobileEdgeSwipe';
import { hostWS } from '@/lib/ws';
import { createMessagesSlice } from '@/stores/slices/messages';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Thread } from '@/types/musedesk';

const TEST_BRIDGE_TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

interface MockWindow extends MuseDeskAndroidWindow {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
  dispatchEvent?: ReturnType<typeof vi.fn>;
  matchMedia?: (query: string) => {
    matches: boolean;
    addEventListener?: ReturnType<typeof vi.fn>;
    removeEventListener?: ReturnType<typeof vi.fn>;
  };
}

interface MockDocument {
  documentElement?: {
    classList: {
      contains: (cls: string) => boolean;
    };
  };
  querySelector?: ReturnType<typeof vi.fn>;
  dispatchEvent?: ReturnType<typeof vi.fn>;
}

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalMutationObserver = globalThis.MutationObserver;

function setGlobals(win?: MockWindow, doc?: MockDocument): void {
  Object.defineProperty(globalThis, 'window', {
    value: win,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: doc,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  Object.defineProperty(globalThis, 'window', {
    value: originalWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: originalDocument,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'MutationObserver', {
    value: originalMutationObserver,
    configurable: true,
    writable: true,
  });
  vi.restoreAllMocks();
});

describe('US-03A1 androidBridge & mobile edge-swipe', () => {
  it('is a safe zero-cost no-op outside Android WebView and rejects sandboxed frames missing bridge token (P0-1)', () => {
    setGlobals({}, undefined);

    expect(getAndroidBridge()).toBeNull();
    expect(isAndroidApp()).toBe(false);
    expect(createAndroidNativeSpeechRecognitionCtor()).toBeNull();
    expect(createAndroidNativeSpeechSynthAdapter()).toBeNull();
    expect(() => triggerAndroidHaptic('tap')).not.toThrow();
    expect(() => syncAndroidTheme(true)).not.toThrow();

    // Sandboxed srcDoc iframe has window.MuseDeskAndroid injected by WebView, but NO origin-scoped token
    const haptic = vi.fn();
    const startSpeech = vi.fn(() => true);
    setGlobals({ MuseDeskAndroid: { haptic, startSpeech, isSpeechSupported: () => true } }, undefined);
    expect(getAndroidBridge()).toBeNull();
    expect(isAndroidApp()).toBe(false);
    expect(createAndroidNativeSpeechRecognitionCtor()).toBeNull();
    triggerAndroidHaptic('tap');
    expect(haptic).not.toHaveBeenCalled();
    expect(startSpeech).not.toHaveBeenCalled();
  });

  it('prefers native Android SpeechRecognizer over broken WebView webkitSpeechRecognition (P1-1)', () => {
    const startSpeech = vi.fn(() => true);
    const fakeWebkitCtor = vi.fn();
    const mockWin: MockWindow = {
      MuseDeskAndroid: { isSpeechSupported: (t) => t === TEST_BRIDGE_TOKEN, startSpeech },
      __musedeskBridgeToken: TEST_BRIDGE_TOKEN,
      webkitSpeechRecognition: fakeWebkitCtor,
    };
    setGlobals(mockWin, undefined);

    const Ctor = resolveSpeechRecognitionCtor();
    expect(Ctor).not.toBeNull();
    expect(Ctor).not.toBe(fakeWebkitCtor);
    const inst = new (Ctor as NonNullable<typeof Ctor>)();
    inst.start();
    expect(startSpeech).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN, 'zh-CN');
    expect(fakeWebkitCtor).not.toHaveBeenCalled();
  });

  it('adapts native Android SpeechRecognizer into Walkie-Talkie while preserving voiceOrigin: true and haptics', () => {
    const startSpeech = vi.fn(() => true);
    const stopSpeech = vi.fn();
    const cancelSpeech = vi.fn();
    const haptic = vi.fn();
    const bridge: MuseDeskAndroidBridge = {
      isSpeechSupported: (t) => t === TEST_BRIDGE_TOKEN,
      startSpeech,
      stopSpeech,
      cancelSpeech,
      haptic,
    };
    const mockWin: MockWindow = { MuseDeskAndroid: bridge, __musedeskBridgeToken: TEST_BRIDGE_TOKEN };
    setGlobals(mockWin, undefined);

    expect(isAndroidApp()).toBe(true);
    const ctor = resolveSpeechRecognitionCtor();
    expect(ctor).not.toBeNull();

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
      lang: 'zh-CN',
      onSendVoice: (transcript) => messagesSlice.sendMessage(transcript, { voiceOrigin: true }),
    });

    // 1. Hold-to-talk starts native recognition and triggers tap haptic
    expect(walkie.startTalking(300)).toBe(true);
    expect(startSpeech).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN, 'zh-CN');
    expect(haptic).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN, 'tap');

    // 2. Partial -> Final -> End flow preserves voiceOrigin: true and triggers confirm haptic
    mockWin.__musedeskNativeSpeechEvent?.(JSON.stringify({ type: 'partial', text: '帮我查一下' }));
    expect(walkie.getSnapshot().interimTranscript).toBe('帮我查一下');

    walkie.stopTalking();
    expect(stopSpeech).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN);

    mockWin.__musedeskNativeSpeechEvent?.(JSON.stringify({ type: 'final', text: '帮我查一下线上日志' }));
    mockWin.__musedeskNativeSpeechEvent?.(JSON.stringify({ type: 'end' }));

    expect(haptic).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN, 'confirm');
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [type, tid, _aid, body] = sendSpy.mock.calls[0];
    expect(type).toBe('thread.send');
    expect(tid).toBe('dm-a1');
    expect(body).toMatchObject({
      threadId: 'dm-a1',
      text: '帮我查一下线上日志',
      voiceOrigin: true,
    });

    // 3. Drag-up cancel triggers tick haptic + cancelSpeech and never dispatches
    walkie.startTalking(400);
    walkie.updatePointerY(400 - WALKIE_CANCEL_DRAG_PX - 12);
    expect(haptic).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN, 'tick');
    walkie.stopTalking();
    expect(cancelSpeech).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // 4. Native error event maps to clean Chinese error message
    walkie.startTalking(300);
    mockWin.__musedeskNativeSpeechEvent?.(JSON.stringify({ type: 'error', code: 'not-allowed' }));
    expect(walkie.getSnapshot().recording).toBe(false);
    expect(walkie.getSnapshot().error).toContain('麦克风权限被拒绝');
  });

  it('adapts native Android TTS into createVoiceSummaryTTSController with tap-to-interrupt', () => {
    const speakText = vi.fn(() => true);
    const stopSpeak = vi.fn();
    const mockWin: MockWindow = {
      MuseDeskAndroid: {
        isTtsSupported: (t) => t === TEST_BRIDGE_TOKEN,
        speakText,
        stopSpeak,
      },
      __musedeskBridgeToken: TEST_BRIDGE_TOKEN,
    };
    setGlobals(mockWin, undefined);

    const states: Array<{ speaking: boolean; autoReadEnabled: boolean }> = [];
    const tts = createVoiceSummaryTTSController({
      storage: null,
      lang: 'zh-CN',
      onStateChange: (s) => states.push(s),
    });

    expect(tts.supported).toBe(true);
    expect(tts.speak('## 进展\n所有单元测试已通过。')).toBe(true);
    expect(speakText).toHaveBeenCalledWith(TEST_BRIDGE_TOKEN, '进展\n所有单元测试已通过。', 'zh-CN');
    expect(tts.isSpeaking()).toBe(true);

    mockWin.__musedeskNativeTtsEvent?.(JSON.stringify({ type: 'start' }));
    expect(tts.isSpeaking()).toBe(true);

    // Natural end transitions speaking -> false
    mockWin.__musedeskNativeTtsEvent?.(JSON.stringify({ type: 'end' }));
    expect(tts.isSpeaking()).toBe(false);

    // Tap-to-interrupt calls native stopSpeak immediately
    expect(tts.speak('第二条播报')).toBe(true);
    expect(tts.isSpeaking()).toBe(true);
    tts.stop();
    expect(stopSpeak).toHaveBeenCalled();
    expect(tts.isSpeaking()).toBe(false);
    expect(states.length).toBeGreaterThan(0);
  });

  it('enforces Android Back priority: LIFO consumers -> open [role="dialog"] Escape -> exit', () => {
    const winDispatch = vi.fn();
    const docDispatch = vi.fn();
    let hasDialog = false;
    const mockWin: MockWindow = {
      MuseDeskAndroid: { setTheme: vi.fn() },
      __musedeskBridgeToken: TEST_BRIDGE_TOKEN,
      dispatchEvent: winDispatch,
    };
    const mockDoc: MockDocument = {
      documentElement: { classList: { contains: () => false } },
      querySelector: vi.fn(() => (hasDialog ? { tagName: 'DIV' } : null)),
      dispatchEvent: docDispatch,
    };
    setGlobals(mockWin, mockDoc);

    const cleanup = installAndroidBridgeLifecycle();
    const order: string[] = [];

    const unregFirst = registerAndroidBackConsumer(() => {
      order.push('first');
      return true;
    });
    const unregSecond = registerAndroidBackConsumer(() => {
      order.push('second');
      return true;
    });

    // LIFO: top-most consumer wins first
    expect(mockWin.__musedeskHandleAndroidBack?.()).toBe('handled');
    expect(order).toEqual(['second']);

    // Unregister top consumer -> next consumer handles
    unregSecond();
    expect(mockWin.__musedeskHandleAndroidBack?.()).toBe('handled');
    expect(order).toEqual(['second', 'first']);

    // No consumers left, dialog mounted -> dispatches cancelable Escape event and returns 'handled'
    unregFirst();
    hasDialog = true;
    expect(mockWin.__musedeskHandleAndroidBack?.()).toBe('handled');
    expect(docDispatch).toHaveBeenCalledTimes(1);
    const dispatchedEv = docDispatch.mock.calls[0][0] as KeyboardEvent;
    expect(dispatchedEv.key).toBe('Escape');
    expect(dispatchedEv.cancelable).toBe(true);
    expect(dispatchedEv.bubbles).toBe(true);

    // No consumers and no dialog -> returns 'exit'
    hasDialog = false;
    expect(mockWin.__musedeskHandleAndroidBack?.()).toBe('exit');

    cleanup();
    expect(mockWin.__musedeskHandleAndroidBack).toBeUndefined();
  });

  it('wires resume wake-up, openThread callback, and MutationObserver theme sync cleanly', () => {
    const setTheme = vi.fn();
    let isDarkClass = false;
    const observerState: { cb: (() => void) | null } = { cb: null };
    const disconnectSpy = vi.fn();

    class FakeMutationObserver {
      constructor(cb: () => void) {
        observerState.cb = cb;
      }
      observe() {}
      disconnect() {
        disconnectSpy();
      }
    }
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: FakeMutationObserver,
      configurable: true,
      writable: true,
    });

    const mockWin: MockWindow = {
      MuseDeskAndroid: { setTheme },
      __musedeskBridgeToken: TEST_BRIDGE_TOKEN,
      matchMedia: () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    };
    const mockDoc: MockDocument = {
      documentElement: { classList: { contains: (cls) => cls === 'dark' && isDarkClass } },
    };
    setGlobals(mockWin, mockDoc);

    const onResume = vi.fn();
    const onOpenThread = vi.fn();
    const cleanup = installAndroidBridgeLifecycle({ onResume, onOpenThread });

    // Initial light theme synced with bridge token
    expect(setTheme).toHaveBeenLastCalledWith(TEST_BRIDGE_TOKEN, false);

    // Toggling dark class triggers MutationObserver -> syncAndroidTheme(true)
    isDarkClass = true;
    observerState.cb?.();
    expect(setTheme).toHaveBeenLastCalledWith(TEST_BRIDGE_TOKEN, true);

    // Resume & openThread callbacks
    mockWin.__musedeskHandleAndroidResume?.();
    expect(onResume).toHaveBeenCalledTimes(1);

    mockWin.__musedeskOpenThread?.('  h1:g1  ');
    expect(onOpenThread).toHaveBeenCalledWith('h1:g1');

    mockWin.__musedeskOpenThread?.('   ');
    expect(onOpenThread).toHaveBeenCalledTimes(1);

    cleanup();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(mockWin.__musedeskHandleAndroidResume).toBeUndefined();
    expect(mockWin.__musedeskOpenThread).toBeUndefined();
  });

  it('recognizes mobile sidebar edge-swipe gestures without interfering with vertical scroll or desktop', () => {
    // Open from left edge (<= 28px) with dx >= 56px and horizontal dominance
    expect(
      evaluateEdgeSwipeGesture({
        sbOpen: false,
        startX: EDGE_SWIPE_ZONE_PX - 10,
        startY: 200,
        endX: EDGE_SWIPE_ZONE_PX - 10 + EDGE_SWIPE_THRESHOLD_PX,
        endY: 210,
        viewportWidth: 390,
      }),
    ).toBe('open');

    // Ignore mid-screen swipe when closed (protects text selection & code horizontal scroll)
    expect(
      evaluateEdgeSwipeGesture({
        sbOpen: false,
        startX: EDGE_SWIPE_ZONE_PX + 20,
        startY: 200,
        endX: 160,
        endY: 205,
        viewportWidth: 390,
      }),
    ).toBe('none');

    // Ignore predominantly vertical scroll even from left edge
    expect(
      evaluateEdgeSwipeGesture({
        sbOpen: false,
        startX: 10,
        startY: 200,
        endX: 80,
        endY: 260,
        viewportWidth: 390,
      }),
    ).toBe('none');

    // Close open sidebar with left swipe (dx <= -56px)
    expect(
      evaluateEdgeSwipeGesture({
        sbOpen: true,
        startX: 220,
        startY: 300,
        endX: 220 - EDGE_SWIPE_THRESHOLD_PX - 10,
        endY: 310,
        viewportWidth: 390,
      }),
    ).toBe('close');

    // Ignore desktop viewports (>= 768px)
    expect(
      evaluateEdgeSwipeGesture({
        sbOpen: false,
        startX: 10,
        startY: 200,
        endX: 120,
        endY: 205,
        viewportWidth: 1024,
      }),
    ).toBe('none');
  });

  it('reconnectActiveHost skips connecting state and preserves creatingGroup disconnect cleanup (P1-3)', () => {
    const connectSpy = vi.spyOn(hostWS, 'connect').mockImplementation(() => {});
    const prev = useWorkspaceStore.getState();

    // While connecting, resume must NOT interrupt in-flight handshake
    useWorkspaceStore.setState({ activeHostId: 'h1', wsStatus: 'connecting', creatingGroup: true });
    useWorkspaceStore.getState().reconnectActiveHost();
    expect(connectSpy).not.toHaveBeenCalled();

    // While disconnected, reconnectActiveHost uses canonical onStatus handler that clears creatingGroup on drop
    useWorkspaceStore.setState({ activeHostId: 'h1', wsStatus: 'disconnected', creatingGroup: true, createGroupError: null });
    useWorkspaceStore.getState().reconnectActiveHost();
    expect(connectSpy).toHaveBeenCalledTimes(1);
    const onStatus = connectSpy.mock.calls[0][2];
    onStatus?.('disconnected');
    expect(useWorkspaceStore.getState().creatingGroup).toBe(false);
    expect(useWorkspaceStore.getState().createGroupError).toBeTruthy();

    useWorkspaceStore.setState({
      activeHostId: prev.activeHostId,
      wsStatus: prev.wsStatus,
      creatingGroup: prev.creatingGroup,
      createGroupError: prev.createGroupError,
    });
  });
});
