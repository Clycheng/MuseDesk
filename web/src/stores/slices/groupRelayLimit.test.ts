import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { createWorkflowsSlice } from '@/stores/slices/workflows';
import { handleEntityAndWorkspaceEnvelope } from '@/stores/slices/wsDispatchWorkspace';
import type { Thread } from '@/types/musedesk';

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

function makeGroupThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 'h1:g_1',
    rawId: 'g_1',
    hostId: 'h1',
    type: 'group',
    name: '研发群',
    agentId: '',
    members: ['h1:a1', 'h1:a2'],
    lead: 'h1:a1',
    workspace: '/tmp/proj',
    changes: 0,
    writer: null,
    messages: [],
    typing: [],
    runMode: 'discussion',
    ...overrides,
  };
}

describe('group relay limit unlimited (-1) & 30-turn wiring', () => {
  beforeEach(() => {
    wsSendMock.mockReset();
    wsSendMock.mockReturnValue(true);
  });

  it('updates thread relayMaxTurns to -1 and 30 via wsDispatchWorkspace', () => {
    let state = {
      threads: [makeGroupThread()],
      activeThreadId: 'h1:g_1',
      activeHostId: 'h1',
    } as unknown as WorkspaceStore;
    const set: StoreSet = (partial) => {
      const next = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...next };
    };
    const get: StoreGet = () => state;

    const handledUnlimited = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'group.relayLimit.updated', threadId: 'g_1', body: { threadId: 'g_1', relayMaxTurns: -1 } },
      'h1',
      { threadId: 'g_1', relayMaxTurns: -1 },
      set,
      get,
    );
    expect(handledUnlimited).toBe(true);
    expect(state.threads[0]?.relayMaxTurns).toBe(-1);

    const handled30 = handleEntityAndWorkspaceEnvelope(
      { v: 1, type: 'group.relayLimit.updated', threadId: 'g_1', body: { threadId: 'g_1', relayMaxTurns: 30 } },
      'h1',
      { threadId: 'g_1', relayMaxTurns: 30 },
      set,
      get,
    );
    expect(handled30).toBe(true);
    expect(state.threads[0]?.relayMaxTurns).toBe(30);
  });

  it('optimistically accepts -1 (unlimited) and 30 in setGroupRelayLimit when online', () => {
    const flashes: string[] = [];
    let state = {
      threads: [makeGroupThread()],
      flash: (msg: string) => flashes.push(msg),
    } as unknown as WorkspaceStore;
    const set: StoreSet = (partial) => {
      const next = typeof partial === 'function' ? partial(state) : partial;
      state = { ...state, ...next };
    };
    const get: StoreGet = () => state;
    const slice = createWorkflowsSlice(set, get);

    slice.setGroupRelayLimit('h1:g_1', -1);
    expect(state.threads[0]?.relayMaxTurns).toBe(-1);
    expect(wsSendMock).toHaveBeenCalledWith('group.setRelayLimit', 'g_1', '', {
      threadId: 'g_1',
      maxTurns: -1,
    });
    expect(flashes[0]).toContain('不按轮暂停');

    slice.setGroupRelayLimit('h1:g_1', 30);
    expect(state.threads[0]?.relayMaxTurns).toBe(30);
    expect(wsSendMock).toHaveBeenCalledWith('group.setRelayLimit', 'g_1', '', {
      threadId: 'g_1',
      maxTurns: 30,
    });
  });
});
