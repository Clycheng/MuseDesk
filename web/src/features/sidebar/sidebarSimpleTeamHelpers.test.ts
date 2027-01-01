import { describe, expect, it } from 'vitest';
import { DEFAULT_VISIBLE_DM_LIMIT } from '@/features/sidebar/workspaceScope';
import type { Agent, Thread } from '@/types/musedesk';
import {
  buildSimpleTeamAgentEntries,
  partitionSimpleTeamMembers,
  resolveSimpleGroupMembers,
  shouldShowSimpleTeamFoldToggle,
} from './sidebarSimpleTeamHelpers';

function makeAgent(id: string, status: Agent['status'] = 'idle'): Agent {
  return {
    id,
    rawId: id,
    hostId: 'h1',
    name: `Agent ${id}`,
    role: 'Engineer',
    engine: 'Claude',
    status,
    grad: 0,
    workspace: '/repo',
  };
}

function makeDm(id: string, agentId: string, typing: string[] = []): Thread {
  return {
    id,
    rawId: id,
    hostId: 'h1',
    type: 'dm',
    name: `DM ${agentId}`,
    agentId,
    members: [agentId],
    lead: agentId,
    workspace: '/repo',
    changes: 0,
    writer: null,
    typing,
    messages: [],
  };
}

describe('sidebarSimpleTeamHelpers', () => {
  it('filters agents without DM threads and resolves valid group members', () => {
    const agents = [makeAgent('a1'), makeAgent('a2')];
    const dmMap = new Map<string, Thread>([['a1', makeDm('t1', 'a1')]]);
    const entries = buildSimpleTeamAgentEntries(agents, (id) => dmMap.get(id));
    expect(entries.map((e) => e.a.id)).toEqual(['a1']);

    const byId = new Map(agents.map((a) => [a.id, a]));
    expect(resolveSimpleGroupMembers({ members: ['a1', 'missing', 'a2'] }, (id) => byId.get(id)).map((a) => a.id)).toEqual([
      'a1',
      'a2',
    ]);
  });

  it('keeps working, waiting, and typing members visible when folded and expands all under search', () => {
    const total = DEFAULT_VISIBLE_DM_LIMIT + 4;
    const entries = Array.from({ length: total }, (_, idx) => {
      const id = `a${idx}`;
      const status: Agent['status'] = idx === total - 3 ? 'working' : idx === total - 2 ? 'waiting' : 'idle';
      const typing = idx === total - 1 ? [id] : [];
      return { a: makeAgent(id, status), dm: makeDm(`t${idx}`, id, typing) };
    });

    const folded = partitionSimpleTeamMembers(entries, { activeThreadId: null, search: '', expanded: false });
    expect(folded.isFolded).toBe(true);
    const visibleIds = folded.visible.map((e) => e.a.id);
    expect(visibleIds).toContain(`a${total - 3}`);
    expect(visibleIds).toContain(`a${total - 2}`);
    expect(visibleIds).toContain(`a${total - 1}`);

    const searched = partitionSimpleTeamMembers(entries, { activeThreadId: null, search: 'Agent', expanded: false });
    expect(searched.isFolded).toBe(false);
    expect(searched.visible).toHaveLength(total);
  });

  it('computes fold toggle visibility across folded, expanded, and search states', () => {
    expect(shouldShowSimpleTeamFoldToggle({ isFolded: true, expanded: false, totalEntries: 10, search: '' })).toBe(true);
    expect(
      shouldShowSimpleTeamFoldToggle({ isFolded: false, expanded: true, totalEntries: DEFAULT_VISIBLE_DM_LIMIT + 1, search: '' }),
    ).toBe(true);
    expect(
      shouldShowSimpleTeamFoldToggle({ isFolded: false, expanded: true, totalEntries: DEFAULT_VISIBLE_DM_LIMIT + 1, search: 'abc' }),
    ).toBe(false);
    expect(
      shouldShowSimpleTeamFoldToggle({ isFolded: false, expanded: true, totalEntries: DEFAULT_VISIBLE_DM_LIMIT, search: '' }),
    ).toBe(false);
  });
});
