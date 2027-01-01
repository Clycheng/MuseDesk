import type { HeroWorkspaceSeed } from './landingStageData';

export type HeroApprovalDecision = 'pending' | 'approved' | 'paused';

export function resolveHeroWorkspace(
  workspaces: readonly HeroWorkspaceSeed[],
  activeWsId: string,
): HeroWorkspaceSeed {
  return workspaces.find((item) => item.id === activeWsId) ?? workspaces[0];
}

export function getHeroDecision(
  decisions: Record<string, HeroApprovalDecision>,
  workspaceId: string,
): HeroApprovalDecision {
  return decisions[workspaceId] ?? 'pending';
}

export function setHeroDecision(
  decisions: Record<string, HeroApprovalDecision>,
  workspaceId: string,
  next: HeroApprovalDecision,
): Record<string, HeroApprovalDecision> {
  return { ...decisions, [workspaceId]: next };
}

export function getHeroLeadAvatarStatus(decision: HeroApprovalDecision): 'waiting' | 'idle' {
  return decision === 'pending' ? 'waiting' : 'idle';
}
