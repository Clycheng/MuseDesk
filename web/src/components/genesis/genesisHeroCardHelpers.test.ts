import { describe, expect, it } from 'vitest';
import { GRADS } from '@/lib/constants';
import type { GenesisDraft } from '@/types/musedesk';
import { computeHeroCardTilt, deriveGenesisHeroViewModel, normalizeHeroGradIndex } from './genesisHeroCardHelpers';

function makeDraft(overrides: Partial<GenesisDraft> = {}): GenesisDraft {
  return {
    name: '初号专员',
    role: '前端架构师',
    summary: '专注前端模块化拆解与零回归交付',
    strengths: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'],
    redLines: ['R1', 'R2', 'R3', 'R4'],
    instructions: 'Follow spec strictly.',
    greeting: '你好，我是初号专员，随时待命。',
    examplePrompts: ['帮我审一下状态机'],
    matchedOfficialSkillIds: ['web-audit'],
    skillRefs: [],
    ...overrides,
  };
}

describe('genesisHeroCardHelpers', () => {
  it('normalizes negative, overflow, decimal, and non-finite gradient indices', () => {
    expect(normalizeHeroGradIndex(0)).toBe(0);
    expect(normalizeHeroGradIndex(GRADS.length + 2)).toBe(2);
    expect(normalizeHeroGradIndex(-1)).toBe(GRADS.length - 1);
    expect(normalizeHeroGradIndex(-GRADS.length - 2)).toBe(GRADS.length - 2);
    expect(normalizeHeroGradIndex(Number.NaN)).toBe(0);
    expect(normalizeHeroGradIndex(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeHeroGradIndex(3, 0)).toBe(0);
  });

  it('derives hero view model with fallback fields, synced greeting, clamps, and skills bar flag', () => {
    const draft = makeDraft({
      customSkill: {
        skillId: 'custom-1',
        displayName: '专属审查',
        description: 'Zero-script review rule',
        markdown: '# Rule',
      },
    });

    const fallbackVm = deriveGenesisHeroViewModel({
      draft,
      finalName: '   ',
      finalRole: '',
      finalSummary: '  ',
      finalGrad: -1,
      finalOfficialIds: [],
      finalIncludeCustomSkill: false,
      elapsedSec: 0,
    });
    expect(fallbackVm.safeGradIdx).toBe(GRADS.length - 1);
    expect([fallbackVm.gradA, fallbackVm.gradB]).toEqual(GRADS[GRADS.length - 1]);
    expect(fallbackVm.displayName).toBe('初号专员');
    expect(fallbackVm.displayRole).toBe('前端架构师');
    expect(fallbackVm.displaySummary).toBe('专注前端模块化拆解与零回归交付');
    expect(fallbackVm.displaySec).toBe(1);
    expect(fallbackVm.strengths).toHaveLength(6);
    expect(fallbackVm.redLines).toHaveLength(3);
    expect(fallbackVm.showSkillsBar).toBe(false);

    const renamedVm = deriveGenesisHeroViewModel({
      draft,
      finalName: '林知夏',
      finalRole: '质量总监',
      finalSummary: '守住核心门禁',
      finalGrad: 2,
      finalOfficialIds: [],
      finalIncludeCustomSkill: true,
      elapsedSec: 12,
    });
    expect(renamedVm.displayName).toBe('林知夏');
    expect(renamedVm.displayGreeting).toContain('林知夏');
    expect(renamedVm.displaySec).toBe(12);
    expect(renamedVm.showSkillsBar).toBe(true);
  });

  it('computes centered zero tilt, clamps extreme pointer tilt, and rejects zero-sized rect', () => {
    const rect = { left: 100, top: 50, width: 200, height: 100 };
    expect(computeHeroCardTilt(200, 100, rect)).toEqual({ tiltX: 0, tiltY: 0, glareX: 50, glareY: 50 });
    expect(computeHeroCardTilt(1000, -500, rect)).toEqual({ tiltX: 3.5, tiltY: 3.5, glareX: 450, glareY: -550 });
    expect(computeHeroCardTilt(-500, 800, rect)).toEqual({ tiltX: -3.5, tiltY: -3.5, glareX: -300, glareY: 750 });
    expect(computeHeroCardTilt(150, 80, { left: 0, top: 0, width: 0, height: 100 })).toBeNull();
    expect(computeHeroCardTilt(150, 80, { left: 0, top: 0, width: 200, height: 0 })).toBeNull();
  });
});
