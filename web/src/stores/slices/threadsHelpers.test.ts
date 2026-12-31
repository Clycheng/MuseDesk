import { describe, expect, it } from 'vitest';
import type { Thread } from '@/types/musedesk';
import {
  buildClearedThreadState,
  buildInterruptedThreadState,
  canEmitMarkReadToHost,
  collectReadStateUpdates,
  hasReadCursorChanged,
  shouldFetchInitialThreadPage,
} from './threadsHelpers';

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 'h1:t1',
    rawId: 't1',
    hostId: 'h1',
    type: 'dm',
    name: 'Thread 1',
    agentId: 'a1',
    members: ['a1'],
    lead: 'a1',
    workspace: '/repo',
    changes: 0,
    writer: null,
    typing: [],
    messages: [{ id: 'm1', dbId: 10, from: 'a1', text: 'hello', ts: 1000 }],
    ...overrides,
  };
}

describe('threadsHelpers', () => {
  it('collects read cursor updates for single, subset, and all-host scopes with idempotency and host isolation', () => {
    const t1 = makeThread({ id: 'h1:t1', rawId: 't1', hostId: 'h1' });
    const t2 = makeThread({ id: 'h1:t2', rawId: 't2', hostId: 'h1', messages: [{ id: 'm2', dbId: 20, from: 'a1', text: 'hi', ts: 2000 }] });
    const tOther = makeThread({ id: 'h2:t3', rawId: 't3', hostId: 'h2', messages: [{ id: 'm3', dbId: 30, from: 'a2', text: 'yo', ts: 3000 }] });

    const single = collectReadStateUpdates({ threads: [t1], readState: {}, now: 5000 });
    expect(single.clearedCount).toBe(1);
    expect(single.changedEntries[0]?.rawThreadId).toBe('t1');

    const idempotent = collectReadStateUpdates({ threads: [t1], readState: single.nextMap, now: 5000 });
    expect(idempotent.clearedCount).toBe(0);
    expect(idempotent.nextMap).toBe(single.nextMap);
    expect(hasReadCursorChanged(single.nextMap['h1:t1'], single.nextMap['h1:t1'])).toBe(false);

    const subset = collectReadStateUpdates({
      threads: [t1, t2, tOther],
      readState: single.nextMap,
      hostId: 'h1',
      threadIds: ['h1:t2', 'h2:t3'],
      now: 6000,
    });
    expect(subset.clearedCount).toBe(1);
    expect(subset.changedEntries.map((e) => e.rawThreadId)).toEqual(['t2']);

    const allHost = collectReadStateUpdates({ threads: [t1, t2, tOther], readState: {}, hostId: 'h1', now: 7000 });
    expect(allHost.clearedCount).toBe(2);
    expect(allHost.changedEntries.map((e) => e.rawThreadId)).toEqual(['t1', 't2']);
  });

  it('enforces mark_read host permission guard and paged initial history fetch predicate', () => {
    expect(canEmitMarkReadToHost('disconnected', { accessRole: 'owner' })).toBe(false);
    expect(canEmitMarkReadToHost('connected', { accessRole: 'member', accessMode: 'shared_scope' })).toBe(false);
    expect(canEmitMarkReadToHost('connected', { accessRole: 'member', accessMode: 'isolated_tenant' })).toBe(true);
    expect(canEmitMarkReadToHost('connected', { accessRole: 'owner' })).toBe(true);

    expect(shouldFetchInitialThreadPage(undefined)).toBe(false);
    expect(shouldFetchInitialThreadPage(makeThread({ historyPaged: true, totalMessages: 12, messages: [] }))).toBe(true);
    expect(
      shouldFetchInitialThreadPage(
        makeThread({ historyPaged: true, totalMessages: 12, messages: [{ id: 's1', from: 'a1', text: '...', streaming: true }] }),
      ),
    ).toBe(true);
    expect(shouldFetchInitialThreadPage(makeThread({ historyPaged: true, totalMessages: 12 }))).toBe(false);
    expect(shouldFetchInitialThreadPage(makeThread({ historyPaged: false, totalMessages: 12, messages: [] }))).toBe(false);
  });

  it('resets runtime and pagination fields on clearThread and closes streams/workLogs/approvals on interruptThread', () => {
    const base = makeThread({
      typing: ['a1', 'a2'],
      members: ['a1', 'a3'],
      runStatus: 'running',
      runPausedReason: 'waiting',
      runHasSideEffect: true,
      hasMoreBefore: true,
      totalMessages: 42,
      lastMessageId: 42,
      lastMessageFrom: 'a1',
      lastMessagePreview: 'preview',
      lastMessageAt: 9000,
      messages: [
        {
          id: 'm-stream',
          from: 'a1',
          text: 'working',
          streaming: true,
          workLog: [
            { id: 'w1', name: 'bash', summary: 'run', status: 'running' },
            { id: 'w2', name: 'read', summary: 'ok', status: 'done' },
          ],
          approval: { reqId: 'r1', cmd: 'rm -rf', done: false },
        },
        { id: 'm-static', from: 'user', text: 'go' },
      ],
    });

    const cleared = buildClearedThreadState(base, 12345);
    expect(cleared.typing).toEqual([]);
    expect(cleared.runStatus).toBe('idle');
    expect(cleared.runPausedReason).toBe('');
    expect(cleared.runHasSideEffect).toBe(false);
    expect(cleared.hasMoreBefore).toBe(false);
    expect(cleared.totalMessages).toBe(0);
    expect(cleared.lastMessageId).toBeUndefined();
    expect(cleared.messages).toEqual([{ id: 'sys_12345', from: 'system', text: '对话记录已清空，开启全新话题。' }]);

    const { affectedAgentIds, nextThread } = buildInterruptedThreadState(base);
    expect(Array.from(affectedAgentIds).sort()).toEqual(['a1', 'a2', 'a3']);
    expect(nextThread.typing).toEqual([]);
    expect(nextThread.messages[0]?.streaming).toBe(false);
    expect(nextThread.messages[0]?.workLog?.map((w) => w.status)).toEqual(['done', 'done']);
    expect(nextThread.messages[0]?.approval?.done).toBe(true);
    expect(nextThread.messages[1]).toBe(base.messages[1]);
  });
});
