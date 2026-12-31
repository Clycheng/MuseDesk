import { describe, expect, it } from 'vitest';
import {
  buildGenesisErrorViewModel,
  type BuildGenesisErrorViewModelInput,
} from './genesisErrorPanelModel';

const pickEn = (_zh: string, en: string) => en;

function makeInput(overrides: Partial<BuildGenesisErrorViewModelInput> = {}): BuildGenesisErrorViewModelInput {
  return {
    errorCategory: 'generic',
    nodeVerLabel: 'v0.6.100',
    canOnlineUpgrade: true,
    isSimple: false,
    hasUpgradeHandler: true,
    pick: pickEn,
    ...overrides,
  };
}

describe('genesisErrorPanelModel', () => {
  it('maps upgrade_required and gates showCliUpgradeCmd on !canOnlineUpgrade && !isSimple', () => {
    const cliVisible = buildGenesisErrorViewModel(
      makeInput({ errorCategory: 'upgrade_required', nodeVerLabel: 'v0.5.9', canOnlineUpgrade: false, isSimple: false }),
    );
    expect(cliVisible.cat).toBe('upgrade_required');
    expect(cliVisible.iconKind).toBe('upgrade');
    expect(cliVisible.versionBadge).toContain('v0.5.9');
    expect(cliVisible.showCliUpgradeCmd).toBe(true);
    expect(cliVisible.actions.map((a) => [a.key, a.testId])).toEqual([
      ['upgrade', 'genesis-upgrade-btn'],
      ['back', undefined],
    ]);

    const simpleHidden = buildGenesisErrorViewModel(
      makeInput({ errorCategory: 'upgrade_required', canOnlineUpgrade: false, isSimple: true, hasUpgradeHandler: false }),
    );
    expect(simpleHidden.showCliUpgradeCmd).toBe(false);
    expect(simpleHidden.actions[0]?.key).toBe('wizard');
    expect(simpleHidden.actions[0]?.testId).toBe('genesis-upgrade-btn');

    const onlineHidden = buildGenesisErrorViewModel(
      makeInput({ errorCategory: 'upgrade_required', canOnlineUpgrade: true, isSimple: false }),
    );
    expect(onlineHidden.showCliUpgradeCmd).toBe(false);
  });

  it('covers start_timeout, no_ready_engine, and in_progress with exact actions and testIds', () => {
    const timeoutUpgrade = buildGenesisErrorViewModel(makeInput({ errorCategory: 'start_timeout', hasUpgradeHandler: true }));
    expect(timeoutUpgrade.actions.map((a) => [a.key, a.testId])).toEqual([
      ['retry', 'genesis-retry-btn'],
      ['upgrade', 'genesis-upgrade-btn'],
    ]);

    const timeoutNoUpgrade = buildGenesisErrorViewModel(makeInput({ errorCategory: 'start_timeout', hasUpgradeHandler: false }));
    expect(timeoutNoUpgrade.actions.map((a) => a.key)).toEqual(['retry', 'back']);

    expect(buildGenesisErrorViewModel(makeInput({ errorCategory: 'no_ready_engine', isSimple: false })).actions.map((a) => a.key)).toEqual(['engines', 'back']);
    expect(buildGenesisErrorViewModel(makeInput({ errorCategory: 'no_ready_engine', isSimple: true })).actions.map((a) => a.key)).toEqual(['wizard', 'back']);

    const active = buildGenesisErrorViewModel(makeInput({ errorCategory: 'in_progress' }));
    expect(active.iconKind).toBe('loader');
    expect(active.actions.map((a) => [a.key, a.testId])).toEqual([
      ['resume', 'genesis-resume-btn'],
      ['back', undefined],
    ]);
  });

  it('sanitizes sensitive errors in stalled/generic and maps null category to generic', () => {
    const stalled = buildGenesisErrorViewModel(
      makeInput({ errorCategory: 'stalled', sessionMessage: 'HTTP 500 at /Users/dev/secret/node.go:42 panic stack' }),
    );
    expect(stalled.body).not.toContain('/Users/dev');
    expect(stalled.actions.map((a) => a.key)).toEqual(['retry', 'engines']);

    const fallback = buildGenesisErrorViewModel(
      makeInput({ errorCategory: null, sessionMessage: 'sk-ant-secret1234567890 failed' }),
    );
    expect(fallback.cat).toBe('generic');
    expect(fallback.body).not.toContain('sk-ant-');
    expect(fallback.actions.map((a) => [a.key, a.testId])).toEqual([
      ['retry', 'genesis-retry-btn'],
      ['engines', 'genesis-switch-engine-btn'],
      ['back', undefined],
    ]);

    const simpleGeneric = buildGenesisErrorViewModel(makeInput({ errorCategory: 'generic', isSimple: true }));
    expect(simpleGeneric.actions.map((a) => a.key)).toEqual(['retry', 'back']);
  });
});
