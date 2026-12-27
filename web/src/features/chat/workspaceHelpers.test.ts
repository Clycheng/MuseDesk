import { describe, expect, it } from 'vitest';
import {
  formatShortTime,
  isEmptyDmConversation,
  isHiddenCompletedApproval,
  isLegacyDefaultWelcomeText,
  threadLastTs,
} from '@/features/chat/workspaceHelpers';
import type { ChatMessage, Thread } from '@/types/musedesk';

function makeDm(messages: ChatMessage[], typing: string[] = []): Thread {
  return {
    id: 'h1:dm-a1',
    rawId: 'dm-a1',
    hostId: 'h1',
    type: 'dm',
    name: 'Alice',
    agentId: 'h1:a1',
    members: ['h1:a1'],
    lead: 'h1:a1',
    workspace: '/code/app',
    writer: null,
    changes: 0,
    typing,
    messages,
  };
}

describe('workspaceHelpers chat utilities', () => {
  it('identifies legacy default welcome copy accurately', () => {
    expect(isLegacyDefaultWelcomeText('你好，我是前端工程师（AI 引擎：Claude）。随时开始')).toBe(true);
    expect(isLegacyDefaultWelcomeText('你好，我是 小美，当前由 Codex 驱动。')).toBe(true);
    expect(isLegacyDefaultWelcomeText('你好，今天要做什么项目？')).toBe(false);
  });

  it('detects empty DM conversations including single auto-welcome message', () => {
    expect(isEmptyDmConversation(null)).toBe(false);
    expect(isEmptyDmConversation(makeDm([]))).toBe(true);
    expect(isEmptyDmConversation(makeDm([], ['h1:a1']))).toBe(false);
    expect(
      isEmptyDmConversation(
        makeDm([
          { id: 's1', from: 'system', text: 'System notice', ts: 10 },
          { id: 'm1', from: 'h1:a1', text: '你好，我是Alice（AI 引擎：Claude）。', ts: 20 },
        ]),
      ),
    ).toBe(true);
    expect(
      isEmptyDmConversation(
        makeDm([
          { id: 'm1', from: 'user', text: 'Build feature X', ts: 20 },
        ]),
      ),
    ).toBe(false);
  });

  it('hides empty completed tool approvals while preserving platform_admin_plan or non-empty messages', () => {
    const emptyDone: ChatMessage = {
      id: 'm1',
      from: 'h1:a1',
      text: '',
      ts: 1,
      approval: { reqId: 'p1', cmd: 'ls', done: true, decision: 'approved' },
    };
    expect(isHiddenCompletedApproval(emptyDone)).toBe(true);

    const adminPlan: ChatMessage = {
      ...emptyDone,
      approval: { ...emptyDone.approval!, kind: 'platform_admin_plan' },
    };
    expect(isHiddenCompletedApproval(adminPlan)).toBe(false);

    const withText: ChatMessage = { ...emptyDone, text: 'Completed' };
    expect(isHiddenCompletedApproval(withText)).toBe(false);
  });

  it('extracts threadLastTs and formats timestamps for today, yesterday, and older dates', () => {
    const t = makeDm([
      { id: 'm1', from: 'user', text: 'a', ts: 100 },
      { id: 'm2', from: 'h1:a1', text: 'b', ts: 500 },
      { id: 'm3', from: 'system', text: 'c', ts: 0 },
    ]);
    expect(threadLastTs(t)).toBe(500);
    expect(threadLastTs(undefined)).toBe(0);

    const pick = (zh: string) => zh;
    const now = new Date();
    expect(formatShortTime(now.getTime(), pick)).toMatch(/^\d{2}:\d{2}$/);

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    expect(formatShortTime(yesterday.getTime(), pick)).toBe('昨天');

    const oldDate = new Date(now.getFullYear() - 1, 0, 5, 12, 0, 0);
    expect(formatShortTime(oldDate.getTime(), pick)).toBe('01/05');
  });
});
