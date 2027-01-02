import { describe, expect, it } from 'vitest';
import type { Agent } from '@/types/musedesk';
import {
  COMPOSER_FILE_ACCEPT,
  hasComposerPayload,
  resolveGroupMemberNames,
  resolveMentionQueryTransition,
} from './chatComposerInputLogic';

const makeAgent = (id: string, name: string): Agent => ({
  id,
  rawId: id,
  hostId: 'h1',
  name,
  role: 'Engineer',
  engine: 'claude',
  grad: 0,
  workspace: '/ws',
  status: 'idle',
});

describe('chatComposerInputLogic (pure Node)', () => {
  it('checks composer payload readiness across text, attachments, and referenced files', () => {
    expect(hasComposerPayload('   ', 0, 0)).toBe(false);
    expect(hasComposerPayload('hello', 0, 0)).toBe(true);
    expect(hasComposerPayload('', 1, 0)).toBe(true);
    expect(hasComposerPayload('', 0, 2)).toBe(true);
    expect(COMPOSER_FILE_ACCEPT).toContain('.pdf');
  });

  it('resolves group member names and skips missing agents or DM threads', () => {
    const map = new Map<string, Agent>([
      ['a1', makeAgent('a1', '前端')],
      ['a2', makeAgent('a2', '后端')],
    ]);
    const byId = (id?: string) => (id ? map.get(id) : undefined);

    expect(resolveGroupMemberNames(false, ['a1', 'a2'], byId)).toEqual([]);
    expect(resolveGroupMemberNames(true, ['a1', 'missing', 'a2'], byId)).toEqual(['前端', '后端']);
  });

  it('computes mention query transitions for change and selection events', () => {
    expect(
      resolveMentionQueryTransition({ mode: 'change', isGroup: false, mentionOpen: false, value: '@fe', cursorPos: 3 }),
    ).toBeNull();
    expect(
      resolveMentionQueryTransition({ mode: 'change', isGroup: true, mentionOpen: false, value: 'hi @dev', cursorPos: 7 }),
    ).toEqual({ open: true, query: 'dev', resetIndex: true });
    expect(
      resolveMentionQueryTransition({ mode: 'change', isGroup: true, mentionOpen: true, value: 'plain text', cursorPos: 10 }),
    ).toEqual({ open: false });

    expect(
      resolveMentionQueryTransition({ mode: 'selection', isGroup: true, mentionOpen: false, value: '@dev', cursorPos: 4 }),
    ).toBeNull();
    expect(
      resolveMentionQueryTransition({ mode: 'selection', isGroup: true, mentionOpen: true, value: '@dev', cursorPos: 4 }),
    ).toEqual({ open: true, query: 'dev' });
    expect(
      resolveMentionQueryTransition({ mode: 'selection', isGroup: true, mentionOpen: true, value: 'hello', cursorPos: 5 }),
    ).toEqual({ open: false });
  });
});
