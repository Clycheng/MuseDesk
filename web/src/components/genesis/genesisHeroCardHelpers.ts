import { GRADS } from '@/lib/constants';
import type { GenesisDraft } from '@/types/musedesk';
import { syncGreetingWithName } from './genesisStageHelpers';

export interface GenesisHeroViewModelInput {
  draft: GenesisDraft;
  finalName: string;
  finalRole: string;
  finalSummary: string;
  finalGrad: number;
  finalOfficialIds: string[];
  finalIncludeCustomSkill: boolean;
  elapsedSec: number;
}

export interface GenesisHeroViewModel {
  safeGradIdx: number;
  gradA: string;
  gradB: string;
  displayName: string;
  displayRole: string;
  displaySummary: string;
  displayGreeting: string;
  displaySec: number;
  strengths: string[];
  redLines: string[];
  showSkillsBar: boolean;
}

export interface HeroCardRect { left: number; top: number; width: number; height: number; }
export interface HeroCardTilt { tiltX: number; tiltY: number; glareX: number; glareY: number; }

export function normalizeHeroGradIndex(grad: number, paletteLength = GRADS.length): number {
  if (!Number.isFinite(paletteLength) || paletteLength <= 0 || !Number.isFinite(grad)) return 0;
  const count = Math.trunc(paletteLength);
  const idx = Math.trunc(grad);
  return ((idx % count) + count) % count;
}

export function deriveGenesisHeroViewModel(input: GenesisHeroViewModelInput): GenesisHeroViewModel {
  const safeGradIdx = normalizeHeroGradIndex(input.finalGrad);
  const [gradA, gradB] = GRADS[safeGradIdx];
  const displayName = input.finalName.trim() || input.draft.name;
  const displayRole = input.finalRole.trim() || input.draft.role;
  const displaySummary = input.finalSummary.trim() || input.draft.summary;
  const displayGreeting = syncGreetingWithName(input.draft.greeting, input.draft.name, displayName);
  const displaySec = Number.isFinite(input.elapsedSec) ? Math.max(1, input.elapsedSec) : 1;
  const strengths = (input.draft.strengths || []).slice(0, 6);
  const redLines = (input.draft.redLines || []).slice(0, 3);
  const showSkillsBar =
    input.finalOfficialIds.length > 0 || Boolean(input.draft.customSkill && input.finalIncludeCustomSkill);
  return { safeGradIdx, gradA, gradB, displayName, displayRole, displaySummary, displayGreeting, displaySec, strengths, redLines, showSkillsBar };
}

export function computeHeroCardTilt(clientX: number, clientY: number, rect: HeroCardRect): HeroCardTilt | null {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY) || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const nx = (clientX - rect.left) / rect.width - 0.5;
  const ny = (clientY - rect.top) / rect.height - 0.5;
  return {
    tiltX: Math.max(-3.5, Math.min(3.5, nx * 7)) || 0,
    tiltY: Math.max(-3.5, Math.min(3.5, -ny * 7)) || 0,
    glareX: Math.round((nx + 0.5) * 100),
    glareY: Math.round((ny + 0.5) * 100),
  };
}
