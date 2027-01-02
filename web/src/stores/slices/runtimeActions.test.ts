import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createThreadsSlice } from '@/stores/slices/threads';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { createWorkflowsSlice } from '@/stores/slices/workflows';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { parseThreadAutopilot, parseThreadRunStatus } from '@/stores/slices/wsDispatchRuntime';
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

  it('parseThreadAutopilot normalizes wire payloads and degrades safely for legacy nodes', () => {
    expect(parseThreadAutopilot(undefined)).toBeUndefined();
    expect(parseThreadAutopilot(null)).toBeUndefined();
    expect(parseThreadAutopilot('invalid')).toBeUndefined();
    expect(parseThreadAutopilot([])).toBeUndefined();

    const parsed = parseThreadAutopilot({
      enabled: true,
      config: { maxWavesPerDay: 99, maxTurnsPerWave: 0, maxConsecutiveFailures: 3, cooldownSec: 45, constitutionPath: 'docs/EVOLUTION.md' },
      waveIndex: 2,
      wavesToday: 1,
      wavesDayKey: '2027-01-02',
      waveTurns: 7,
      consecutiveFailures: 1,
      handoffStreak: 2,
      cooldownUntilMs: 1700000000000,
      lastStopReason: '  本机水位偏高  ',
      constitutionFound: true,
      lastSignalCount: 4,
    });
    expect(parsed).toEqual({
      enabled: true,
      config: { maxWavesPerDay: 20, maxTurnsPerWave: 30, maxConsecutiveFailures: 3, cooldownSec: 45, constitutionPath: 'docs/EVOLUTION.md' },
      waveIndex: 2,
      wavesToday: 1,
      wavesDayKey: '2027-01-02',
      waveTurns: 7,
      consecutiveFailures: 1,
      handoffStreak: 2,
      cooldownUntilMs: 1700000000000,
      lastStopReason: '本机水位偏高',
      constitutionFound: true,
      lastSignalCount: 4,
    });

    // Legacy node omitting constitutionFound/lastSignalCount/constitutionPath degrades safely
    const legacy = parseThreadAutopilot({ enabled: false, config: { maxWavesPerDay: 6 } });
    expect(legacy?.config.constitutionPath).toBe('EVOLUTION.md');
    expect(legacy?.constitutionFound).toBeUndefined();
    expect(legacy?.lastSignalCount).toBeUndefined();
  });

  it('setThreadAutopilot sends runtime.setAutopilot, syncs execution mode, preserves budget, and guards offline/non-free groups', () => {
    const { get, slice, flashMock } = makeHarness({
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
          runStatus: 'stalled',
          runPausedReason: '连续无进展',
          messages: [],
        },
        {
          id: 'h1:dm_1',
          rawId: 'dm_1',
          hostId: 'h1',
          type: 'dm',
          name: '单聊',
          agentId: 'h1:a1',
          members: [],
          lead: '',
          workspace: '/repo',
          changes: 0,
          writer: null,
          typing: [],
          messages: [],
        },
      ],
    });

    expect(slice.setThreadAutopilot('h1:dm_1', true)).toBe(false);
    expect(wsSendMock).not.toHaveBeenCalled();

    expect(slice.setThreadAutopilot('h1:g_1', true, { maxWavesPerDay: 10 })).toBe(true);
    expect(wsSendMock).toHaveBeenCalledWith('runtime.setAutopilot', 'g_1', '', {
      threadId: 'g_1',
      enabled: true,
      config: { maxWavesPerDay: 10, maxTurnsPerWave: 30, maxConsecutiveFailures: 2, cooldownSec: 60, constitutionPath: 'EVOLUTION.md' },
    });
    expect(get().threads[0].runMode).toBe('execution');
    expect(get().threads[0].runStatus).toBe('idle');
    expect(get().threads[0].runPausedReason).toBe('');
    expect(get().threads[0].autopilot?.enabled).toBe(true);
    expect(get().threads[0].autopilot?.waveIndex).toBe(1);

    // Partial update must carry previous maxWavesPerDay=10 and forward constitutionPath
    expect(slice.setThreadAutopilot('h1:g_1', true, { maxTurnsPerWave: 45, constitutionPath: 'docs/CONSTITUTION.md' })).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.setAutopilot', 'g_1', '', {
      threadId: 'g_1',
      enabled: true,
      config: { maxWavesPerDay: 10, maxTurnsPerWave: 45, maxConsecutiveFailures: 2, cooldownSec: 60, constitutionPath: 'docs/CONSTITUTION.md' },
    });

    // Offline guard does not mutate local state
    wsSendMock.mockReturnValue(false);
    expect(slice.setThreadAutopilot('h1:g_1', false)).toBe(false);
    expect(get().threads[0].autopilot?.enabled).toBe(true);
    expect(flashMock).toHaveBeenCalled();

    // Switching back to discussion mode optimistically disables active autopilot (P1-2)
    wsSendMock.mockReturnValue(true);
    expect(slice.setThreadRunMode('h1:g_1', 'discussion')).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.setMode', 'g_1', '', {
      threadId: 'g_1',
      runMode: 'discussion',
    });
    expect(get().threads[0].runMode).toBe('discussion');
    expect(get().threads[0].autopilot?.enabled).toBe(false);
    expect(get().threads[0].autopilot?.lastStopReason).toBe('已切回讨论模式，全自动进化已关闭');
  });

  it('syncs thread.autopilot via runtime.state.updated, host.state, and interruptThread while staying legacy-safe', () => {
    const { get, set, threadsSlice } = makeHarness();

    handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.state.updated', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      {
        threadId: 'g_1',
        runMode: 'execution',
        runStatus: 'running',
        autopilot: {
          enabled: true,
          config: { maxWavesPerDay: 6, maxTurnsPerWave: 30, maxConsecutiveFailures: 2, cooldownSec: 60 },
          waveIndex: 2,
          wavesToday: 1,
          waveTurns: 5,
          consecutiveFailures: 0,
          handoffStreak: 1,
        },
      },
      set,
      get,
    );
    expect(get().threads[0].autopilot?.enabled).toBe(true);
    expect(get().threads[0].autopilot?.waveTurns).toBe(5);

    // Legacy runtime.state.updated without autopilot field keeps existing state intact
    handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.state.updated', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      { threadId: 'g_1', runStatus: 'running' },
      set,
      get,
    );
    expect(get().threads[0].autopilot?.enabled).toBe(true);

    // interruptThread immediately disables active autopilot optimistically
    threadsSlice.interruptThread('h1:g_1');
    expect(get().threads[0].autopilot?.enabled).toBe(false);
    expect(get().threads[0].autopilot?.lastStopReason).toBe('用户已手动停止');

    // host.state hydrates autopilot and degrades safely on legacy threads
    handleHostStateEnvelope(
      'h1',
      {
        workspace: '/repo',
        agents: [],
        threads: [
          {
            id: 'g_new',
            type: 'group',
            name: '新节点群',
            members: [],
            leadAgentId: '',
            workspacePath: '/repo',
            autopilot: {
              enabled: true,
              config: { maxWavesPerDay: 8, maxTurnsPerWave: 25, maxConsecutiveFailures: 2, cooldownSec: 60 },
              waveIndex: 4,
              wavesToday: 3,
              waveTurns: 9,
            },
            messages: [],
          },
          {
            id: 'g_legacy',
            type: 'group',
            name: '老节点群',
            members: [],
            leadAgentId: '',
            workspacePath: '/repo',
            messages: [],
          },
        ],
      },
      set,
      get,
    );
    expect(get().threads.find((t) => t.id === 'h1:g_new')?.autopilot?.wavesToday).toBe(3);
    expect(get().threads.find((t) => t.id === 'h1:g_legacy')?.autopilot).toBeUndefined();
  });

  it('Wave 14C: parseThreadAutopilot forwards recentWaves and initAutopilotConstitution validates free group/path/online', () => {
    const parsed = parseThreadAutopilot({
      enabled: true,
      config: { maxWavesPerDay: 6, maxTurnsPerWave: 30, maxConsecutiveFailures: 2, cooldownSec: 60 },
      waveIndex: 3,
      wavesToday: 2,
      waveTurns: 0,
      recentWaves: [
        { waveIndex: 2, outcome: 'completed', turns: 9, signalCount: 1, finishedAtMs: 1735800000000, reason: 'done' },
      ],
    });
    expect(parsed?.recentWaves).toEqual([
      { waveIndex: 2, outcome: 'completed', turns: 9, signalCount: 1, finishedAtMs: 1735800000000, reason: 'done' },
    ]);

    const { slice, flashMock } = makeHarness({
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
          messages: [],
        },
        {
          id: 'h1:dm_1',
          rawId: 'dm_1',
          hostId: 'h1',
          type: 'dm',
          name: '单聊',
          agentId: 'h1:a1',
          members: [],
          lead: '',
          workspace: '/repo',
          changes: 0,
          writer: null,
          typing: [],
          messages: [],
        },
      ],
    });

    // Rejects DM and invalid/sensitive paths without sending WS
    expect(slice.initAutopilotConstitution('h1:dm_1', 'EVOLUTION.md')).toBe(false);
    expect(slice.initAutopilotConstitution('h1:g_1', '../escape.md')).toBe(false);
    expect(slice.initAutopilotConstitution('h1:g_1', '.env')).toBe(false);
    expect(wsSendMock).not.toHaveBeenCalled();

    // Sends normalized path for valid free group
    expect(slice.initAutopilotConstitution('h1:g_1', '  ./docs/EVOLUTION.md  ')).toBe(true);
    expect(wsSendMock).toHaveBeenCalledWith('runtime.initAutopilotConstitution', 'g_1', '', {
      threadId: 'g_1',
      constitutionPath: 'docs/EVOLUTION.md',
    });

    // Offline guard returns false and flashes
    wsSendMock.mockReturnValue(false);
    expect(slice.initAutopilotConstitution('h1:g_1', 'EVOLUTION.md')).toBe(false);
    expect(flashMock).toHaveBeenCalled();
  });

  it('Wave 15A: read/saveAutopilotConstitution guards free group/path/32KiB/offline and dispatches runtime.autopilotConstitution', () => {
    const { get, set, slice, flashMock } = makeHarness({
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
          messages: [],
        },
        {
          id: 'h1:dm_1',
          rawId: 'dm_1',
          hostId: 'h1',
          type: 'dm',
          name: '单聊',
          agentId: 'h1:a1',
          members: [],
          lead: '',
          workspace: '/repo',
          changes: 0,
          writer: null,
          typing: [],
          messages: [],
        },
      ],
    });

    // Rejects DM, traversal, sensitive paths, and >32 KiB UTF-8 content without sending WS
    expect(slice.readAutopilotConstitution('h1:dm_1', 'EVOLUTION.md')).toBe(false);
    expect(slice.readAutopilotConstitution('h1:g_1', '../secret.md')).toBe(false);
    expect(slice.readAutopilotConstitution('h1:g_1', '.env')).toBe(false);
    expect(slice.saveAutopilotConstitution('h1:dm_1', 'EVOLUTION.md', '# hi', 'sha')).toBe(false);
    expect(slice.saveAutopilotConstitution('h1:g_1', '.git/config', '# hi', 'sha')).toBe(false);
    expect(slice.saveAutopilotConstitution('h1:g_1', 'EVOLUTION.md', '中'.repeat(10923), 'sha')).toBe(false);
    expect(wsSendMock).not.toHaveBeenCalled();

    // Valid read & save dispatch normalized wire envelopes
    expect(slice.readAutopilotConstitution('h1:g_1', '  ./docs/EVOLUTION.md  ')).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.readAutopilotConstitution', 'g_1', '', {
      threadId: 'g_1',
      constitutionPath: 'docs/EVOLUTION.md',
    });

    expect(slice.saveAutopilotConstitution('h1:g_1', 'docs/EVOLUTION.md', '# Updated\n', '  abc123  ')).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.saveAutopilotConstitution', 'g_1', '', {
      threadId: 'g_1',
      constitutionPath: 'docs/EVOLUTION.md',
      content: '# Updated\n',
      expectedSha256: 'abc123',
    });

    // Offline guard returns false and flashes
    wsSendMock.mockReturnValue(false);
    expect(slice.readAutopilotConstitution('h1:g_1', 'EVOLUTION.md')).toBe(false);
    expect(slice.saveAutopilotConstitution('h1:g_1', 'EVOLUTION.md', '# ok', 'abc123')).toBe(false);
    expect(flashMock).toHaveBeenCalled();

    // WS dispatch populates autopilotConstitutionByThread with monotonic updatedAtMs
    const handled1 = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.autopilotConstitution', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      {
        threadId: 'g_1',
        constitutionPath: 'docs/EVOLUTION.md',
        found: true,
        content: '# v1\n',
        sha256: 'sha1',
        sizeBytes: 5,
        truncated: false,
        action: 'read',
        saved: false,
      },
      set,
      get,
    );
    expect(handled1).toBe(true);
    const firstDoc = get().autopilotConstitutionByThread['h1:g_1'];
    expect(firstDoc?.content).toBe('# v1\n');
    expect(firstDoc?.sha256).toBe('sha1');

    const handled2 = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'runtime.autopilotConstitution', threadId: 'g_1', agentId: '', body: {} },
      'h1',
      {
        threadId: 'g_1',
        constitutionPath: 'docs/EVOLUTION.md',
        found: true,
        content: '# v2\n',
        sha256: 'sha2',
        sizeBytes: 5,
        truncated: false,
        action: 'save',
        saved: true,
      },
      set,
      get,
    );
    expect(handled2).toBe(true);
    const secondDoc = get().autopilotConstitutionByThread['h1:g_1'];
    expect(secondDoc?.saved).toBe(true);
    expect(secondDoc?.sha256).toBe('sha2');
    expect(secondDoc!.updatedAtMs).toBeGreaterThan(firstDoc!.updatedAtMs);
  });

  it('Wave 15C: triggerAutopilotWave guards free group/offline and dispatches runtime.triggerAutopilotWave', () => {
    const { slice, flashMock } = makeHarness({
      threads: [
        {
          id: 'h1:g_1', rawId: 'g_1', hostId: 'h1', type: 'group', name: '研发群',
          agentId: '', members: [], lead: '', workspace: '/repo', changes: 0, writer: null, typing: [], messages: [],
        },
        {
          id: 'h1:dm_1', rawId: 'dm_1', hostId: 'h1', type: 'dm', name: '单聊',
          agentId: 'h1:a1', members: [], lead: '', workspace: '/repo', changes: 0, writer: null, typing: [], messages: [],
        },
      ],
    });

    // Rejects non-free group without sending WS
    expect(slice.triggerAutopilotWave('h1:dm_1', { resetBreakers: true })).toBe(false);
    expect(wsSendMock).not.toHaveBeenCalled();

    // Immediate next wave with resetBreakers
    expect(slice.triggerAutopilotWave('h1:g_1', { resetBreakers: true })).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.triggerAutopilotWave', 'g_1', '', {
      threadId: 'g_1',
      resetBreakers: true,
      resetOnly: false,
    });

    // Reset breaker only
    expect(slice.triggerAutopilotWave('h1:g_1', { resetBreakers: true, resetOnly: true })).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.triggerAutopilotWave', 'g_1', '', {
      threadId: 'g_1',
      resetBreakers: true,
      resetOnly: true,
    });

    // Default options
    expect(slice.triggerAutopilotWave('h1:g_1')).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.triggerAutopilotWave', 'g_1', '', {
      threadId: 'g_1',
      resetBreakers: false,
      resetOnly: false,
    });

    // Offline guard returns false and flashes actionable recovery message
    wsSendMock.mockReturnValue(false);
    flashMock.mockReset();
    expect(slice.triggerAutopilotWave('h1:g_1', { resetBreakers: true })).toBe(false);
    expect(slice.triggerAutopilotWave('h1:g_1', { resetBreakers: true, resetOnly: true })).toBe(false);
    expect(flashMock).toHaveBeenCalledTimes(2);
  });

  it('Wave 15D: parseThreadAutopilot forwards lastSignals and previewAutopilotSignals guards free group/offline', () => {
    const parsed = parseThreadAutopilot({
      enabled: false,
      config: { maxWavesPerDay: 6, maxTurnsPerWave: 30, maxConsecutiveFailures: 2, cooldownSec: 60 },
      waveIndex: 1,
      wavesToday: 0,
      waveTurns: 0,
      lastSignalCount: 2,
      lastSignals: ['[critical] Broken test', '  Pending review  '],
    });
    expect(parsed?.lastSignalCount).toBe(2);
    expect(parsed?.lastSignals).toEqual(['[critical] Broken test', 'Pending review']);

    const { get, slice, flashMock } = makeHarness({
      threads: [
        {
          id: 'h1:g_1', rawId: 'g_1', hostId: 'h1', type: 'group', name: '研发群',
          agentId: '', members: [], lead: '', workspace: '/repo', changes: 0, writer: null, typing: [], messages: [],
        },
        {
          id: 'h1:dm_1', rawId: 'dm_1', hostId: 'h1', type: 'dm', name: '单聊',
          agentId: 'h1:a1', members: [], lead: '', workspace: '/repo', changes: 0, writer: null, typing: [], messages: [],
        },
      ],
    });

    // Rejects DM without sending WS
    expect(slice.previewAutopilotSignals('h1:dm_1')).toBe(false);
    expect(wsSendMock).not.toHaveBeenCalled();

    // Dispatches runtime.previewAutopilotSignals for free group without optimistic wave state mutation
    expect(slice.previewAutopilotSignals('h1:g_1')).toBe(true);
    expect(wsSendMock).toHaveBeenLastCalledWith('runtime.previewAutopilotSignals', 'g_1', '', {
      threadId: 'g_1',
    });
    expect(get().threads[0].autopilot).toBeUndefined();

    // Offline guard returns false and flashes actionable recovery message
    wsSendMock.mockReturnValue(false);
    flashMock.mockReset();
    expect(slice.previewAutopilotSignals('h1:g_1')).toBe(false);
    expect(flashMock).toHaveBeenCalledTimes(1);
  });
});
