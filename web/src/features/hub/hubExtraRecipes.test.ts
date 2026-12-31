import { describe, expect, it } from 'vitest';
import {
  buildHubRecipeBundle,
  getMissingOfficialSkills,
  HUB_SQUAD_RECIPES,
} from './hubCatalog';
import { EXTRA_HUB_RECIPES } from './hubExtraRecipes';

describe('hubExtraRecipes & hubCatalog security defaults (pure Node)', () => {
  it('preserves all 4 EXTRA_HUB_RECIPES in exact order at the tail of HUB_SQUAD_RECIPES', () => {
    const extraIds = EXTRA_HUB_RECIPES.map((r) => r.recipeId);
    expect(extraIds).toEqual([
      'hub-short-video-remake',
      'hub-market-pain-radar',
      'hub-ideas-inbox',
      'hub-startup-validation',
    ]);
    const tailIds = HUB_SQUAD_RECIPES.slice(-EXTRA_HUB_RECIPES.length).map((r) => r.recipeId);
    expect(tailIds).toEqual(extraIds);
    for (const r of EXTRA_HUB_RECIPES) {
      expect(r.members.length).toBeGreaterThanOrEqual(3);
      expect(r.steps.length).toBeGreaterThanOrEqual(3);
      expect(r.skillIds.length).toBeGreaterThan(0);
    }
  });

  it('enforces permissionMode=ask, gateMode=checkpoint, zh/en copy, and deduplicated missing skill checks', () => {
    for (const recipe of EXTRA_HUB_RECIPES) {
      const zhBundle = buildHubRecipeBundle(recipe, 'zh-CN');
      const enBundle = buildHubRecipeBundle(recipe, 'en');

      expect(zhBundle.bundleName).toBe(recipe.nameZh.slice(0, 48));
      expect(enBundle.bundleName).toBe(recipe.nameEn.slice(0, 48));
      expect(zhBundle.description?.length ?? 0).toBeLessThanOrEqual(240);
      expect(zhBundle.agents.every((a) => a.permissionMode === 'ask')).toBe(true);
      expect(enBundle.agents.every((a) => a.permissionMode === 'ask')).toBe(true);
      expect(zhBundle.groups[0]?.workflow?.gateMode).toBe('checkpoint');
      expect(enBundle.groups[0]?.workflow?.gateMode).toBe('checkpoint');
    }

    const installed = new Set(['market-research', 'decision-memo']);
    expect(
      getMissingOfficialSkills(['Market-Research', 'market-pain-miner', ' market-pain-miner ', ''], installed),
    ).toEqual(['market-pain-miner']);
    expect(getMissingOfficialSkills(['market-pain-miner'], null)).toEqual([]);
    expect(getMissingOfficialSkills(['market-pain-miner'], new Set())).toEqual([]);
  });
});
