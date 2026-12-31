import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/types/musedesk';
import {
  deriveAgentMessageViewState,
  hasVisibleAgentMessageContent,
} from '@/features/chat/agentMessageRowHelpers';

function makeMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return { id: 'm1', from: 'agent-1', text: '', ...overrides };
}

describe('agentMessageRowHelpers', () => {
  it('evaluates all 9 visibility branches in hasVisibleAgentMessageContent', () => {
    expect(hasVisibleAgentMessageContent(makeMsg({ text: '   ', thought: ' \n ' }))).toBe(false);
    expect(hasVisibleAgentMessageContent(makeMsg({ text: 'hello' }))).toBe(true);
    expect(
      hasVisibleAgentMessageContent(makeMsg({ citations: [{ kind: 'skill', id: 's1', title: 'Skill' }] })),
    ).toBe(true);
    expect(
      hasVisibleAgentMessageContent(
        makeMsg({ workLog: [{ id: 'w1', name: 'read', summary: 'ok', status: 'done' }] }),
      ),
    ).toBe(true);
    expect(hasVisibleAgentMessageContent(makeMsg({ steps: '1. check' }))).toBe(true);
    expect(hasVisibleAgentMessageContent(makeMsg({ stepCount: 3 }))).toBe(false);
    expect(hasVisibleAgentMessageContent(makeMsg({ stepCount: 3, dbId: 42 }))).toBe(true);
    expect(hasVisibleAgentMessageContent(makeMsg({ thought: 'reasoning' }))).toBe(true);
    expect(
      hasVisibleAgentMessageContent(
        makeMsg({ attachments: [{ id: 'a1', name: 'x.png', mimeType: 'image/png', size: 12 }] }),
      ),
    ).toBe(true);
    expect(hasVisibleAgentMessageContent(makeMsg({ approval: { cmd: 'ls', done: true } }))).toBe(false);
    expect(hasVisibleAgentMessageContent(makeMsg({ approval: { cmd: 'ls', done: false } }))).toBe(true);
    expect(
      hasVisibleAgentMessageContent(
        makeMsg({ approval: { kind: 'platform_admin_plan', cmd: 'plan', done: true } }),
      ),
    ).toBe(true);
    expect(
      hasVisibleAgentMessageContent(
        makeMsg({
          relayReceipts: [
            {
              id: 'r1',
              targetThreadId: 't2',
              targetName: 'T2',
              targetType: 'dm',
              mode: 'notify',
              hopCount: 1,
              correlationId: 'c1',
              summary: 'ok',
              createdAt: 1,
            },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      hasVisibleAgentMessageContent(
        makeMsg({
          adminReceipts: [{ id: 'ar1', auditId: 'au1', status: 'applied', summary: 'done', createdAt: 1 }],
        }),
      ),
    ).toBe(true);
  });

  it('derives engine fallback chain, lazy steps pill predicate, and streaming/shared-host guards', () => {
    const idle = deriveAgentMessageViewState({
      message: makeMsg({ text: 'Done', stepCount: 4, dbId: 9 }),
      senderEngine: 'Claude',
      hasLocalImageHandler: true,
      isSharedMember: false,
    });
    expect(idle.eng).toBe('Claude');
    expect(idle.showLazyStepsPill).toBe(true);
    expect(idle.showPinRuleButton).toBe(true);
    expect(idle.showInlineLocalImages).toBe(true);

    const streaming = deriveAgentMessageViewState({
      message: makeMsg({ text: 'Working', streaming: true, engine: 'Codex', stepCount: 4, dbId: 9, steps: '1. x' }),
      senderEngine: 'Claude',
      hasLocalImageHandler: true,
      isSharedMember: false,
    });
    expect(streaming.eng).toBe('Codex');
    expect(streaming.showLazyStepsPill).toBe(false);
    expect(streaming.showPinRuleButton).toBe(false);
    expect(streaming.showInlineLocalImages).toBe(false);

    const shared = deriveAgentMessageViewState({
      message: makeMsg({ text: 'Final' }),
      hasLocalImageHandler: true,
      isSharedMember: true,
    });
    expect(shared.eng).toBe('Antigravity');
    expect(shared.showPinRuleButton).toBe(true);
    expect(shared.showInlineLocalImages).toBe(false);
  });
});
