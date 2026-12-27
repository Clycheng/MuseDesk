import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { createWorkflowsSlice } from '@/stores/slices/workflows';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { handleEntityAndWorkspaceEnvelope } from '@/stores/slices/wsDispatchWorkspace';

const wsSendMock = vi.fn();

vi.mock('@/lib/ws', () => ({
  hostWS: {
    send: (...args: unknown[]) => wsSendMock(...args),
  },
}));

vi.mock('@/lib/i18n', () => ({
  useI18nStore: {
    getState: () => ({ locale: 'zh-CN' }),
  },
}));

function makeHarness(initial: Partial<WorkspaceStore> = {}) {
  const flashMock = vi.fn();
  const markThreadReadMock = vi.fn();
  let state: WorkspaceStore = {
    hosts: [{ id: 'h1', name: 'Mac', status: 'online', workspace: '/repo', relayUrl: '' }],
    activeHostId: 'h1',
    agents: [],
    threads: [
      {
        id: 'h1:g_1',
        rawId: 'g_1',
        hostId: 'h1',
        type: 'group',
        name: '研发群',
        agentId: '',
        members: [],
        lead: '',
        workspace: '/repo',
        changes: 0,
        writer: null,
        typing: [],
        runMode: 'discussion',
        messages: [],
      },
    ],
    activeThreadId: 'h1:g_1',
    pendingSelectThreadId: null,
    selectedWorkspaceByHost: {},
    workspacesByHost: {},
    workspaces: [],
    runtimeRecoveryByThread: {},
    flash: flashMock,
    markThreadRead: markThreadReadMock,
    ...initial,
  } as WorkspaceStore;

  const get: StoreGet = () => state;
  const set: StoreSet = (partial) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    state = { ...state, ...patch };
  };
  const slice = createWorkflowsSlice(set, get);
  state = { ...state, ...slice };
  return { get, set, slice, flashMock };
}

describe('US-03N1 runtime mode & recovery UI actions', () => {
  beforeEach(() => {
    wsSendMock.mockReset();
    wsSendMock.mockReturnValue(true);
  });

  it('setThreadRunMode sends runtime.setMode and updates thread.runMode', () => {
    const { get, slice } = makeHarness();
    expect(slice.setThreadRunMode('h1:g_1', 'execution')).toBe(true);
    expect(wsSendMock).toHaveBeenCalledWith('runtime.setMode', 'g_1', '', {
      threadId: 'g_1',
      runMode: 'execution',
    });
    expect(get().threads[0].runMode).toBe('execution');
  });

  it('setThreadRunMode returns false and keeps mode unchanged when offline', () => {
    wsSendMock.mockReturnValue(false);
    const { get, slice, flashMock } = makeHarness();
    expect(slice.setThreadRunMode('h1:g_1', 'execution')).toBe(false);
    expect(get().threads[0].runMode).toBe('discussion');
    expect(flashMock).toHaveBeenCalled();
  });

  it('switchGroupToExecutionAndContinue sends runtime.setMode then relay.checkpoint.action', () => {
    const { get, slice } = makeHarness();
    expect(slice.switchGroupToExecutionAndContinue('h1:g_1')).toBe(true);
    expect(wsSendMock).toHaveBeenNthCalledWith(1, 'runtime.setMode', 'g_1', '', {
      threadId: 'g_1',
      runMode: 'execution',
    });
    expect(wsSendMock).toHaveBeenNthCalledWith(2, 'relay.checkpoint.action', 'g_1', '', {
      threadId: 'g_1',
      action: 'continue',
    });
    expect(get().threads[0].runMode).toBe('execution');
  });

  it('handles runtime.recovery.card and clears card on runtime.state.updated(running)', () => {
    const { get, set } = makeHarness();
    const handledCard = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.recovery.card', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      {
        threadId: 'g_1',
        runMode: 'execution',
        status: 'waiting_approval',
        hasSideEffect: true,
        pausedReason: '重启前检测到工具副作用',
        actions: ['continue', 'skip', 'stop'],
      },
      set,
      get,
    );
    expect(handledCard).toBe(true);
    expect(get().runtimeRecoveryByThread['h1:g_1']?.hasSideEffect).toBe(true);
    expect(get().threads[0].runStatus).toBe('waiting_approval');

    const handledState = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.state.updated', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      {
        threadId: 'g_1',
        runMode: 'execution',
        runStatus: 'running',
        pausedReason: '',
        hasSideEffect: false,
      },
      set,
      get,
    );
    expect(handledState).toBe(true);
    expect(get().runtimeRecoveryByThread['h1:g_1']).toBeNull();
    expect(get().threads[0].runMode).toBe('execution');
    expect(get().threads[0].runStatus).toBe('running');
  });

  it('maps runMode/runStatus/runPausedReason/runHasSideEffect from host.state', () => {
    const { get, set } = makeHarness({ threads: [] });
    handleHostStateEnvelope(
      'h1',
      {
        workspace: '/repo',
        agents: [],
        threads: [
          {
            id: 'g_2',
            type: 'group',
            name: '执行群',
            members: [],
            leadAgentId: '',
            workspacePath: '/repo',
            runMode: 'execution',
            runStatus: 'stalled',
            runPausedReason: '连续 2 轮无进展',
            runHasSideEffect: false,
            messages: [],
          },
        ],
      },
      set,
      get,
    );
    const synced = get().threads.find((t) => t.id === 'h1:g_2');
    expect(synced?.runMode).toBe('execution');
    expect(synced?.runStatus).toBe('stalled');
    expect(synced?.runPausedReason).toBe('连续 2 轮无进展');
    expect(synced?.runHasSideEffect).toBe(false);
  });
});
