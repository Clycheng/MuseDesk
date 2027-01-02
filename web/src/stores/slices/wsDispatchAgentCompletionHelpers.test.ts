import { describe, expect, it } from 'vitest';
import type { Agent, Host, Thread } from '@/types/musedesk';
import {
  applyPersistedMessageToThread,
  applyQuotaToHost,
  applyTurnCompletedToThread,
  resolveCloudErrorFlashMessage,
  resolveCompletionSenderName,
} from './wsDispatchAgentCompletionHelpers';

const AGENTS: Agent[] = [
  { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: '前端工程师', role: '前端', engine: 'Claude', status: 'working', grad: 0, workspace: '/code/app' },
  { id: 'h1:a2', rawId: 'a2', hostId: 'h1', name: '后端工程师', role: '后端', engine: 'Codex', status: 'idle', grad: 1, workspace: '/code/app' },
];

const makeThread = (messages: Thread['messages']): Thread => ({
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: '核心群',
  agentId: '',
  members: ['h1:a1', 'h1:a2'],
  lead: 'h1:a1',
  workspace: '/code/app',
  changes: 0,
  writer: '',
  typing: ['h1:a1', 'h1:a2'],
  messages,
});

describe('wsDispatchAgentCompletionHelpers pure reducers', () => {
  it('applies turn.completed stream close, running->done workLog, boolean needsUserAction, and scoped approval close', () => {
    const t = makeThread([
      {
        id: 'stream_1',
        from: 'h1:a1',
        text: 'done',
        streaming: true,
        ts: 0,
        workLog: [{ id: 'w1', name: 'Edit', summary: 'edit file', status: 'running', ts: 1 }],
      },
      { id: 'ap_a1_kept', from: 'h1:a1', text: 'plan', ts: 2, approval: { reqId: 'p1', cmd: 'plan', done: false, kind: 'platform_admin_plan', decision: 'approved' } },
      { id: 'ap_a1_unset', from: 'h1:a1', text: 'plan2', ts: 3, approval: { reqId: 'p2', cmd: 'plan', done: false, kind: 'platform_admin_plan' } },
      { id: 'ap_a2_other', from: 'h1:a2', text: 'other', ts: 4, approval: { reqId: 'p3', cmd: 'ls', done: false } },
    ]);

    const next = applyTurnCompletedToThread(t, {
      aid: 'h1:a1', finishedId: 'stream_1', isInterrupted: false, needsUserAction: true, now: 999,
    });
    expect(next.typing).toEqual(['h1:a2']);
    expect(next.messages[0]).toMatchObject({ streaming: false, ts: 999, needsUserAction: true });
    expect(next.messages[0].workLog?.[0].status).toBe('done');
    expect(next.messages[1].approval).toMatchObject({ done: true, decision: 'approved' });
    expect(next.messages[2].approval).toMatchObject({ done: true, decision: 'declined' });
    expect(next.messages[3].approval?.done).toBe(false);

    const interrupted = applyTurnCompletedToThread(t, {
      aid: 'h1:a1', finishedId: 'stream_1', isInterrupted: true, needsUserAction: 'invalid', now: 1000,
    });
    expect(interrupted.messages[0].needsUserAction).toBeUndefined();
    expect(interrupted.messages[0].interrupted).toBe(true);
    expect(interrupted.messages[0].workLog?.[0].status).toBe('failed');
    expect(interrupted.messages[2].approval?.decision).toBe('interrupted');
    expect(interrupted.messages[3].approval?.done).toBe(true);
  });

  it('backfills message.persisted dbId idempotently with stableId, skipping streaming/approval/persisted in reverse', () => {
    const t = makeThread([
      { id: 'old', from: 'h1:a1', text: 'first', ts: 10, dbId: 100 },
      { id: 'target', from: 'h1:a1', text: 'second', ts: 0 },
      { id: 'ap', from: 'h1:a1', text: 'perm', ts: 20, approval: { reqId: 'p1', cmd: 'bash', done: true } },
      { id: 'live', from: 'h1:a1', text: 'typing', streaming: true, ts: 30 },
    ]);

    const persisted = applyPersistedMessageToThread(t, { tid: 'h1:g1', aid: 'h1:a1', rawMsgId: 202, ts: 555 });
    expect(persisted.messages[1]).toMatchObject({ id: 'g1_db_202', dbId: 202, ts: 555 });

    const idempotent = applyPersistedMessageToThread(persisted, { tid: 'h1:g1', aid: 'h1:a1', rawMsgId: 202, ts: 999 });
    expect(idempotent).toBe(persisted);

    const tKeepTs = makeThread([{ id: 'local_1', from: 'h1:a1', text: 'has ts', ts: 77 }]);
    const keepTsOut = applyPersistedMessageToThread({ ...tKeepTs, rawId: '' }, { tid: 'h1:dm_9', aid: 'h1:a1', rawMsgId: 303, ts: 888 });
    expect(keepTsOut.messages[0]).toMatchObject({ id: 'dm_9_db_303', dbId: 303, ts: 77 });
  });

  it('resolves sender fallback, cloud error flash messages, and builtin vs custom host quota labels', () => {
    const t = makeThread([
      { id: 'm1', from: 'h1:a2', text: 'done', ts: 1 },
      { id: 'm2', from: 'system', text: 'notice', ts: 2 },
      { id: 'm3', from: 'user', text: 'ok', ts: 3 },
    ]);
    expect(resolveCompletionSenderName(t, AGENTS, 'h1:a1')).toBe('前端工程师');
    expect(resolveCompletionSenderName(t, AGENTS, '')).toBe('后端工程师');

    expect(resolveCloudErrorFlashMessage('cloud_seat_expired')).toContain('云端席位已到期');
    expect(resolveCloudErrorFlashMessage('cloud_quota_exhausted')).toContain('硬熔断上限');
    expect(resolveCloudErrorFlashMessage('cloud_quota_exhausted', '自定义提示')).toBe('自定义提示');
    expect(resolveCloudErrorFlashMessage('other_err')).toBeNull();

    const host: Host = { id: 'h1', name: 'Mac', os: 'darwin', arch: 'arm64', kind: 'mac', status: 'online', engines: {}, usage: {} };
    const usage = { plan: 'Pro', used: 12, reset: '2h', today: 3 };
    const builtinHost = applyQuotaToHost(host, 'Claude', { engine: 'claude', loggedIn: true }, usage, true);
    expect(builtinHost.engines.Claude?.account).toBe('已登录');
    const customHost = applyQuotaToHost(host, 'api-deepseek', { engine: 'api-deepseek', loggedIn: true }, usage, false);
    expect(customHost.engines['api-deepseek']?.account).toBe('就绪');
  });
});
