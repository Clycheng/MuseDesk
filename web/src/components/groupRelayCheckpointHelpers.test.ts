import { describe, expect, it } from 'vitest';
import type { ChatMessage, RelayCheckpoint } from '@/types/musedesk';
import {
  deriveRelayCheckpointView,
  formatRelayPausedPillText,
  shouldHideTrailingRelayPausePill,
  SUBMIT_LOCK_TIMEOUT_MS,
} from './groupRelayCheckpointHelpers';

const makeCheckpoint = (overrides: Partial<RelayCheckpoint> = {}): RelayCheckpoint => ({
  status: 'paused',
  executedTurns: 6,
  roundLimit: 6,
  nextContinueBonus: 10,
  pausedAt: 1000,
  pendingAgentNames: [],
  summaryItems: [],
  ...overrides,
});

describe('groupRelayCheckpointHelpers (pure Node)', () => {
  it('hides trailing relay pause pill only when checkpoint is paused and message is last pause notice', () => {
    const pauseMsg: ChatMessage = { id: 'm1', from: 'system', text: 'paused', errorCode: 'relay_limit_reached', ts: 1 };
    const normalMsg: ChatMessage = { id: 'm2', from: 'system', text: 'hello', ts: 2 };

    expect(shouldHideTrailingRelayPausePill(pauseMsg, true, makeCheckpoint())).toBe(true);
    expect(shouldHideTrailingRelayPausePill(pauseMsg, false, makeCheckpoint())).toBe(false);
    expect(
      shouldHideTrailingRelayPausePill(pauseMsg, true, makeCheckpoint({ status: 'running' as RelayCheckpoint['status'] })),
    ).toBe(false);
    expect(shouldHideTrailingRelayPausePill(normalMsg, true, makeCheckpoint())).toBe(false);
    expect(shouldHideTrailingRelayPausePill(pauseMsg, true, null)).toBe(false);
  });

  it('normalizes relay paused pill text across zh-CN and en locales', () => {
    expect(formatRelayPausedPillText('raw backend notice', 'zh-CN')).toBe('群聊协作已达本段上限并暂停，等待确认');
    expect(formatRelayPausedPillText('', 'zh-CN')).toBe('群聊协作已达本段上限并暂停，等待确认');
    expect(formatRelayPausedPillText('中文提示', 'en')).toBe('Group auto-relay paused at the checkpoint limit.');
  });

  it('derives bonus fallback, 4-member truncation in zh/en, and caps summary items to 5', () => {
    const cp = makeCheckpoint({
      executedTurns: -3,
      nextContinueBonus: 0,
      pendingAgentNames: ['A', ' ', 'B', 'C', 'D', 'E', 'F'],
      summaryItems: Array.from({ length: 7 }, (_, i) => ({ agentId: `a${i}`, agentName: `N${i}`, excerpt: `E${i}` })),
    });
    const zh = deriveRelayCheckpointView(cp, true);
    expect(zh.bonus).toBe(10);
    expect(zh.executed).toBe(0);
    expect(zh.formattedNames).toBe('A、B、C、D 等 6 位');
    expect(zh.summaryItems).toHaveLength(5);

    const en = deriveRelayCheckpointView(cp, false);
    expect(en.formattedNames).toBe('A, B, C, D +2 more');

    const three = deriveRelayCheckpointView(makeCheckpoint({ pendingAgentNames: ['X', 'Y', 'Z'], nextContinueBonus: 15 }), false);
    expect(three.bonus).toBe(15);
    expect(three.formattedNames).toBe('X, Y, Z');
    expect(SUBMIT_LOCK_TIMEOUT_MS).toBe(6000);
  });
});
