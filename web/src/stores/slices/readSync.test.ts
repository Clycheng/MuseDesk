import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeUnreadForThread,
  mergeReadCursor,
  parseWireReadCursors,
  reconcileRemoteReadCursors,
  type Thread,
  type ThreadReadCursor,
} from '@musedesk/core';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

describe('US-03N3 cross-device read cursor sync', () => {
  const baseState = useWorkspaceStore.getState();

  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({
      ...baseState,
      wsStatus: 'connected',
      user: { id: 'u_owner', email: 'owner@musedesk.cc', displayName: 'Owner' },
      activeHostId: 'h1',
      activeThreadId: null,
      readState: {},
      readStateHydratedHostKey: 'u_owner:h1',
      hosts: [
        {
          id: 'h1',
          name: 'Mac Studio',
          kind: 'mac',
          os: 'darwin',
          arch: 'arm64',
          status: 'online',
          engines: {},
          usage: {},
          accessRole: 'owner',
        },
      ],
      threads: [
        {
          id: 'h1:grp_1',
          rawId: 'grp_1',
          hostId: 'h1',
          type: 'group',
          name: '研发群',
          workspace: '/ws/a',
          workspaceId: 'ws_a',
          agentId: '',
          members: ['h1:a1'],
          lead: 'h1:a1',
          changes: 0,
          writer: null,
          typing: [],
          historyPaged: true,
          totalMessages: 25,
          lastMessageId: 42,
          lastMessageAt: 1700000005000,
          lastMessageFrom: 'a1',
          messages: [],
        } as Thread,
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('merges read cursors monotonically without regressing newer watermarks', () => {
    const newer: ThreadReadCursor = { countableCount: 5, lastTs: 2000, lastReadMsgId: 20, updatedAt: 2100 };
    const stale: ThreadReadCursor = { countableCount: 2, lastTs: 1000, lastReadMsgId: 10, updatedAt: 1100 };
    expect(mergeReadCursor(newer, stale)).toEqual(newer);
    expect(mergeReadCursor(stale, newer)).toEqual(newer);

    const tieA: ThreadReadCursor = { countableCount: 3, lastTs: 2000, lastReadMsgId: 18, updatedAt: 2050 };
    const tieB: ThreadReadCursor = { countableCount: 6, lastTs: 2000, lastReadMsgId: 22, updatedAt: 2090 };
    expect(mergeReadCursor(tieA, tieB)).toEqual({
      countableCount: 6,
      lastTs: 2000,
      lastReadMsgId: 22,
      updatedAt: 2090,
    });
  });

  it('clears paged_history_v1 unread badge on remote thread.read.updated and host.state readCursors', () => {
    const thread = useWorkspaceStore.getState().threads[0];
    // Before remote cursor: older local cursor sees 1 unread on paged_history_v1 thread
    const oldCursor: ThreadReadCursor = { countableCount: 0, lastTs: 1700000001000, lastReadMsgId: 10, updatedAt: 1700000001000 };
    useWorkspaceStore.setState({ readState: { 'h1:grp_1': oldCursor } });
    expect(computeUnreadForThread(thread, useWorkspaceStore.getState().readState['h1:grp_1']).unreadCount).toBe(1);

    // Receive live thread.read.updated from another device
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      id: 'ev_1',
      type: 'thread.read.updated',
      hostId: 'h1',
      ts: 1700000006000,
      body: {
        cursors: [{ threadId: 'grp_1', lastReadMsgId: 42, lastReadTs: 1700000005000, countableCount: 0, updatedAt: 1700000006000 }],
      },
    });
    const mergedCursor = useWorkspaceStore.getState().readState['h1:grp_1'];
    expect(mergedCursor?.lastTs).toBe(1700000005000);
    expect(mergedCursor?.lastReadMsgId).toBe(42);
    expect(computeUnreadForThread(thread, mergedCursor).unreadCount).toBe(0);

    // parseWireReadCursors + reconcileRemoteReadCursors handles host.state map shape
    const parsed = parseWireReadCursors(
      { grp_1: { threadId: 'grp_1', lastReadMsgId: 50, lastReadTs: 1700000009000, countableCount: 4, updatedAt: 1700000009100 } },
      (raw) => `h1:${raw}`,
    );
    const reconciled = reconcileRemoteReadCursors(useWorkspaceStore.getState().readState, parsed);
    expect(reconciled['h1:grp_1'].lastReadMsgId).toBe(50);
  });

  it('sends thread.mark_read for owner and suppresses it in member mode', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);

    // Owner marks read -> emits thread.mark_read
    useWorkspaceStore.getState().markThreadRead('h1:grp_1');
    expect(sendSpy).toHaveBeenCalledWith(
      'thread.mark_read',
      'grp_1',
      '',
      expect.objectContaining({
        cursors: [
          expect.objectContaining({
            threadId: 'grp_1',
            lastReadMsgId: 42,
            lastReadTs: 1700000005000,
          }),
        ],
      }),
    );

    // Member mode must NOT emit thread.mark_read
    sendSpy.mockClear();
    useWorkspaceStore.setState({
      readState: {},
      hosts: [
        {
          id: 'h1',
          name: 'Shared Mac',
          kind: 'mac',
          os: 'darwin',
          arch: 'arm64',
          status: 'online',
          engines: {},
          usage: {},
          accessRole: 'member',
        },
      ],
    });
    useWorkspaceStore.getState().markThreadRead('h1:grp_1');
    useWorkspaceStore.getState().markAllThreadsRead();
    expect(sendSpy).not.toHaveBeenCalled();
  });
});
