import { describe, expect, it } from 'vitest';
import type { PublicCustomEngineConfig } from '@/types/musedesk';
import {
  countActivePluginCliEnvVars,
  getSavedPluginCliEnvKeys,
  isSavedEnvKeyMarkedRemoved,
  removePluginCliEnvRow,
  toggleSavedEnvKeyRemoval,
  updatePluginCliEnvRow,
  upsertPluginCliEnvRowForKey,
} from './pluginCliEnvHelpers';

describe('pluginCliEnvHelpers', () => {
  it('returns saved env keys only for plugin_cli engines', () => {
    expect(getSavedPluginCliEnvKeys(null)).toEqual([]);
    expect(
      getSavedPluginCliEnvKeys({
        id: 'ds_api', provider: 'deepseek', displayName: 'DeepSeek', kind: 'api_openai', contextWindow: 128000, enabled: true, envKeys: ['SHOULD_IGNORE'],
      }),
    ).toEqual([]);
    expect(
      getSavedPluginCliEnvKeys({
        id: 'my_cli', provider: 'custom_cli', displayName: 'My CLI', kind: 'plugin_cli', contextWindow: 128000, enabled: true, envKeys: ['A', 'B'],
      }),
    ).toEqual(['A', 'B']);
    expect(
      getSavedPluginCliEnvKeys({
        id: 'my_cli2', provider: 'custom_cli', displayName: 'My CLI 2', kind: 'plugin_cli', contextWindow: 128000, enabled: true,
      } satisfies PublicCustomEngineConfig),
    ).toEqual([]);
  });

  it('counts active env vars without double-counting overrides and respecting clear/remove/blank keys', () => {
    const saved = ['API_KEY', 'ORG_ID'];
    expect(
      countActivePluginCliEnvVars(saved, {
        clearEnv: false,
        removeEnvKeys: ['ORG_ID'],
        envRows: [
          { uid: 'r1', key: ' API_KEY ', value: 'new', showValue: false },
          { uid: 'r2', key: 'EXTRA_VAR', value: '1', showValue: false },
          { uid: 'r3', key: '   ', value: 'ignored', showValue: false },
        ],
      }),
    ).toBe(2);

    expect(
      countActivePluginCliEnvVars(saved, {
        clearEnv: true,
        removeEnvKeys: [],
        envRows: [{ uid: 'r2', key: 'EXTRA_VAR', value: '1', showValue: false }],
      }),
    ).toBe(1);
  });

  it('tracks and toggles saved env key removal immutably', () => {
    expect(isSavedEnvKeyMarkedRemoved('A', { clearEnv: false, removeEnvKeys: ['B'] })).toBe(false);
    expect(isSavedEnvKeyMarkedRemoved('A', { clearEnv: true, removeEnvKeys: [] })).toBe(true);
    expect(isSavedEnvKeyMarkedRemoved('B', { clearEnv: false, removeEnvKeys: ['B'] })).toBe(true);

    const initial = ['A'];
    const added = toggleSavedEnvKeyRemoval(initial, 'B');
    expect(initial).toEqual(['A']);
    expect(added).toEqual(['A', 'B']);
    expect(toggleSavedEnvKeyRemoval(added, 'A')).toEqual(['B']);
  });

  it('upserts, updates, and removes env rows immutably with masked defaults', () => {
    const rows = [{ uid: 'r1', key: ' A ', value: 'old', showValue: false }];
    const reused = upsertPluginCliEnvRowForKey(rows, 'A', () => 'unused');
    expect(reused).toEqual({ rows, focusUid: 'r1', created: false });

    const created = upsertPluginCliEnvRowForKey(rows, 'B', () => 'r2');
    expect(created.created).toBe(true);
    expect(created.focusUid).toBe('r2');
    expect(created.rows).toHaveLength(2);
    expect(created.rows[1]).toEqual({ uid: 'r2', key: 'B', value: '', showValue: false });
    expect(rows).toHaveLength(1);

    const updated = updatePluginCliEnvRow(created.rows, 'r2', { value: 'secret', showValue: true });
    expect(updated[1]).toEqual({ uid: 'r2', key: 'B', value: 'secret', showValue: true });
    expect(created.rows[1].value).toBe('');

    const removed = removePluginCliEnvRow(updated, 'r1');
    expect(removed).toEqual([{ uid: 'r2', key: 'B', value: 'secret', showValue: true }]);
  });
});
