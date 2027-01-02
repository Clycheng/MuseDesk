import type { ThreadAttentionInfo } from '@musedesk/core';
import { describe, expect, it } from 'vitest';
import type { Agent, Thread } from '@/types/musedesk';
import {
  resolveSimpleDmSubtitle,
  resolveSimpleGroupPreview,
  resolveSimpleGroupPreviewClass,
} from './sidebarSimpleChatRowHelpers';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

const AGENT: Agent = {
  id: 'a1', rawId: 'a1', hostId: 'h1', name: 'Alice', role: 'Engineer', engine: 'claude',
  grad: 0, workspace: '/ws', status: 'working', profile: { summary: 'System architect' },
};

const BASE_THREAD: Thread = {
  id: 'g1', rawId: 'g1', hostId: 'h1', type: 'group', name: 'Core', agentId: 'a1',
  members: ['a1'], lead: 'a1', workspace: '/ws', changes: 0, writer: null, typing: [], messages: [],
};

const makeWorkflow = (status: 'waiting_approval' | 'blocked' | 'running' | 'completed') => ({
  id: 'wf1',
  name: 'Ship',
  status,
  gateMode: 'checkpoint' as const,
  currentStepIndex: 1,
  maxBounces: 3,
  activeRound: 1,
  updatedAt: 1,
  steps: [
    { stepId: 's1', title: 'Spec', agentId: 'a1', status: 'done' as const, bounceCount: 0, isReviewStep: false, deliverables: [] },
    { stepId: 's2', title: 'Dev', agentId: 'a1', status: 'running' as const, bounceCount: 0, isReviewStep: false, deliverables: [] },
  ],
});

describe('sidebarSimpleChatRowHelpers (pure Node)', () => {
  it('resolves group previews for all 4 workflow statuses, typing state, and fallback', () => {
    const byId = (id: string) => (id === 'a1' ? AGENT : undefined);
    expect(resolveSimpleGroupPreview({ ...BASE_THREAD, workflow: makeWorkflow('waiting_approval') }, () => '', byId, zh)).toBe('第 2 步已完成');
    expect(resolveSimpleGroupPreview({ ...BASE_THREAD, workflow: makeWorkflow('blocked') }, () => '', byId, en)).toBe('Review limit reached');
    expect(resolveSimpleGroupPreview({ ...BASE_THREAD, workflow: makeWorkflow('running') }, () => '', byId, zh)).toBe('第 2/2 步 · Alice处理中');
    expect(resolveSimpleGroupPreview({ ...BASE_THREAD, workflow: makeWorkflow('completed') }, () => '', byId, en)).toBe('Automated Group · 2 steps');
    expect(resolveSimpleGroupPreview({ ...BASE_THREAD, typing: ['a1'] }, () => '', byId, zh)).toBe('Alice 正在输入…');
    expect(resolveSimpleGroupPreview({ ...BASE_THREAD, typing: ['missing'] }, () => '', byId, en)).toBe('Member is typing…');
  });

  it('maps group preview tone classes for active and workflow states', () => {
    expect(resolveSimpleGroupPreviewClass(true, 'blocked')).toBe('text-white/85');
    expect(resolveSimpleGroupPreviewClass(false, 'waiting_approval')).toContain('text-amber-700');
    expect(resolveSimpleGroupPreviewClass(false, 'blocked')).toContain('text-red-700');
    expect(resolveSimpleGroupPreviewClass(false, 'running')).toContain('text-[var(--accent)]');
    expect(resolveSimpleGroupPreviewClass(false, undefined)).toBe('text-[var(--ink-2)]');
  });

  it('prioritizes Tier-1 attention over working pulse in DM subtitle and falls back cleanly', () => {
    const typingDm: Thread = { ...BASE_THREAD, type: 'dm', typing: ['a1'] };
    const tier1: ThreadAttentionInfo = {
      threadId: 'g1', threadType: 'dm', workspaceId: '__general__', tier: 1, kind: 'approval',
      urgentRed: true, tier1Count: 1, unreadCount: 1, firstUnreadMessageIndex: 0,
      firstUnreadMessageId: null, lastActivityTs: 1, latestSenderId: 'a1',
    };

    expect(resolveSimpleDmSubtitle(AGENT, typingDm, tier1, () => 'Need approval', zh)).toEqual({
      kind: 'text',
      text: 'Need approval',
    });
    expect(resolveSimpleDmSubtitle(AGENT, typingDm, undefined, () => 'Old msg', en)).toEqual({
      kind: 'working',
      text: 'Working…',
    });
    expect(resolveSimpleDmSubtitle({ ...AGENT, status: 'idle' }, BASE_THREAD, undefined, () => '', zh)).toEqual({
      kind: 'text',
      text: 'System architect',
    });
    expect(resolveSimpleDmSubtitle({ ...AGENT, status: 'idle', profile: undefined }, BASE_THREAD, undefined, () => '', zh)).toEqual({
      kind: 'text',
      text: 'Engineer',
    });
  });
});
