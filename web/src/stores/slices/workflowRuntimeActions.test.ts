import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { createWorkflowRuntimeActions } from '@/stores/slices/workflowRuntimeActions';
import type { Thread } from '@/types/musedesk';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;

function makeThread(overrides: Partial<Thread>): Thread {
  const id = overrides.id ?? 'h1:g1';
  return {
    id,
    rawId: overrides.rawId ?? 'g1',
    hostId: 'h1',
    type: 'group',
    name: 'Group',
    agentId: '',
    members: ['h1:a1', 'h1:a2'],
    lead: 'h1:a1',
    workspace: '/tmp/ws',
    changes: 0,
    writer: null,
    typing: [],
    messages: [],
    runMode: 'discussion',
    runStatus: 'stalled',
    runPausedReason: 'timeout',
    ...overrides,
  };
}

function makeHarness(threads: Thread[]) {
  const flash = vi.fn();
  const state = {
    threads,
    runtimeRecoveryByThread: { 'h1:g1': { threadId: 'h1:g1', status: 'stalled', reason: 'timeout' } },
    flash,
  } as unknown as WorkspaceStore;

  const get: StoreGet = () => state;
  const set: StoreSet = (partial) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    Object.assign(state, patch);
  };
  const actions = createWorkflowRuntimeActions(set, get);
  return { state, actions, flash };
}

afterEach(() => {
  vi.restoreAllMocks();
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('workflowRuntimeActions (pure Node)', () => {
  it('rejects DM and workflow groups in setGroupRelayLimit and switchGroupToExecutionAndContinue', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const dm = makeThread({ id: 'h1:dm1', rawId: 'dm1', type: 'dm', agentId: 'h1:a1' });
    const wfGroup = makeThread({
      id: 'h1:wf1',
      rawId: 'wf1',
      workflow: { gateMode: 'checkpoint', status: 'running', currentStepIndex: 0, maxBounces: 2, activeRound: 1, updatedAt: 1, steps: [] },
    });
    const { actions } = makeHarness([dm, wfGroup]);

    actions.setGroupRelayLimit('h1:dm1', 15);
    actions.setGroupRelayLimit('h1:wf1', 15);
    expect(actions.switchGroupToExecutionAndContinue('h1:dm1')).toBe(false);
    expect(actions.switchGroupToExecutionAndContinue('h1:wf1')).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('enforces two-step WS semantics in switchGroupToExecutionAndContinue', () => {
    useI18nStore.setState({ locale: 'zh-CN' });

    // Step 1 offline -> returns false, never sends step 2
    const sendFail1 = vi.spyOn(hostWS, 'send').mockReturnValue(false);
    const h1 = makeHarness([makeThread({ id: 'h1:g1', rawId: 'g1' })]);
    expect(h1.actions.switchGroupToExecutionAndContinue('h1:g1')).toBe(false);
    expect(sendFail1).toHaveBeenCalledTimes(1);
    expect(h1.state.threads[0].runMode).toBe('discussion');
    sendFail1.mockRestore();

    // Step 1 ok, step 2 fail -> preserves runMode='execution' and flashes reconnect warning
    const sendFail2 = vi.spyOn(hostWS, 'send').mockReturnValueOnce(true).mockReturnValueOnce(false);
    const h2 = makeHarness([makeThread({ id: 'h1:g1', rawId: 'g1' })]);
    expect(h2.actions.switchGroupToExecutionAndContinue('h1:g1')).toBe(false);
    expect(sendFail2).toHaveBeenCalledTimes(2);
    expect(h2.state.threads[0].runMode).toBe('execution');
    expect(h2.flash).toHaveBeenCalledWith(expect.stringContaining('已切换为持续执行模式'));
  });

  it('resets thread stall and recovery state on clearRuntimeStall, and preserves recovery on offline sendRuntimeResume', () => {
    const sendOffline = vi.spyOn(hostWS, 'send').mockReturnValue(false);
    const h1 = makeHarness([makeThread({ id: 'h1:g1', rawId: 'g1' })]);
    expect(h1.actions.sendRuntimeResume('h1:g1', 'continue')).toBe(false);
    expect(h1.state.runtimeRecoveryByThread['h1:g1']).toBeTruthy();
    sendOffline.mockRestore();

    vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const h2 = makeHarness([makeThread({ id: 'h1:g1', rawId: 'g1' })]);
    expect(h2.actions.clearRuntimeStall('h1:g1')).toBe(true);
    expect(h2.state.threads[0].runStatus).toBe('idle');
    expect(h2.state.threads[0].runPausedReason).toBe('');
    expect(h2.state.runtimeRecoveryByThread['h1:g1']).toBeNull();
  });
});
