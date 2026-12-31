import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { parseLiveTurnWorkLog } from '@/stores/slices/wsHostStateThreads';

function createHarness(initial: Partial<WorkspaceStore> = {}) {
  const flash = vi.fn();
  const fetchThreadMessages = vi.fn();
  let state = {
    user: { id: 'u1' },
    hosts: [
      {
        id: 'h1',
        name: 'Mac mini',
        kind: 'mac',
        os: 'macOS',
        arch: 'arm64',
        status: 'online',
        engines: {},
        usage: {},
      },
    ],
    activeHostId: 'h1',
    activeThreadId: 'h1:t1',
    pendingSelectThreadId: null,
    agents: [],
    threads: [],
    workspaces: [],
    selectedWorkspaceId: 'all',
    skills: [],
    sharedDocs: [],
    queuedMessages: {},
    threadMemories: {},
    pendingDraftsByHost: {},
    runtimeRecoveryByThread: {},
    readState: {},
    readStateHydratedHostKey: '',
    threadLoadingOlderById: {},
    threadLoadingNewerById: {},
    flash,
    fetchThreadMessages,
    ...initial,
  } as unknown as WorkspaceStore;

  const set: StoreSet = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  const get: StoreGet = () => state;
  return { get, set, flash, fetchThreadMessages };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 7Y: wsDispatchHostState decomposition & 4 dead legacy files purge', () => {
  it('preserves non-streaming cached messages and flashes notice during emergency_light sync', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockImplementation(() => true);
    const { get, set, flash } = createHarness({
      threads: [
        {
          id: 'h1:t1',
          rawId: 't1',
          hostId: 'h1',
          type: 'group',
          name: 'Delivery',
          agentId: '',
          members: ['h1:a1'],
          lead: 'h1:a1',
          workspace: '~/work',
          changes: 0,
          writer: null,
          typing: [],
          hasMoreBefore: true,
          messages: [
            { id: 'm1', dbId: 10, from: 'user', text: 'Cached message' },
            { id: 'live_old', from: 'h1:a1', text: 'partial', streaming: true },
          ],
        },
      ],
    });

    handleHostStateEnvelope(
      'h1',
      {
        syncMode: 'emergency_light',
        syncNotice: 'Lightweight keepalive active',
        agents: [{ id: 'a1', name: 'Lead', role: 'Dev', engine: 'claude', status: 'idle' }],
        threads: [{ id: 't1', type: 'group', name: 'Delivery', members: ['a1'], leadAgentId: 'a1', messages: [] }],
      },
      set,
      get,
    );

    const synced = get().threads.find((t) => t.id === 'h1:t1');
    expect(synced?.messages).toHaveLength(1);
    expect(synced?.messages[0].text).toBe('Cached message');
    expect(synced?.hasMoreBefore).toBe(true);
    expect(flash).toHaveBeenCalledWith('Lightweight keepalive active');
    expect(sendSpy).toHaveBeenCalledWith('agent.genesis.status', '', '', {});
  });

  it('safely degrades malformed liveTurn.steps JSON while parsing valid steps arrays', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockImplementation(() => true);
    expect(parseLiveTurnWorkLog('[{malformed json')).toBeUndefined();
    expect(parseLiveTurnWorkLog('not-an-array')).toBeUndefined();
    const valid = parseLiveTurnWorkLog(JSON.stringify([{ id: 's1', name: 'grep', summary: 'scan', status: 'done', ts: 123 }]));
    expect(valid).toHaveLength(1);
    expect(valid?.[0].name).toBe('grep');

    const { get, set } = createHarness();
    handleHostStateEnvelope(
      'h1',
      {
        agents: [{ id: 'a1', name: 'Lead', role: 'Dev', engine: 'codex', status: 'working' }],
        threads: [{ id: 't1', type: 'dm', agentId: 'a1', messages: [] }],
        activeTurns: [{ threadId: 't1', agentId: 'a1', engine: 'codex', text: 'Working…', steps: '[{broken' }],
      },
      set,
      get,
    );

    const t1 = get().threads.find((t) => t.id === 'h1:t1');
    expect(t1?.typing).toEqual(['h1:a1']);
    expect(t1?.messages[0]?.streaming).toBe(true);
    expect(t1?.messages[0]?.workLog).toBeUndefined();
    expect(sendSpy).toHaveBeenCalled();
  });

  it('deduplicates pending activeAdminPermissions by reqId and marks previously pending plans approved when receipts arrive', () => {
    vi.spyOn(hostWS, 'send').mockImplementation(() => true);
    const { get, set } = createHarness({
      threads: [
        {
          id: 'h1:t1',
          rawId: 't1',
          hostId: 'h1',
          type: 'dm',
          name: 'Admin',
          agentId: 'h1:a1',
          members: [],
          lead: '',
          workspace: '~/work',
          changes: 0,
          writer: null,
          typing: [],
          messages: [
            {
              id: 'perm_sync_req_done',
              from: 'h1:a1',
              text: '',
              approval: { reqId: 'req_done', kind: 'platform_admin_plan', cmd: 'Create team', done: false },
              ts: Date.now(),
            },
          ],
        },
      ],
    });

    handleHostStateEnvelope(
      'h1',
      {
        agents: [{ id: 'a1', name: 'Admin', role: 'Platform Admin', engine: 'claude', status: 'idle', isPlatformAdmin: true }],
        threads: [
          {
            id: 't1',
            type: 'dm',
            agentId: 'a1',
            messages: [
              {
                id: 21,
                from: 'a1',
                text: 'Done',
                adminReceipts: [{ id: 'ar_1', auditId: 'aud_1', requestId: 'req_done', status: 'applied', summary: 'Executed' }],
              },
            ],
          },
        ],
        activeAdminPermissions: [
          { requestId: 'req_pending', threadId: 't1', agentId: 'a1', summary: 'Create group' },
          { requestId: 'req_pending', threadId: 't1', agentId: 'a1', summary: 'Duplicate should be ignored' },
        ],
      },
      set,
      get,
    );

    const msgs = get().threads.find((t) => t.id === 'h1:t1')?.messages ?? [];
    const pendingMatches = msgs.filter((m) => m.approval?.reqId === 'req_pending');
    expect(pendingMatches).toHaveLength(1);
    const completedPlan = msgs.find((m) => m.approval?.reqId === 'req_done');
    expect(completedPlan?.approval?.done).toBe(true);
    expect(completedPlan?.approval?.decision).toBe('approved');
  });

  it('sends ONLY engines.list (never agent.genesis.status) for isolated_tenant member hosts', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockImplementation(() => true);
    const { get, set } = createHarness();

    handleHostStateEnvelope(
      'h1',
      {
        accessRole: 'member',
        accessMode: 'isolated_tenant',
        tenantId: 'tenant_alice',
        agents: [],
        threads: [],
      },
      set,
      get,
    );

    const host = get().hosts.find((h) => h.id === 'h1');
    expect(host?.accessRole).toBe('member');
    expect(host?.accessMode).toBe('isolated_tenant');
    expect(host?.tenantId).toBe('tenant_alice');
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith('engines.list', '', '', {});
  });

  it('confirms all 4 zero-reference legacy landing dead files have been permanently removed', () => {
    const srcDir = path.resolve(__dirname, '../..');
    for (const relPath of [
      'lib/landingContent.ts',
      'components/landing/FeatureDeckScene.tsx',
      'components/landing/MemoryStackScene.tsx',
      'components/landing/DeviceMorphScene.tsx',
    ]) {
      expect(fs.existsSync(path.join(srcDir, relPath))).toBe(false);
    }
  });
});
