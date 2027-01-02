import { describe, expect, it } from 'vitest';
import type { TeamInviteDTO, TeamMemberDTO } from '@/features/team/teamApi';
import {
  applyTeamMemberRemoval,
  applyTeamMemberUpdate,
  countActiveTeamMembers,
  countHostAgents,
  normalizeTeamAccessPayload,
} from '@/features/team/teamManagementLogic';
import type { Agent } from '@/types/musedesk';

const makeMember = (id: string, status: TeamMemberDTO['status'] = 'active', memberName = id): TeamMemberDTO => ({
  id, hostId: 'h1', memberUserId: `u_${id}`, memberName, memberEmail: `${id}@example.com`,
  scopeType: 'workspace', scopeId: 'ws_1', role: 'member', status,
});

const makeAgent = (id: string, hostId: string): Agent => ({
  id, rawId: id, hostId, name: id, role: 'Dev', engine: 'Claude', status: 'idle', grad: 0, workspace: '/tmp/ws',
});

describe('teamManagementLogic', () => {
  it('counts active (non-revoked) members and agents scoped to a specific host', () => {
    const members = [makeMember('m1', 'active'), makeMember('m2', 'revoked'), makeMember('m3', 'active')];
    expect(countActiveTeamMembers(members)).toBe(2);

    const agents = [makeAgent('a1', 'h1'), makeAgent('a2', 'h2'), makeAgent('a3', 'h1')];
    expect(countHostAgents(agents, 'h1')).toBe(2);
    expect(countHostAgents(agents, 'h3')).toBe(0);
  });

  it('normalizes valid and malformed team access payloads with fallback maxMembers', () => {
    const invite: TeamInviteDTO = {
      id: 'inv1', hostId: 'h1', scopeType: 'workspace', scopeId: 'ws_1', scopeName: 'Alpha',
      maxUses: 5, usedCount: 1, status: 'active', expiresAt: '2027-02-01T00:00:00Z',
    };
    const members = [makeMember('m1', 'active'), makeMember('m2', 'revoked')];
    expect(normalizeTeamAccessPayload({ invites: [invite], members, maxMembers: 25 }, 10)).toEqual({
      invites: [invite], members, maxMembers: 25, activeMembersCount: 1,
    });

    expect(normalizeTeamAccessPayload({ invites: 'bad', members: null, maxMembers: 0 }, 15)).toEqual({
      invites: [], members: [], maxMembers: 15, activeMembersCount: 0,
    });
    expect(normalizeTeamAccessPayload(undefined, 12)).toEqual({
      invites: [], members: [], maxMembers: 12, activeMembersCount: 0,
    });
  });

  it('applies member updates immutably and recomputes active count on removal', () => {
    const initial = [makeMember('m1', 'active', 'Alice'), makeMember('m2', 'revoked', 'Bob')];
    const updated = applyTeamMemberUpdate(initial, { ...initial[0], memberName: 'Alice Chen' });
    expect(updated[0].memberName).toBe('Alice Chen');
    expect(initial[0].memberName).toBe('Alice');

    const removedActive = applyTeamMemberRemoval(updated, 'm1');
    expect(removedActive.members.map((m) => m.id)).toEqual(['m2']);
    expect(removedActive.activeMembersCount).toBe(0);

    const removedRevoked = applyTeamMemberRemoval(updated, 'm2');
    expect(removedRevoked.members.map((m) => m.id)).toEqual(['m1']);
    expect(removedRevoked.activeMembersCount).toBe(1);
  });
});
