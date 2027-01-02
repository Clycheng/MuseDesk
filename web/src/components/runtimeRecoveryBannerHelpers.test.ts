import { describe, expect, it } from 'vitest';
import type { RuntimeRecoveryCard } from '@/types/musedesk';
import {
  resolveRuntimeRecoveryActions,
  resolveRuntimeRecoveryBannerMode,
  resolveRuntimeRecoveryCopy,
  SUBMIT_LOCK_TIMEOUT_MS,
} from './runtimeRecoveryBannerHelpers';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

const SAMPLE_CARD: RuntimeRecoveryCard = {
  threadId: 't1',
  status: 'awaiting_approval',
  pausedReason: 'node restarted',
  hasSideEffect: true,
  actions: ['continue', 'stop'],
};

describe('runtimeRecoveryBannerHelpers (pure Node)', () => {
  it('resolves default and custom recovery actions across modes', () => {
    expect(resolveRuntimeRecoveryActions('recovery', null)).toEqual(['continue', 'skip', 'stop']);
    expect(resolveRuntimeRecoveryActions('awaiting_user', null)).toEqual(['continue', 'stop']);
    expect(resolveRuntimeRecoveryActions('stalled', undefined)).toEqual(['continue', 'stop']);
    expect(resolveRuntimeRecoveryActions('recovery', SAMPLE_CARD)).toEqual(['continue', 'stop']);
    expect(resolveRuntimeRecoveryActions('recovery', { ...SAMPLE_CARD, actions: [] })).toEqual([
      'continue',
      'skip',
      'stop',
    ]);
    expect(SUBMIT_LOCK_TIMEOUT_MS).toBe(6000);
  });

  it('resolves localized heading and badge copy for all 3 visible modes', () => {
    expect(resolveRuntimeRecoveryCopy('recovery', zh)).toEqual({
      headingText: '节点重启前有未完成任务，需你确认是否继续',
      badgeText: '断电恢复确认',
    });
    expect(resolveRuntimeRecoveryCopy('recovery', en)).toEqual({
      headingText: 'Interrupted task awaiting your confirmation to resume',
      badgeText: 'Recovery',
    });
    expect(resolveRuntimeRecoveryCopy('awaiting_user', zh).badgeText).toBe('等你拍板');
    expect(resolveRuntimeRecoveryCopy('awaiting_user', en).badgeText).toBe('Needs Review');
    expect(resolveRuntimeRecoveryCopy('stalled', zh).badgeText).toBe('已挂起');
    expect(resolveRuntimeRecoveryCopy('stalled', en).badgeText).toBe('Stalled');
  });

  it('gives recoveryCard priority over dedicated cards and handles status fallback', () => {
    expect(
      resolveRuntimeRecoveryBannerMode({
        status: 'idle',
        recoveryCard: SAMPLE_CARD,
        hasDedicatedWorkflowCard: true,
      }),
    ).toBe('recovery');
    expect(
      resolveRuntimeRecoveryBannerMode({
        status: undefined,
        recoveryCard: null,
        hasSideEffect: false,
      }),
    ).toBe('none');
  });
});
