import type { Agent } from '@/types/musedesk';
import type { TeamInviteDTO, TeamMemberDTO } from './teamApi';

export interface NormalizedTeamAccessPayload {
  invites: TeamInviteDTO[];
  members: TeamMemberDTO[];
  maxMembers: number;
  activeMembersCount: number;
}

export function countActiveTeamMembers(members: TeamMemberDTO[]): number {
  return members.filter((m) => m.status !== 'revoked').length;
}

export function countHostAgents(agents: Agent[], hostId: string): number {
  return agents.filter((a) => a.hostId === hostId).length;
}

export function normalizeTeamAccessPayload(
  data: { invites?: unknown; members?: unknown; maxMembers?: unknown } | null | undefined,
  fallbackMaxMembers: number,
): NormalizedTeamAccessPayload {
  const invites = Array.isArray(data?.invites) ? (data.invites as TeamInviteDTO[]) : [];
  const members = Array.isArray(data?.members) ? (data.members as TeamMemberDTO[]) : [];
  const maxMembers =
    typeof data?.maxMembers === 'number' && data.maxMembers > 0 ? data.maxMembers : fallbackMaxMembers;
  return {
    invites,
    members,
    maxMembers,
    activeMembersCount: countActiveTeamMembers(members),
  };
}

export function applyTeamMemberUpdate(members: TeamMemberDTO[], updated: TeamMemberDTO): TeamMemberDTO[] {
  return members.map((item) => (item.id === updated.id ? { ...item, ...updated } : item));
}

export function applyTeamMemberRemoval(
  members: TeamMemberDTO[],
  memberId: string,
): { members: TeamMemberDTO[]; activeMembersCount: number } {
  const next = members.filter((item) => item.id !== memberId);
  return { members: next, activeMembersCount: countActiveTeamMembers(next) };
}
