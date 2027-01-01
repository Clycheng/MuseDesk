import { describe, expect, it } from 'vitest';
import type { MemoryItem } from '@/types/musedesk';
import {
  isMatchingWorkspaceRulesEnvelope,
  MAX_WORKSPACE_RULE_LENGTH,
  partitionWorkspaceRules,
  QUICK_WORKSPACE_RULE_TEMPLATES,
  resolveNextRuleStatus,
  validateWorkspaceRuleContent,
} from './workspaceRulesHelpers';

const pickZh = (zh: string) => zh;

function makeItem(id: string, status: MemoryItem['status']): MemoryItem {
  return {
    id,
    threadId: 'ws_style:ws_1',
    slot: 'constraint',
    content: `Rule ${id}`,
    source: 'user_locked',
    locked: true,
    status,
    stale: false,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('workspaceRulesHelpers', () => {
  it('exposes 4 quick templates and partitions active vs archived rules', () => {
    expect(QUICK_WORKSPACE_RULE_TEMPLATES).toHaveLength(4);
    const { activeItems, archivedItems } = partitionWorkspaceRules([
      makeItem('r1', 'active'),
      makeItem('r2', 'archived'),
      makeItem('r3', 'active'),
    ]);
    expect(activeItems.map((i) => i.id)).toEqual(['r1', 'r3']);
    expect(archivedItems.map((i) => i.id)).toEqual(['r2']);
  });

  it('validates empty, trimmed, and over-300-char workspace rule content', () => {
    expect(validateWorkspaceRuleContent('   ', pickZh)).toEqual({ ok: false, reason: 'empty' });
    expect(validateWorkspaceRuleContent('  Keep concise  ', pickZh)).toEqual({ ok: true, content: 'Keep concise' });
    const tooLong = 'a'.repeat(MAX_WORKSPACE_RULE_LENGTH + 1);
    expect(validateWorkspaceRuleContent(tooLong, pickZh)).toMatchObject({ ok: false, reason: 'too_long' });
    expect(validateWorkspaceRuleContent('a'.repeat(MAX_WORKSPACE_RULE_LENGTH), pickZh)).toMatchObject({ ok: true });
  });

  it('filters out non-rules and cross-workspace WS envelopes and toggles rule status', () => {
    expect(isMatchingWorkspaceRulesEnvelope(undefined, 'ws_1')).toBe(false);
    expect(isMatchingWorkspaceRulesEnvelope({ type: 'memory.state', body: { workspaceId: 'ws_1' } }, 'ws_1')).toBe(false);
    expect(
      isMatchingWorkspaceRulesEnvelope({ type: 'workspace.rules.state', body: { workspaceId: 'ws_other' } }, 'ws_1'),
    ).toBe(false);
    expect(
      isMatchingWorkspaceRulesEnvelope({ type: 'workspace.rules.state', body: { workspaceId: 'ws_1' } }, 'ws_1'),
    ).toBe(true);
    expect(
      isMatchingWorkspaceRulesEnvelope({ type: 'workspace.rules.upsert.result', body: { ok: true } }, 'ws_1'),
    ).toBe(true);

    expect(resolveNextRuleStatus('archived')).toBe('active');
    expect(resolveNextRuleStatus('active')).toBe('archived');
  });
});
