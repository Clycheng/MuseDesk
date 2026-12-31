import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { createWsDispatchSlice } from '@/stores/slices/wsDispatch';
import { formatDisconnectDiagnostic } from '@/stores/slices/wsDispatchHostLifecycle';
import type { WsEnvelope } from '@/types/musedesk';

function createHarness(initial: Partial<WorkspaceStore> = {}) {
  const flash = vi.fn();
  let state = {
    user: { id: 'u1' },
    activeHostId: 'h1',
    hosts: [
      { id: 'h1', name: 'Mac mini', kind: 'mac', os: 'macOS', arch: 'arm64', status: 'online', nodeVersion: '0.6.77', engines: {}, usage: {} },
    ],
    threads: [
      {
        id: 'h1:t1', rawId: 't1', hostId: 'h1', type: 'dm', name: 'Alex', agentId: 'h1:a1',
        members: [], lead: '', workspace: '~/work', changes: 0, writer: null, typing: [],
        messages: [{ id: 'tmp_1', from: 'user', text: 'hello', clientMsgId: 'c1' }],
      },
    ],
    skills: [],
    probingEngines: true,
    nodeUpgrades: {},
    threadMemories: {},
    handoffLoading: {},
    readState: {},
    queuedMessages: { 'h1:t1': [{ id: 'q1', clientMsgId: 'c1', text: 'hello', createdAt: 1 }] },
    threadLoadingOlderById: {},
    threadLoadingNewerById: {},
    flash,
    ...initial,
  } as unknown as WorkspaceStore;

  const set: StoreSet = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  const get: StoreGet = () => state;
  const slice = createWsDispatchSlice(set, get);
  return { get, set, flash, dispatch: slice.handleEnvelope };
}

function env(type: string, body: Record<string, unknown> = {}, extra: Partial<WsEnvelope> = {}): WsEnvelope {
  return { v: 1, type, hostId: 'h1', body, ...extra } as WsEnvelope;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 8C: wsDispatch decomposition (lifecycle, upgrade, quota errors, memory & queue)', () => {
  it('deduplicates repeated host.status disconnect diagnostics and resets dedup after coming online', () => {
    vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const { get, flash, dispatch } = createHarness();

    expect(formatDisconnectDiagnostic('frame_too_large', '')).toContain('单条同步数据超过上限');
    dispatch(env('host.status', { online: false, disconnectCode: 'frame_too_large' }));
    dispatch(env('host.status', { online: false, disconnectCode: 'frame_too_large' }));
    expect(flash).toHaveBeenCalledTimes(1);
    expect(get().hosts[0].status).toBe('offline');
    expect(get().probingEngines).toBe(false);

    dispatch(env('host.status', { online: true }));
    expect(get().hosts[0].status).toBe('online');
    dispatch(env('host.status', { online: false, disconnectCode: 'frame_too_large' }));
    expect(flash).toHaveBeenCalledTimes(3);
  });

  it('tracks node.upgrade.progress and transitions to completed when host.capabilities reports target semver', () => {
    const { get, dispatch } = createHarness();
    dispatch(env('node.upgrade.progress', { stage: 'restarting', targetVersion: '0.6.79', currentVersion: '0.6.77', percent: 90 }));
    expect(get().nodeUpgrades.h1?.phase).toBe('restarting');

    dispatch(env('host.capabilities', { nodeVersion: '0.6.79', engines: [] }));
    expect(get().nodeUpgrades.h1?.phase).toBe('completed');
    expect(get().nodeUpgrades.h1?.percent).toBe(100);
    expect(get().hosts[0].nodeVersion).toBe('0.6.79');
    expect(get().probingEngines).toBe(false);
  });

  it('flashes tenant_quota_exceeded errors and envelope.oversized MB warnings', () => {
    const { flash, dispatch } = createHarness();
    dispatch(env('error', { code: 'tenant_quota_exceeded' }));
    expect(flash).toHaveBeenCalledWith('独立隔离区每日配额或上限已用尽，请联系主机拥有者调整');

    dispatch(env('envelope.oversized', { sizeBytes: 5 * 1024 * 1024 }));
    expect(flash).toHaveBeenCalledWith('单条同步数据过大（5.0 MB），已触发防断连保护，请刷新或升级节点');
  });

  it('updates memory.state, thread.queue.updated, and reconciles thread.userMessages.committed', () => {
    const { get, dispatch } = createHarness();
    dispatch(
      env('memory.state', {
        threadId: 't1',
        state: {
          workspaceId: 'ws_1',
          items: [{ id: 'mi1', kind: 'fact', content: 'Use SQLite', createdAt: 1 }],
          epochs: [],
          health: { usedTokens: 1200, maxTokens: 100000 },
        },
      }),
    );
    expect(get().threadMemories['h1:t1']?.workspaceId).toBe('ws_1');
    expect(get().threadMemories['h1:t1']?.items).toHaveLength(1);

    dispatch(env('thread.queue.updated', { threadId: 't1', items: [{ id: 'q2', clientMsgId: 'c2', text: 'next', createdAt: 2 }] }));
    expect(get().queuedMessages['h1:t1']).toHaveLength(1);
    expect(get().queuedMessages['h1:t1'][0].id).toBe('q2');

    dispatch(
      env('thread.userMessages.committed', {
        threadId: 't1',
        messages: [{ id: 42, clientMsgId: 'c2', text: 'next', createdAt: 3 }],
      }),
    );
    expect(get().queuedMessages['h1:t1']).toHaveLength(0);
  });
});
