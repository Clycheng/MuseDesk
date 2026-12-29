import { beforeEach, describe, expect, it } from 'vitest';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { clearAllCompletionTimers, streamingMsgId } from '@/stores/slices/storeHelpers';
import type { Host } from '@/types/musedesk';

function makeHost(id = 'h1'): Host {
  return {
    id,
    name: 'Dev Mac',
    os: 'macOS',
    arch: 'arm64',
    kind: 'mac',
    status: 'online',
    usage: {},
    engines: {
      claude: { logged: true, installed: true, account: 'dev@example.com' },
      codex: { logged: true, installed: true, account: 'dev@example.com' },
    },
  };
}

describe('wsDispatch envelope handling', () => {
  beforeEach(() => {
    clearAllCompletionTimers();
    for (const k of Object.keys(streamingMsgId)) delete streamingMsgId[k];
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        value: {
          setTimeout: globalThis.setTimeout.bind(globalThis),
          clearTimeout: globalThis.clearTimeout.bind(globalThis),
          dispatchEvent: () => true,
        },
        configurable: true,
        writable: true,
      });
    }
    useWorkspaceStore.setState({
      hosts: [makeHost('h1')],
      activeHostId: 'h1',
      agents: [],
      threads: [],
      activeThreadId: null,
      workspaces: [],
      selectedWorkspaceId: 'all',
      queuedMessages: {},
      creatingGroup: false,
      createGroupError: null,
      flashText: null,
    });
  });

  const sendEnv = (env: { type: string; hostId?: string; threadId?: string; agentId?: string; body?: Record<string, unknown> }) =>
    useWorkspaceStore.getState().handleEnvelope({ v: 1, ...env });

  it('hydrates hosts, agents, threads, and workspaces on host.state', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        nodeVersion: '0.6.7',
        workspaces: [
          { id: 'ws_alpha', name: 'Alpha', rootPath: '/code/alpha', accentColor: '#2563EB' },
        ],
        agents: [
          {
            id: 'a1',
            name: 'Alice',
            role: 'Frontend',
            engine: 'claude',
            workspace: '/code/alpha',
            status: 'idle',
          },
        ],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: 'Alice',
            agentId: 'a1',
            members: ['a1'],
            workspace: '/code/alpha',
            workspaceId: 'ws_alpha',
            messages: [],
          },
        ],
      },
    });

    const state = useWorkspaceStore.getState();
    expect(state.agents).toHaveLength(1);
    expect(state.agents[0].id).toBe('h1:a1');
    expect(state.threads).toHaveLength(1);
    expect(state.threads[0].id).toBe('h1:dm-a1');
    expect(state.activeThreadId).toBe('h1:dm-a1');
    expect(state.workspaces[0].id).toBe('ws_alpha');
  });

  it('streams agent turn lifecycle: turn.started -> message.delta -> tool -> permission -> turn.completed', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [{ id: 'a1', name: 'Alice', role: 'Dev', engine: 'claude', workspace: '/tmp/app', status: 'idle' }],
        threads: [{ id: 'dm-a1', type: 'dm', name: 'Alice', agentId: 'a1', members: ['a1'], messages: [] }],
      },
    });

    const dispatch = sendEnv;

    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'turn.started', engine: 'claude' },
    });
    expect(useWorkspaceStore.getState().threads[0].typing).toContain('h1:a1');

    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'message.delta', delta: 'Hello ' },
    });
    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'message.delta', delta: 'world!' },
    });
    expect(useWorkspaceStore.getState().threads[0].messages[0].text).toBe('Hello world!');
    expect(useWorkspaceStore.getState().threads[0].messages[0].streaming).toBe(true);

    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'tool.started', callId: 'tc-1', name: 'ReadFile', summary: 'README.md' },
    });
    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'tool.completed', callId: 'tc-1', name: 'ReadFile', ok: true },
    });
    const workLog = useWorkspaceStore.getState().threads[0].messages[0].workLog ?? [];
    expect(workLog).toHaveLength(1);
    expect(workLog[0].status).toBe('done');

    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: {
        kind: 'permission.requested',
        requestId: 'perm-1',
        permissionKind: 'command',
        command: 'npm test',
        action: 'Run tests',
      },
    });
    expect(useWorkspaceStore.getState().threads[0].messages.some((m) => m.approval?.reqId === 'perm-1')).toBe(true);

    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'permission.resolved', requestId: 'perm-1', decision: 'approved' },
    });
    const resolvedMsg = useWorkspaceStore.getState().threads[0].messages.find((m) => m.approval?.reqId === 'perm-1');
    expect(resolvedMsg?.approval?.done).toBe(true);
    expect(resolvedMsg?.approval?.decision).toBe('approved');

    dispatch({
      type: 'agent.event',
      hostId: 'h1',
      threadId: 'dm-a1',
      agentId: 'a1',
      body: { kind: 'turn.completed' },
    });
    expect(useWorkspaceStore.getState().threads[0].typing).toEqual([]);
    expect(useWorkspaceStore.getState().threads[0].messages[0].streaming).toBe(false);
  });

  it('handles thread.queue.updated, thread.cleared, group.create.failed, and workspaces.updated', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [{ id: 'a1', name: 'Alice', role: 'Dev', engine: 'claude', workspace: '/tmp/app', status: 'idle' }],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: 'Alice',
            agentId: 'a1',
            members: ['a1'],
            messages: [{ id: 'm1', from: 'user', text: 'Hi', ts: 100 }],
          },
        ],
      },
    });

    const dispatch = sendEnv;

    dispatch({
      type: 'thread.queue.updated',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: {
        items: [{ id: 'q1', text: 'Next task', enqueuedAt: 200 }],
      },
    });
    expect(useWorkspaceStore.getState().queuedMessages['h1:dm-a1']).toHaveLength(1);

    useWorkspaceStore.setState({
      threadMemories: {
        'h1:dm-a1': {
          threadId: 'dm-a1',
          items: [
            {
              id: 'keep-1',
              threadId: 'dm-a1',
              slot: 'constraint',
              content: 'Keep locked',
              source: 'user_locked',
              locked: true,
              stale: false,
              status: 'active',
              createdAt: 1,
              updatedAt: 1,
            },
            {
              id: 'drop-1',
              threadId: 'dm-a1',
              slot: 'fact',
              content: 'Drop unlocked',
              source: 'auto_extracted',
              locked: false,
              stale: false,
              status: 'active',
              createdAt: 2,
              updatedAt: 2,
            },
          ],
          epochs: [],
          health: {
            threadId: 'dm-a1',
            contextTokens: 5000,
            contextWindow: 200_000,
            usedPercent: 45,
            estimated: true,
            epochNum: 1,
            autoHandoff: true,
            softThreshold: 70,
            hardThreshold: 78,
            lockedCount: 1,
            totalMemoryCount: 2,
            compactionRescues: 0,
            updatedAt: 1,
          },
        },
      },
    });
    dispatch({
      type: 'thread.cleared',
      hostId: 'h1',
      threadId: 'dm-a1',
      body: { threadId: 'dm-a1' },
    });
    expect(useWorkspaceStore.getState().threadMemories['h1:dm-a1']?.items.map((x) => x.id)).toEqual(['keep-1']);

    useWorkspaceStore.setState({ creatingGroup: true });
    dispatch({
      type: 'group.create.failed',
      hostId: 'h1',
      body: { error: 'Not enough members' },
    });
    expect(useWorkspaceStore.getState().creatingGroup).toBe(false);
    expect(useWorkspaceStore.getState().createGroupError).toBe('Not enough members');

    useWorkspaceStore.setState({ selectedWorkspaceId: 'ws_removed' });
    dispatch({
      type: 'workspaces.updated',
      hostId: 'h1',
      body: {
        workspaces: [{ id: 'ws_beta', name: 'Beta', rootPath: '/code/beta', accentColor: '#16A34A' }],
      },
    });
    expect(useWorkspaceStore.getState().workspaces.map((w) => w.id)).toEqual(['ws_beta']);
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe('all');
  });

  it('stably orders agents/threads and preserves deterministic grads regardless of host.state payload order', () => {
    const agentsA = [
      { id: 'a_zeta', name: 'MuseDesk前端工程师', role: 'Frontend', engine: 'claude', status: 'idle' },
      { id: 'a_alpha', name: 'MuseDesk 负责人', role: 'Lead', engine: 'codex', status: 'idle' },
      { id: 'a_mid', name: '顾言', role: 'PM', engine: 'antigravity', status: 'idle', profile: { grad: -5 } },
    ];
    const threadsA = [
      { id: 'g_02', type: 'group', name: '设计评审群', members: ['a_alpha', 'a_mid'], messages: [] },
      { id: 'dm-a_zeta', type: 'dm', name: 'MuseDesk前端工程师', agentId: 'a_zeta', members: ['a_zeta'], messages: [] },
      { id: 'g_01', type: 'group', name: 'MuseDesk项目', members: ['a_alpha', 'a_zeta'], messages: [] },
    ];

    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: { agents: agentsA, threads: threadsA },
    });
    const firstSnapshot = {
      agentIds: useWorkspaceStore.getState().agents.map((a) => a.id),
      agentGrads: useWorkspaceStore.getState().agents.map((a) => [a.rawId, a.grad]),
      threadIds: useWorkspaceStore.getState().threads.map((t) => t.id),
    };

    // Resend the exact same payload in reversed/shuffled order
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [agentsA[1], agentsA[2], agentsA[0]],
        threads: [threadsA[2], threadsA[0], threadsA[1]],
      },
    });
    const secondSnapshot = {
      agentIds: useWorkspaceStore.getState().agents.map((a) => a.id),
      agentGrads: useWorkspaceStore.getState().agents.map((a) => [a.rawId, a.grad]),
      threadIds: useWorkspaceStore.getState().threads.map((t) => t.id),
    };

    expect(firstSnapshot.agentIds).toEqual(['h1:a_alpha', 'h1:a_mid', 'h1:a_zeta']);
    expect(firstSnapshot.threadIds).toEqual(['h1:dm-a_zeta', 'h1:g_01', 'h1:g_02']);
    expect(secondSnapshot).toEqual(firstSnapshot);
    for (const [, grad] of secondSnapshot.agentGrads) {
      expect(typeof grad).toBe('number');
      expect(grad).toBeGreaterThanOrEqual(0);
      expect(grad).toBeLessThan(12);
    }
  });

  it('flashes banner and preserves errorCode on cloud_quota_exhausted and cloud_seat_expired events', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [{ id: 'a1', name: 'Alice', role: 'Analyst', engine: 'managed_api', status: 'busy' }],
        threads: [{ id: 'dm-a1', type: 'dm', name: 'Alice', agentId: 'a1', members: ['a1'], messages: [] }],
      },
    });
    for (const code of ['cloud_quota_exhausted', 'cloud_seat_expired'] as const) {
      sendEnv({
        type: 'agent.event',
        hostId: 'h1',
        threadId: 'dm-a1',
        agentId: 'a1',
        body: {
          agentId: 'a1',
          kind: 'error',
          code,
          message: `cloud-err:${code}`,
        },
      });
      const st = useWorkspaceStore.getState();
      const th = st.threads.find((t) => t.id === 'h1:dm-a1');
      const lastMsg = th?.messages[th.messages.length - 1];
      expect(lastMsg?.from).toBe('system');
      expect(lastMsg?.errorCode).toBe(code);
      expect(lastMsg?.text).toContain(`cloud-err:${code}`);
      expect(st.flashText).toContain(`cloud-err:${code}`);
    }
  });

  it('flashes Chinese diagnostic banner on envelope.oversized', () => {
    sendEnv({
      type: 'envelope.oversized',
      hostId: 'h1',
      body: {
        originalType: 'host.state',
        sizeBytes: 13 * 1024 * 1024,
        limitBytes: 12 * 1024 * 1024,
        message: 'blocked oversized frame',
      },
    });
    const flash = useWorkspaceStore.getState().flashText;
    expect(flash).toContain('单条同步数据过大');
    expect(flash).toContain('13.0 MB');
    expect(flash).toContain('防断连保护');
  });

  it('flashes deduped diagnostic notice on host.status offline with disconnectCode/disconnectReason', () => {
    // First bring host online to guarantee clean dedup state for h1.
    sendEnv({
      type: 'host.status',
      hostId: 'h1',
      body: { online: true },
    });
    useWorkspaceStore.setState({ flashText: null });

    sendEnv({
      type: 'host.status',
      hostId: 'h1',
      body: {
        online: false,
        disconnectCode: 'frame_too_large',
        disconnectReason: 'frame_limit_exceeded',
      },
    });
    expect(useWorkspaceStore.getState().hosts[0].status).toBe('offline');
    expect(useWorkspaceStore.getState().flashText).toContain('单条同步数据超过上限');

    // Repeat identical offline notice should be deduped and NOT flash again.
    useWorkspaceStore.setState({ flashText: null });
    sendEnv({
      type: 'host.status',
      hostId: 'h1',
      body: {
        online: false,
        disconnectCode: 'frame_too_large',
        disconnectReason: 'frame_limit_exceeded',
      },
    });
    expect(useWorkspaceStore.getState().flashText).toBeNull();

    // Reconnecting online resets dedup so a later disconnectReason flashes again.
    sendEnv({
      type: 'host.status',
      hostId: 'h1',
      body: { online: true },
    });
    useWorkspaceStore.setState({ flashText: null });
    sendEnv({
      type: 'host.status',
      hostId: 'h1',
      body: {
        online: false,
        disconnectReason: 'network_reset',
      },
    });
    expect(useWorkspaceStore.getState().flashText).toContain('network_reset');
  });

  it('flashes non-alarming notice on host.state emergency_light syncMode', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        syncMode: 'emergency_light',
        agents: [],
        threads: [],
      },
    });
    expect(useWorkspaceStore.getState().flashText).toBe('已进入轻量保活同步模式以防止断连');

    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        syncMode: 'emergency_light',
        syncNotice: '已进入轻量保活同步模式以防止断连（close_1009）',
        agents: [],
        threads: [],
      },
    });
    expect(useWorkspaceStore.getState().flashText).toBe('已进入轻量保活同步模式以防止断连（close_1009）');
  });

  it('preserves cached non-streaming thread messages when emergency_light host.state sends empty messages', () => {
    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        agents: [{ id: 'a1', name: '负责人', role: '全栈开发', engine: 'antigravity', status: 'idle' }],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: '负责人',
            agentIds: ['a1'],
            messages: [
              { from: 'user', text: '帮我查一下日志', ts: 1000 },
              { from: 'a1', text: '日志排查完毕，已定位根因。', ts: 2000 },
            ],
          },
        ],
      },
    });

    // Inject an in-flight streaming message and a completed platform_admin approval card to verify filtering & dedup.
    useWorkspaceStore.setState((s) => ({
      threads: s.threads.map((th) =>
        th.id === 'h1:dm-a1'
          ? {
              ...th,
              messages: [
                ...th.messages,
                {
                  id: 'perm_card_1',
                  from: 'h1:a1',
                  text: '审批卡',
                  ts: 2500,
                  approval: {
                    reqId: 'req_admin_1',
                    kind: 'platform_admin_plan',
                    cmd: 'platform_admin_plan',
                    action: 'platform_admin_plan',
                    summary: '测试审批卡',
                    done: true,
                    decision: 'approved',
                  },
                },
                { id: 'live_stream_1', from: 'h1:a1', text: '流式输出中...', streaming: true, ts: 3000 },
              ],
            }
          : th,
      ),
    }));

    sendEnv({
      type: 'host.state',
      hostId: 'h1',
      body: {
        syncMode: 'emergency_light',
        syncNotice: '已进入轻量保活同步模式以防止断连（close_1009）',
        agents: [{ id: 'a1', name: '负责人', role: '全栈开发', engine: 'antigravity', status: 'idle' }],
        threads: [
          {
            id: 'dm-a1',
            type: 'dm',
            name: '负责人',
            agentIds: ['a1'],
            historyTruncated: true,
            totalMessages: 2,
            messages: [],
          },
        ],
      },
    });

    const th = useWorkspaceStore.getState().threads.find((t) => t.id === 'h1:dm-a1');
    expect(th).toBeDefined();
    expect(th?.messages.map((m) => m.text)).toEqual(['帮我查一下日志', '日志排查完毕，已定位根因。', '审批卡']);
    expect(th?.messages.filter((m) => m.approval?.reqId === 'req_admin_1')).toHaveLength(1);
    expect(useWorkspaceStore.getState().flashText).toBe('已进入轻量保活同步模式以防止断连（close_1009）');
  });
});
