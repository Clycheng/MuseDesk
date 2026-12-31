import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { handleEntityAndWorkspaceEnvelope } from '@/stores/slices/wsDispatchWorkspace';
import type { WsEnvelope } from '@/types/musedesk';

function createHarness(initial: Partial<WorkspaceStore> = {}) {
  const flash = vi.fn();
  const fetchThreadMemory = vi.fn();
  const markThreadRead = vi.fn();
  const requestJumpToThread = vi.fn();
  let state = {
    activeHostId: 'h1',
    activeThreadId: 'h1:t1',
    selectedWorkspaceId: 'ws_old',
    creatingAgent: true,
    creatingGroup: true,
    createGroupError: null,
    notifyLevel: 'mute',
    diff: { loading: true, branch: '', changedFiles: [], diffText: '' },
    workspaces: [{ id: 'ws_old', name: 'Old', rootPath: '~/old' }],
    agents: [
      { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: 'Alice', role: 'Dev', engine: 'Claude', grad: 0, workspace: '~/old', status: 'idle' },
    ],
    threads: [
      {
        id: 'h1:t1', rawId: 't1', hostId: 'h1', type: 'dm', name: 'Alice', agentId: 'h1:a1', members: [], lead: '',
        workspace: '~/old', changes: 3, writer: null, typing: ['h1:a1'],
        messages: [{ id: 'm1', from: 'h1:a1', text: 'Working', ts: 1000 }],
      },
      {
        id: 'h1:g1', rawId: 'g1', hostId: 'h1', type: 'group', name: 'Core', agentId: '', members: ['h1:a1'], lead: 'h1:a1',
        workspace: '~/old', changes: 2, writer: null, typing: [], messages: [{ id: 'gm1', from: 'h1:a1', text: 'Step 1', ts: 2000 }],
      },
    ],
    threadMemories: {},
    hostDiagnosticsByHostId: {},
    flash,
    fetchThreadMemory,
    markThreadRead,
    requestJumpToThread,
    ...initial,
  } as unknown as WorkspaceStore;

  const set: StoreSet = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  const get: StoreGet = () => state;
  return { get, set, flash, fetchThreadMemory };
}

function env(type: string, extra: Partial<WsEnvelope> = {}): WsEnvelope {
  return { type, ...extra } as WsEnvelope;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 8A: wsDispatchWorkspace & wsDispatchEntityEvents', () => {
  it('handles all 6 workspace.* events with accurate diff, commit, selection reconciliation, create, and copyStyle feedback', () => {
    const { get, set, flash } = createHarness();

    expect(
      handleEntityAndWorkspaceEnvelope(
        env('workspace.diff.result', { threadId: 't1' }),
        'h1',
        { diff: { branch: 'feat/x', changedFiles: ['a.ts'], diffText: '+ok' } },
        set,
        get,
      ),
    ).toBe(true);
    expect(get().diff).toEqual({ loading: false, threadId: 'h1:t1', branch: 'feat/x', changedFiles: ['a.ts'], diffText: '+ok' });

    expect(handleEntityAndWorkspaceEnvelope(env('workspace.commit.result'), 'h1', { ok: true }, set, get)).toBe(true);
    expect(get().threads.find((t) => t.id === 'h1:t1')?.changes).toBe(0);
    expect(flash).toHaveBeenCalledWith('代码已在主机提交');

    expect(
      handleEntityAndWorkspaceEnvelope(
        env('workspaces.updated'),
        'h1',
        { workspaces: [{ id: 'ws_new', name: 'New', rootPath: '~/new' }] },
        set,
        get,
      ),
    ).toBe(true);
    expect(get().workspaces.map((w) => w.id)).toEqual(['ws_new']);
    expect(get().selectedWorkspaceId).toBe('all');

    expect(handleEntityAndWorkspaceEnvelope(env('workspace.updateConfig.result'), 'h1', { ok: true }, set, get)).toBe(true);
    expect(flash).toHaveBeenCalledWith('已保存空间隔离与身份设置');

    expect(
      handleEntityAndWorkspaceEnvelope(
        env('workspace.create.result'),
        'h1',
        { ok: true, copiedStyle: 2, workspace: { id: 'ws_created', name: 'Isolated', rootPath: '~/iso' } },
        set,
        get,
      ),
    ).toBe(true);
    expect(get().workspaces.some((w) => w.id === 'ws_created')).toBe(true);
    expect(flash).toHaveBeenCalledWith('已创建隔离空间，并单向复制 2 条沟通风格规则');

    expect(handleEntityAndWorkspaceEnvelope(env('workspace.copyStyle.result'), 'h1', { ok: true, copied: 3 }, set, get)).toBe(true);
    expect(flash).toHaveBeenCalledWith('已单向复制 3 条沟通风格规则快照（与原空间零联动）');
  });

  it('handles entity lifecycle events (thread.cleared, agent.updated, diagnostics, group.deleted, workflow.updated) and returns false for unknown events', () => {
    const { get, set, fetchThreadMemory } = createHarness({ activeThreadId: 'h1:g1' });

    expect(handleEntityAndWorkspaceEnvelope(env('thread.cleared', { threadId: 't1' }), 'h1', {}, set, get)).toBe(true);
    expect(get().threads.find((t) => t.id === 'h1:t1')?.messages).toHaveLength(1);
    expect(fetchThreadMemory).toHaveBeenCalledWith('h1:t1');

    expect(
      handleEntityAndWorkspaceEnvelope(
        env('agent.updated'),
        'h1',
        { agent: { id: 'a1', name: 'Alice Pro', role: 'Architect', engine: 'codex', workspacePath: '~/pro' } },
        set,
        get,
      ),
    ).toBe(true);
    expect(get().agents[0].name).toBe('Alice Pro');
    expect(get().agents[0].engine).toBe('Codex');
    expect(get().threads.find((t) => t.id === 'h1:t1')?.name).toBe('Alice Pro');

    expect(
      handleEntityAndWorkspaceEnvelope(env('host.diagnostics.result'), 'h1', { ok: false, error: 'probe_timeout' }, set, get),
    ).toBe(true);
    expect(get().hostDiagnosticsByHostId.h1?.status).toBe('error');
    expect(get().hostDiagnosticsByHostId.h1?.error).toBe('probe_timeout');

    expect(
      handleEntityAndWorkspaceEnvelope(env('group.create.failed'), 'h1', { error: 'Member offline' }, set, get),
    ).toBe(true);
    expect(get().creatingGroup).toBe(false);
    expect(get().createGroupError).toBe('Member offline');

    expect(handleEntityAndWorkspaceEnvelope(env('group.deleted', { threadId: 'g1' }), 'h1', {}, set, get)).toBe(true);
    expect(get().threads.some((t) => t.id === 'h1:g1')).toBe(false);
    expect(get().activeThreadId).toBe('h1:t1');

    expect(handleEntityAndWorkspaceEnvelope(env('unhandled.custom.event'), 'h1', {}, set, get)).toBe(false);
  });
});
