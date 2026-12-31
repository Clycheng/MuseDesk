import { beforeEach, describe, expect, it, vi } from 'vitest';
import { streamingMsgId } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { handleAgentEventEnvelope } from '@/stores/slices/wsDispatchAgentEvent';
import { resolvePermissionKind } from '@/stores/slices/wsDispatchAgentPermission';
import type { Agent, Thread, WsEnvelope } from '@/types/musedesk';

function makeHarness(agentStatus: Agent['status'] = 'working') {
  const agent: Agent = {
    id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '前端', role: 'Web',
    engine: 'Codex', grad: 1, status: agentStatus, workspace: '/tmp/ws', permissionMode: 'ask',
  };
  const thread: Thread = {
    id: 'h1:th1', rawId: 'th1', hostId: 'h1', type: 'dm', name: 'DM', agentId: 'h1:a1',
    members: [], lead: '', workspace: '/tmp/ws', changes: 0, writer: null, typing: ['h1:a1'], messages: [],
  };
  const state = {
    agents: [agent],
    threads: [thread],
    activeThreadId: 'other',
    attachmentCache: {},
    notifyLevel: 'mute',
    markThreadRead: vi.fn(),
    requestJumpToThread: vi.fn(),
  } as unknown as WorkspaceStore;

  const get: StoreGet = () => state;
  const set: StoreSet = (partial) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    Object.assign(state, patch);
  };
  return { state, get, set };
}

function env(threadId = 'th1', agentId = 'a1'): WsEnvelope {
  return { v: 1, type: 'agent.event', threadId, agentId, body: {} };
}

beforeEach(() => {
  for (const k of Object.keys(streamingMsgId)) delete streamingMsgId[k];
});

describe('wsDispatchAgentEvent split leaves (pure Node)', () => {
  it('suppresses whitespace-only thought.delta ghost bubbles, dedupes attachments, and merges tool workLog', () => {
    const { state, get, set } = makeHarness();

    handleAgentEventEnvelope(env(), 'h1', { kind: 'thought.delta', delta: '   \n\t ' }, set, get);
    expect(state.threads[0].messages).toHaveLength(0);

    handleAgentEventEnvelope(env(), 'h1', { kind: 'thought.delta', delta: '分析架构' }, set, get);
    expect(state.threads[0].messages).toHaveLength(1);
    expect(state.threads[0].messages[0].thought).toBe('分析架构');

    const att1 = { id: 'att_1', name: 'shot.png', mime: 'image/png', size: 120, previewUrl: 'data:image/png;base64,AA' };
    handleAgentEventEnvelope(env(), 'h1', { kind: 'attachment.added', attachments: [att1] }, set, get);
    handleAgentEventEnvelope(env(), 'h1', { kind: 'attachment.added', attachments: [att1] }, set, get);
    expect(state.threads[0].messages[0].attachments).toHaveLength(1);
    expect(state.attachmentCache.att_1).toBe(att1.previewUrl);

    handleAgentEventEnvelope(env(), 'h1', { kind: 'tool.started', callId: 'c1', name: 'run_cmd', summary: 'test' }, set, get);
    expect(state.threads[0].messages[0].workLog).toHaveLength(1);
    expect(state.threads[0].messages[0].workLog?.[0].status).toBe('running');

    handleAgentEventEnvelope(env(), 'h1', { kind: 'tool.completed', callId: 'c1', name: 'run_cmd', ok: false, summary: 'exit 1' }, set, get);
    expect(state.threads[0].messages[0].workLog).toHaveLength(1);
    expect(state.threads[0].messages[0].workLog?.[0].status).toBe('failed');
    expect(state.threads[0].messages[0].workLog?.[0].summary).toBe('exit 1');
  });

  it('resolves all 4 permissionKinds and updates agent status only from waiting on permission.resolved', () => {
    expect(resolvePermissionKind({ action: 'platform_admin_plan' })).toBe('platform_admin_plan');
    expect(resolvePermissionKind({ permissionKind: 'relay_handoff' })).toBe('relay_handoff');
    expect(resolvePermissionKind({ permissionKind: 'file_write' })).toBe('file_write');
    expect(resolvePermissionKind({ permissionKind: 'command' })).toBe('command');
    expect(resolvePermissionKind({ permissionKind: 'other' })).toBeUndefined();

    const { state, get, set } = makeHarness('working');
    handleAgentEventEnvelope(env(), 'h1', { kind: 'permission.requested', requestId: 'r1', permissionKind: 'command', command: 'rm -rf tmp' }, set, get);
    expect(state.agents[0].status).toBe('waiting');
    expect(state.threads[0].messages[0].approval?.reqId).toBe('r1');

    handleAgentEventEnvelope(env(), 'h1', { kind: 'permission.resolved', requestId: 'r1', decision: 'approved' }, set, get);
    expect(state.agents[0].status).toBe('working');
    expect(state.threads[0].messages[0].approval?.done).toBe(true);

    // interrupted from waiting -> idle
    handleAgentEventEnvelope(env(), 'h1', { kind: 'permission.requested', requestId: 'r2', permissionKind: 'file_write', command: 'write' }, set, get);
    expect(state.agents[0].status).toBe('waiting');
    handleAgentEventEnvelope(env(), 'h1', { kind: 'permission.resolved', requestId: 'r2', decision: 'interrupted' }, set, get);
    expect(state.agents[0].status).toBe('idle');

    // non-waiting agent must NOT be flipped to working by stale permission.resolved
    handleAgentEventEnvelope(env(), 'h1', { kind: 'permission.resolved', requestId: 'r2', decision: 'approved' }, set, get);
    expect(state.agents[0].status).toBe('idle');
  });
});
