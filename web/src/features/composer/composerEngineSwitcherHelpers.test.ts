import { describe, expect, it } from 'vitest';
import { ENGINE_HEX } from '@/lib/constants';
import type { EngineInfo, Host } from '@/types/musedesk';
import {
  buildEngineMenuGroups,
  partitionCustomHostEngines,
  resolveEngineSwitcherDotColor,
} from './composerEngineSwitcherHelpers';

function makeHost(engineCatalog: EngineInfo[]): Host {
  return {
    id: 'h1',
    name: 'Mac',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { installed: true, logged: true, account: 'user@example.com' },
      Codex: { installed: true, logged: false, account: '' },
      Antigravity: { installed: true, logged: true, account: 'user@example.com' },
    },
    usage: {},
    engineCatalog,
  };
}

describe('composerEngineSwitcherHelpers', () => {
  it('resolves trigger dot color across accentColor -> provider -> engine -> default fallback chain', () => {
    expect(
      resolveEngineSwitcherDotColor(
        { engine: 'custom-1', installed: true, loggedIn: true, accentColor: '#ff00aa', provider: 'deepseek' },
        'Claude',
      ),
    ).toBe('#ff00aa');
    expect(
      resolveEngineSwitcherDotColor(
        { engine: 'custom-2', installed: true, loggedIn: true, provider: 'Claude' },
        'unknown-engine',
      ),
    ).toBe(ENGINE_HEX.Claude);
    expect(resolveEngineSwitcherDotColor(undefined, 'Codex')).toBe(ENGINE_HEX.Codex);
    expect(resolveEngineSwitcherDotColor(undefined, 'unregistered-engine')).toBe('#0284c7');
  });

  it('partitions custom engines into claude_compat, api, and plugin_cli families', () => {
    const customList: EngineInfo[] = [
      { engine: 'cc-kimi', installed: true, loggedIn: true, kind: 'claude_compat', displayName: 'Kimi CC' },
      { engine: 'api-ds', installed: true, loggedIn: true, kind: 'api_openai', model: 'deepseek-chat' },
      { engine: 'cli-aider', installed: true, loggedIn: true, kind: 'plugin_cli', command: 'aider' },
    ];
    const parts = partitionCustomHostEngines(customList);
    expect(parts.claudeCompatList.map((e) => e.engine)).toEqual(['cc-kimi']);
    expect(parts.apiList.map((e) => e.engine)).toEqual(['api-ds']);
    expect(parts.pluginCliList.map((e) => e.engine)).toEqual(['cli-aider']);
  });

  it('builds menu groups with active matching, ready flags, displayName fallback, and CLI fallback', () => {
    const customList: EngineInfo[] = [
      { engine: 'cc-glm', installed: true, loggedIn: true, kind: 'claude_compat', displayName: 'GLM 直连' },
      { engine: 'api-qwen', installed: true, loggedIn: false, kind: 'api_openai', model: 'qwen-max' },
      { engine: 'cli-custom', installed: true, loggedIn: true, kind: 'plugin_cli' },
    ];
    const host = makeHost(customList);
    const groups = buildEngineMenuGroups(host, 'cc-glm', customList);

    expect(groups.map((g) => g.id)).toEqual(['builtin', 'claude_compat', 'api', 'plugin_cli']);
    expect(groups[0]?.items.find((i) => i.key === 'Claude')?.ready).toBe(true);
    expect(groups[0]?.items.find((i) => i.key === 'Codex')?.ready).toBe(false);

    expect(groups[1]?.testId).toBe('composer-engine-claude-compat-group');
    expect(groups[1]?.items[0]).toMatchObject({
      label: 'GLM 直连',
      active: true,
      ready: true,
      badgeText: 'CC 直连',
      badgeTone: 'amber',
    });

    expect(groups[2]?.items[0]).toMatchObject({
      label: 'api-qwen',
      active: false,
      ready: false,
      badgeText: 'qwen-max',
      badgeTone: 'muted',
    });

    expect(groups[3]?.testId).toBe('composer-engine-plugin-cli-group');
    expect(groups[3]?.items[0]).toMatchObject({
      label: 'cli-custom',
      active: false,
      ready: true,
      badgeText: 'CLI',
      badgeTone: 'teal',
    });
  });
});
