import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createThreadsSlice } from '@/stores/slices/threads';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { createWorkflowsSlice } from '@/stores/slices/workflows';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { parseThreadRunStatus } from '@/stores/slices/wsDispatchRuntime';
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
  const fetchThreadMemoryMock = vi.fn();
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
    selectedWorkspaceId: 'all',
    workspaces: [],
    threadMemories: {},
    readState: {},
    readStateHydratedHostKey: null,
    runtimeRecoveryByThread: {},
    flash: flashMock,
    markThreadRead: markThreadReadMock,
    fetchThreadMemory: fetchThreadMemoryMock,
    ...initial,
  } as WorkspaceStore;

  const get: StoreGet = () => state;
  const set: StoreSet = (partial) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    state = { ...state, ...patch };
  };
  const wfSlice = createWorkflowsSlice(set, get);
  const threadsSlice = createThreadsSlice(set, get);
  state = { ...state, ...wfSlice, ...threadsSlice, ...initial };
  return { get, set, slice: wfSlice, threadsSlice, flashMock };
}

describe('US-03N1 runtime mode & recovery UI actions', () => {
  beforeEach(() => {
    wsSendMock.mockReset();
    wsSendMock.mockReturnValue(true);
  });

  it('parseThreadRunStatus accepts backend enum values and rejects typo waiting_approval', () => {
    expect(parseThreadRunStatus('idle')).toBe('idle');
    expect(parseThreadRunStatus('running')).toBe('running');
    expect(parseThreadRunStatus('awaiting_approval')).toBe('awaiting_approval');
    expect(parseThreadRunStatus('stalled')).toBe('stalled');
    expect(parseThreadRunStatus('user_stopped')).toBe('user_stopped');
    expect(parseThreadRunStatus('completed')).toBe('completed');
    expect(parseThreadRunStatus('waiting_approval')).toBeUndefined();
    expect(parseThreadRunStatus('')).toBeUndefined();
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

  it('switchGroupToExecutionAndContinue preserves execution runMode if step 2 fails transiently', () => {
    wsSendMock.mockReturnValueOnce(true).mockReturnValueOnce(false);
    const { get, slice, flashMock } = makeHarness();
    expect(slice.switchGroupToExecutionAndContinue('h1:g_1')).toBe(false);
    expect(get().threads[0].runMode).toBe('execution');
    expect(flashMock).toHaveBeenCalled();
  });

  it('sendRuntimeResume handles continue/skip/stop and clears local recovery card on success', () => {
    for (const action of ['continue', 'skip', 'stop'] as const) {
      wsSendMock.mockReset();
      wsSendMock.mockReturnValue(true);
      const { get, slice } = makeHarness({
        runtimeRecoveryByThread: {
          'h1:g_1': { threadId: 'h1:g_1', status: 'awaiting_approval', hasSideEffect: true },
        },
      });
      expect(slice.sendRuntimeResume('h1:g_1', action)).toBe(true);
      expect(wsSendMock).toHaveBeenCalledWith('runtime.resume', 'g_1', '', {
        threadId: 'g_1',
        action,
      });
      expect(get().runtimeRecoveryByThread['h1:g_1']).toBeNull();
    }

    wsSendMock.mockReturnValue(false);
    const { get, slice, flashMock } = makeHarness({
      runtimeRecoveryByThread: {
        'h1:g_1': { threadId: 'h1:g_1', status: 'awaiting_approval', hasSideEffect: true },
      },
    });
    expect(slice.sendRuntimeResume('h1:g_1', 'continue')).toBe(false);
    expect(get().runtimeRecoveryByThread['h1:g_1']?.status).toBe('awaiting_approval');
    expect(flashMock).toHaveBeenCalled();
  });

  it('clearRuntimeStall resets stalled status and clears card', () => {
    const { get, slice } = makeHarness({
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
          runMode: 'execution',
          runStatus: 'stalled',
          runPausedReason: '连续 2 轮无进展',
          messages: [],
        },
      ],
      runtimeRecoveryByThread: {
        'h1:g_1': { threadId: 'h1:g_1', status: 'stalled' },
      },
    });
    expect(slice.clearRuntimeStall('h1:g_1')).toBe(true);
    expect(wsSendMock).toHaveBeenCalledWith('runtime.clearStall', 'g_1', '', { threadId: 'g_1' });
    expect(get().threads[0].runStatus).toBe('idle');
    expect(get().threads[0].runPausedReason).toBe('');
    expect(get().runtimeRecoveryByThread['h1:g_1']).toBeNull();
  });

  it('handles runtime.recovery.card with awaiting_approval and clears on runtime.state.updated(running)', () => {
    const { get, set } = makeHarness();
    const handledCard = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.recovery.card', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      {
        threadId: 'g_1',
        runMode: 'execution',
        status: 'awaiting_approval',
        hasSideEffect: true,
        pausedReason: '重启前检测到工具副作用',
        actions: ['continue', 'skip', 'stop'],
      },
      set,
      get,
    );
    expect(handledCard).toBe(true);
    expect(get().runtimeRecoveryByThread['h1:g_1']?.status).toBe('awaiting_approval');
    expect(get().runtimeRecoveryByThread['h1:g_1']?.hasSideEffect).toBe(true);
    expect(get().threads[0].runStatus).toBe('awaiting_approval');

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

  it('reconciles runtimeRecoveryByThread on host.state: keeps active awaiting_approval, prunes resolved/deleted, preserves other hosts', () => {
    const { get, set } = makeHarness({
      threads: [],
      runtimeRecoveryByThread: {
        'h1:g_active': { threadId: 'h1:g_active', status: 'awaiting_approval', hasSideEffect: true },
        'h1:g_resolved': { threadId: 'h1:g_resolved', status: 'awaiting_approval', hasSideEffect: true },
        'h1:g_deleted': { threadId: 'h1:g_deleted', status: 'awaiting_approval', hasSideEffect: true },
        'h2:g_other': { threadId: 'h2:g_other', status: 'awaiting_approval', hasSideEffect: true },
      },
    });
    handleHostStateEnvelope(
      'h1',
      {
        workspace: '/repo',
        agents: [],
        threads: [
          {
            id: 'g_active',
            type: 'group',
            name: '待确认群',
            members: [],
            leadAgentId: '',
            workspacePath: '/repo',
            runMode: 'execution',
            runStatus: 'awaiting_approval',
            runPausedReason: '重启前检测到文件写入',
            runHasSideEffect: true,
            messages: [],
          },
          {
            id: 'g_resolved',
            type: 'group',
            name: '已恢复群',
            members: [],
            leadAgentId: '',
            workspacePath: '/repo',
            runMode: 'execution',
            runStatus: 'running',
            runPausedReason: '',
            runHasSideEffect: false,
            messages: [],
          },
        ],
      },
      set,
      get,
    );
    expect(get().runtimeRecoveryByThread['h1:g_active']?.status).toBe('awaiting_approval');
    expect(get().runtimeRecoveryByThread['h1:g_resolved']).toBeUndefined();
    expect(get().runtimeRecoveryByThread['h1:g_deleted']).toBeUndefined();
    expect(get().runtimeRecoveryByThread['h2:g_other']?.status).toBe('awaiting_approval');
    const active = get().threads.find((t) => t.id === 'h1:g_active');
    expect(active?.runStatus).toBe('awaiting_approval');
    expect(active?.runHasSideEffect).toBe(true);
  });

  it('clearThread and deleteGroup clear runtime state and recovery cards', () => {
    const { get, threadsSlice } = makeHarness({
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
          runMode: 'execution',
          runStatus: 'awaiting_approval',
          runPausedReason: '重启核验',
          runHasSideEffect: true,
          messages: [],
        },
      ],
      runtimeRecoveryByThread: {
        'h1:g_1': { threadId: 'h1:g_1', status: 'awaiting_approval', hasSideEffect: true },
      },
    });
    threadsSlice.clearThread('h1:g_1');
    expect(get().threads[0].runStatus).toBe('idle');
    expect(get().threads[0].runPausedReason).toBe('');
    expect(get().threads[0].runHasSideEffect).toBe(false);
    expect(get().runtimeRecoveryByThread['h1:g_1']).toBeUndefined();

    // Put card back and delete group
    get().runtimeRecoveryByThread['h1:g_1'] = { threadId: 'h1:g_1', status: 'awaiting_approval' };
    threadsSlice.deleteGroup('h1:g_1');
    expect(get().threads.length).toBe(0);
    expect(get().runtimeRecoveryByThread['h1:g_1']).toBeUndefined();
  });
});
