import { describe, expect, it } from 'vitest';
import { resolveRuntimeRecoveryBannerMode } from '@/components/RuntimeRecoveryBanner';
import { resolveThreadRunStatusMeta } from '@/components/ThreadRunStatusBadge';

describe('RuntimeRecoveryBanner mutual exclusion & recovery/awaiting_user modes', () => {
  it('suppresses RuntimeRecoveryBanner when Workflow blocked/waiting_approval or Checkpoint card owns the state', () => {
    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'stalled',
        hasSideEffect: false,
        recoveryCard: null,
        hasDedicatedWorkflowCard: true,
      }),
    ).toBe('none');

    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'awaiting_approval',
        hasSideEffect: false,
        recoveryCard: null,
        hasDedicatedWorkflowCard: true,
      }),
    ).toBe('none');

    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'awaiting_approval',
        hasSideEffect: false,
        recoveryCard: null,
        hasDedicatedCheckpointCard: true,
      }),
    ).toBe('none');
  });

  it('shows crash recovery mode after page refresh when host.state carries awaiting_approval + hasSideEffect with recoveryCard=null', () => {
    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'awaiting_approval',
        hasSideEffect: true,
        recoveryCard: null,
      }),
    ).toBe('recovery');

    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'awaiting_approval',
        hasSideEffect: true,
        recoveryCard: null,
        hasDedicatedCheckpointCard: true,
      }),
    ).toBe('recovery');
  });

  it('shows awaiting_user mode (not crash recovery) for normal TURN_END await_user without side effects', () => {
    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'awaiting_approval',
        hasSideEffect: false,
        recoveryCard: null,
      }),
    ).toBe('awaiting_user');
  });

  it('shows stalled mode when thread is stalled without a dedicated workflow blocked card', () => {
    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'stalled',
        hasSideEffect: false,
        recoveryCard: null,
      }),
    ).toBe('stalled');
  });

  it('returns none for idle/running/completed/user_stopped without recoveryCard', () => {
    for (const status of ['idle', 'running', 'completed', 'user_stopped'] as const) {
      expect(resolveRuntimeRecoveryBannerMode({ status, recoveryCard: null })).toBe('none');
    }
  });
});

describe('ThreadRunStatusBadge status mapping', () => {
  it('maps all non-idle ThreadRunStatus values and hides idle/undefined', () => {
    expect(resolveThreadRunStatusMeta(undefined)).toBeNull();
    expect(resolveThreadRunStatusMeta('idle')).toBeNull();
    expect(resolveThreadRunStatusMeta('running')?.labelZh).toBe('运行中');
    expect(resolveThreadRunStatusMeta('awaiting_approval')?.labelZh).toBe('等你拍板');
    expect(resolveThreadRunStatusMeta('stalled')?.labelZh).toBe('已卡住');
    expect(resolveThreadRunStatusMeta('user_stopped')?.labelZh).toBe('已手停');
    expect(resolveThreadRunStatusMeta('completed')?.labelZh).toBe('已交付');
  });
});
