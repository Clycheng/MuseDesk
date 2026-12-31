import { describe, expect, it, vi } from 'vitest';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import {
  clearLoadingMapsForHost,
  handleMessagesPageEnvelope as reExportHandle,
  messageLazyKey,
} from '@/stores/slices/wsDispatchMessagesPage';
import { handleMessagesPageEnvelope, MAX_AFTER_CHAIN_PAGES } from '@/stores/slices/wsDispatchMessagesPageHandlers';
import type { Thread, WsEnvelope } from '@/types/musedesk';

function makeThread(hostId: string, rawId: string): Thread {
  return {
    id: `${hostId}:${rawId}`,
    rawId,
    hostId,
    type: 'dm',
    name: 'DM',
    agentId: 'a1',
    members: [],
    lead: '',
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages: [{ id: 'm1', dbId: 10, from: 'a1', text: 'short', textTruncated: true, ts: 1000 }],
  };
}

function makeHarness() {
  const fetchThreadMessages = vi.fn(() => true);
  const flash = vi.fn();
  const state = {
    user: { id: 'u1' },
    threads: [makeThread('h1', 'th1'), makeThread('h2', 'th2')],
    readState: {},
    loadingOlderByThread: { 'h1:th1': true, 'h2:th2': true },
    loadingStepsByMsg: { [messageLazyKey('h1:th1', 10)]: true, [messageLazyKey('h2:th2', 10)]: true },
    loadingBodyByMsg: { [messageLazyKey('h1:th1', 10)]: true, [messageLazyKey('h2:th2', 10)]: true },
    fetchThreadMessages,
    flash,
  } as unknown as WorkspaceStore;

  const get: StoreGet = () => state;
  const set: StoreSet = (partial) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    Object.assign(state, patch);
  };
  return { state, get, set, fetchThreadMessages, flash };
}

function env(type: string, threadId = 'th1'): WsEnvelope {
  return { v: 1, type, threadId, body: {} };
}

describe('wsDispatchMessagesPageHandlers (pure Node)', () => {
  it('re-exports identical handleMessagesPageEnvelope reference from wsDispatchMessagesPage.ts', () => {
    expect(reExportHandle).toBe(handleMessagesPageEnvelope);
  });

  it('caps after-mode catchup chain at MAX_AFTER_CHAIN_PAGES=5 and scopes host resets cleanly', () => {
    const { state, get, set, fetchThreadMessages } = makeHarness();
    expect(MAX_AFTER_CHAIN_PAGES).toBe(5);

    // 6 consecutive after pages on h1:th1 -> only 5 chained fetches allowed
    for (let i = 1; i <= 6; i++) {
      handleMessagesPageEnvelope(
        env('thread.messages.page', 'th1'),
        'h1',
        { threadId: 'th1', mode: 'after', hasMoreAfter: true, newestId: 100 + i, messages: [] },
        set,
        get,
      );
    }
    expect(fetchThreadMessages).toHaveBeenCalledTimes(5);

    // Seed 4 pages on h1:th1 and 4 on h2:th2, then clear ONLY h1
    for (let i = 1; i <= 4; i++) {
      handleMessagesPageEnvelope(env('thread.messages.page', 'th1'), 'h1', { threadId: 'th1', mode: 'after', hasMoreAfter: true, newestId: 200 + i, messages: [] }, set, get);
      handleMessagesPageEnvelope(env('thread.messages.page', 'th2'), 'h2', { threadId: 'th2', mode: 'after', hasMoreAfter: true, newestId: 300 + i, messages: [] }, set, get);
    }
    clearLoadingMapsForHost('h1', get, set);
    expect(state.loadingOlderByThread).toEqual({ 'h2:th2': true });
    expect(state.loadingStepsByMsg).toEqual({ [messageLazyKey('h2:th2', 10)]: true });

    // h1 was reset (accepts 5 fresh pages), while h2 had 4 so only 1 more before hard-stop
    fetchThreadMessages.mockClear();
    for (let i = 1; i <= 2; i++) {
      handleMessagesPageEnvelope(env('thread.messages.page', 'th2'), 'h2', { threadId: 'th2', mode: 'after', hasMoreAfter: true, newestId: 400 + i, messages: [] }, set, get);
    }
    expect(fetchThreadMessages).toHaveBeenCalledTimes(1);
    clearLoadingMapsForHost('h2', get, set);
  });

  it('handles message.steps.result and message.body.result success & error flash', () => {
    const { state, get, set, flash } = makeHarness();

    handleMessagesPageEnvelope(env('message.steps.result', 'th1'), 'h1', { threadId: 'th1', messageId: 10, steps: 'step-a' }, set, get);
    expect(state.loadingStepsByMsg[messageLazyKey('h1:th1', 10)]).toBeUndefined();
    expect(state.threads[0].messages[0].steps).toBe('step-a');

    handleMessagesPageEnvelope(env('message.steps.result', 'th1'), 'h1', { threadId: 'th1', messageId: 10, ok: false, error: 'timeout' }, set, get);
    expect(flash).toHaveBeenCalledWith('加载步骤失败：timeout');

    handleMessagesPageEnvelope(env('message.body.result', 'th1'), 'h1', { threadId: 'th1', messageId: 10, text: 'full-body' }, set, get);
    expect(state.loadingBodyByMsg[messageLazyKey('h1:th1', 10)]).toBeUndefined();
    expect(state.threads[0].messages[0].text).toBe('full-body');
    expect(state.threads[0].messages[0].textTruncated).toBe(false);

    handleMessagesPageEnvelope(env('message.body.result', 'th1'), 'h1', { threadId: 'th1', messageId: 10, ok: false, error: 'not found' }, set, get);
    expect(flash).toHaveBeenCalledWith('加载完整内容失败：not found');
  });
});
