import { describe, expect, it } from 'vitest';
import { STARTER_TEAM_PRESETS } from '@/features/onboarding/starterTeamLogic';
import {
  buildStarterPresetCardViews,
  canLaunchStarterTeam,
  resolveStarterLaunchLabel,
} from './starterTeamWizardHelpers';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

describe('starterTeamWizardHelpers (pure Node)', () => {
  it('builds localized preset card views with resolved lineups for zh-CN and en', () => {
    const zhCards = buildStarterPresetCardViews([], 'zh-CN');
    expect(zhCards).toHaveLength(STARTER_TEAM_PRESETS.length);
    expect(zhCards.every((c) => c.lineup && c.lineup.resolvedSteps.length > 0)).toBe(true);

    const enCards = buildStarterPresetCardViews([], 'en');
    expect(enCards).toHaveLength(STARTER_TEAM_PRESETS.length);
    expect(enCards.every((c) => c.lineup && c.lineup.resolvedSteps.length > 0)).toBe(true);
    expect(enCards[0].lineup?.resolvedSteps[0].displayName).not.toBe(
      zhCards[0].lineup?.resolvedSteps[0].displayName,
    );
  });

  it('evaluates all 4 launch gating combinations cleanly', () => {
    expect(canLaunchStarterTeam(false, true)).toBe(true);
    expect(canLaunchStarterTeam(true, true)).toBe(false);
    expect(canLaunchStarterTeam(false, false)).toBe(false);
    expect(canLaunchStarterTeam(true, false)).toBe(false);
  });

  it('resolves launch button label across idle/creating states in zh and en', () => {
    expect(resolveStarterLaunchLabel(false, zh)).toBe('1 键组建并进入群聊');
    expect(resolveStarterLaunchLabel(true, zh)).toBe('正在组建并进入群聊…');
    expect(resolveStarterLaunchLabel(false, en)).toBe('Launch Squad & Open Chat');
    expect(resolveStarterLaunchLabel(true, en)).toBe('Creating squad…');
  });
});
