import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Skill } from '@/types/musedesk';

export function computeRevealElapsedSec(sessionElapsedMs: number, fallbackElapsedSec: number): number {
  return sessionElapsedMs > 0
    ? Math.max(1, Math.round(sessionElapsedMs / 1000))
    : Math.max(1, fallbackElapsedSec);
}

export function countUnicodeChars(text: string): number {
  return Array.from(text).length;
}

export function isWithinUnicodeLimit(text: string, maxChars: number): boolean {
  return countUnicodeChars(text) <= maxChars;
}

export function resolveRevealOfficialSkillIds(
  officialSkillOptions: Pick<Skill, 'name'>[],
  finalOfficialIds: string[],
): string[] {
  return officialSkillOptions.length > 0 ? officialSkillOptions.map((s) => s.name) : finalOfficialIds;
}

export function isRevealDegraded(draftDegraded?: boolean, sessionDegraded?: boolean): boolean {
  return Boolean(draftDegraded || sessionDegraded);
}

export function canConfirmRevealHire(
  status: GenesisSessionView['status'] | string,
  finalName: string,
): boolean {
  return status !== 'confirming' && finalName.trim().length > 0;
}
