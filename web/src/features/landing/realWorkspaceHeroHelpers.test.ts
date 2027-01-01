import { describe, expect, it } from 'vitest';
import { HERO_WORKSPACES } from './landingStageData';
import {
  getHeroDecision,
  getHeroLeadAvatarStatus,
  type HeroApprovalDecision,
  resolveHeroWorkspace,
  setHeroDecision,
} from './realWorkspaceHeroHelpers';

describe('realWorkspaceHeroHelpers (pure Node)', () => {
  it('resolves matching hero workspace by id and falls back to the first workspace', () => {
    expect(resolveHeroWorkspace(HERO_WORKSPACES, 'ws_product').id).toBe('ws_product');
    expect(resolveHeroWorkspace(HERO_WORKSPACES, 'ws_growth').id).toBe('ws_growth');
    expect(resolveHeroWorkspace(HERO_WORKSPACES, 'missing_ws').id).toBe(HERO_WORKSPACES[0].id);
    expect(resolveHeroWorkspace(HERO_WORKSPACES, '').id).toBe(HERO_WORKSPACES[0].id);
  });

  it('tracks approval decisions immutably per workspace and supports reset to pending', () => {
    const initial: Record<string, HeroApprovalDecision> = {};
    expect(getHeroDecision(initial, 'ws_growth')).toBe('pending');
    expect(getHeroDecision(initial, 'ws_product')).toBe('pending');

    const afterApprove = setHeroDecision(initial, 'ws_growth', 'approved');
    expect(initial).toEqual({});
    expect(getHeroDecision(afterApprove, 'ws_growth')).toBe('approved');
    expect(getHeroDecision(afterApprove, 'ws_product')).toBe('pending');

    const afterPause = setHeroDecision(afterApprove, 'ws_product', 'paused');
    expect(getHeroDecision(afterPause, 'ws_growth')).toBe('approved');
    expect(getHeroDecision(afterPause, 'ws_product')).toBe('paused');

    const afterReset = setHeroDecision(afterPause, 'ws_growth', 'pending');
    expect(getHeroDecision(afterReset, 'ws_growth')).toBe('pending');
    expect(getHeroDecision(afterReset, 'ws_product')).toBe('paused');
  });

  it('derives lead agent avatar status from approval decision', () => {
    expect(getHeroLeadAvatarStatus('pending')).toBe('waiting');
    expect(getHeroLeadAvatarStatus('approved')).toBe('idle');
    expect(getHeroLeadAvatarStatus('paused')).toBe('idle');
  });
});
