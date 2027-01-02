import type { ThreadAttentionInfo } from '@musedesk/core';
import { describe, expect, it } from 'vitest';
import {
  resolveAttentionBadgeMeta,
  resolveScopedMarkReadFlash,
  resolveUnreadBadgeToneClass,
} from './sidebarAttentionHelpers';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

const makeInfo = (overrides: Partial<ThreadAttentionInfo> = {}): ThreadAttentionInfo => ({
  threadId: 't1',
  threadType: 'group',
  workspaceId: '__general__',
  tier: 3,
  kind: 'none',
  urgentRed: false,
  tier1Count: 0,
  unreadCount: 0,
  firstUnreadMessageIndex: -1,
  firstUnreadMessageId: null,
  lastActivityTs: 1,
  latestSenderId: '',
  ...overrides,
});

describe('sidebarAttentionHelpers (pure Node)', () => {
  it('resolves attention badge metadata across all kinds, active states, and urgency tones', () => {
    expect(resolveAttentionBadgeMeta(undefined, false, zh)).toBeNull();
    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'none' }), false, zh)).toBeNull();
    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'unread' }), false, zh)).toBeNull();

    const replyInactive = resolveAttentionBadgeMeta(makeInfo({ kind: 'reply_needed' }), false, zh);
    expect(replyInactive).toEqual({
      kind: 'reply_needed',
      label: '等你回复',
      variant: 'reply',
      className: 'text-[var(--accent)] dark:text-[#60a5fa]',
    });
    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'reply_needed' }), true, en)).toMatchObject({
      label: 'Reply',
      className: 'text-white/95',
    });

    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'approval', urgentRed: true }), false, zh)).toMatchObject({
      label: '待确认',
      variant: 'pill',
      className: expect.stringContaining('#fee2e2'),
    });
    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'approval', urgentRed: true }), true, en)).toMatchObject({
      label: 'Approve',
      className: 'bg-white/95 text-[#991b1b]',
    });
    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'workflow_gate', urgentRed: false }), false, zh)).toMatchObject({
      label: '等你拍板',
      className: expect.stringContaining('#fef3c7'),
    });
    expect(resolveAttentionBadgeMeta(makeInfo({ kind: 'relay_paused', urgentRed: false }), true, en)).toMatchObject({
      label: 'Paused',
      className: 'bg-white/95 text-[#92400e]',
    });
  });

  it('resolves unread badge tone classes across all 3 tiers and active/inactive states', () => {
    expect(resolveUnreadBadgeToneClass(1, true)).toBe('bg-white text-[#d92d20]');
    expect(resolveUnreadBadgeToneClass(2, true)).toContain('text-[var(--accent)]');
    expect(resolveUnreadBadgeToneClass(3, true)).toBe('bg-white/25 text-white');
    expect(resolveUnreadBadgeToneClass(1, false)).toContain('bg-[#d92d20]');
    expect(resolveUnreadBadgeToneClass(2, false)).toContain('bg-[var(--accent)]');
    expect(resolveUnreadBadgeToneClass(4, false)).toContain('bg-[#e5e7eb]');
  });

  it('resolves scoped mark-read flash copy for tier1 and non-tier1 lists', () => {
    expect(resolveScopedMarkReadFlash(true, zh)).toContain('待确认和拍板项已保留');
    expect(resolveScopedMarkReadFlash(false, zh)).toBe('已清除当前列表未读');
    expect(resolveScopedMarkReadFlash(true, en)).toContain('pending approvals');
    expect(resolveScopedMarkReadFlash(false, en)).toBe('Cleared unread in this list');
  });
});
