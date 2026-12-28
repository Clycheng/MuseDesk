import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CLAUDE_COMPAT_PRESETS,
  getClaudeCompatPreset,
  getFirstReadyEngine,
  isClaudeCompatEngine,
  isEngineReady,
} from '@/lib/constants';
import type { Host, PublicCustomEngineConfig } from '@/types/musedesk';
import { buildClaudeInstallCommand, CLAUDE_INSTALL_MIRROR_CMD, CLAUDE_INSTALL_OFFICIAL_CMD } from './claudeInstallCmd';
import { ClaudeCompatPresetCard } from './ClaudeCompatPresetCard';

function makeHostWithClaudeCompat(ready: boolean): Host {
  return {
    id: 'host_1',
    name: 'Test Mac',
    kind: 'mac',
    os: 'macOS',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { installed: ready, logged: false, account: '' },
      Codex: { installed: false, logged: false, account: '' },
      Antigravity: { installed: false, logged: false, account: '' },
    },
    engineCatalog: [
      { engine: 'claude', displayName: 'Claude Code', kind: 'builtin_cli', installed: ready, loggedIn: false },
      {
        engine: 'cc-deepseek',
        displayName: 'DeepSeek CC',
        kind: 'claude_compat',
        provider: 'deepseek_cc',
        model: 'deepseek-chat',
        installed: ready,
        loggedIn: ready,
        enabled: true,
        capabilities: { supportsQuota: false, supportsTools: true, supportsThinking: true, supportsVision: true },
      },
    ],
    usage: {},
  };
}

describe('US-03E1 claude_compat presets, install commands & card rendering', () => {
  it('defaults install command to China npmmirror and toggles to official registry', () => {
    expect(buildClaudeInstallCommand(true)).toBe(CLAUDE_INSTALL_MIRROR_CMD);
    expect(buildClaudeInstallCommand(true)).toContain('--registry=https://registry.npmmirror.com');
    expect(buildClaudeInstallCommand(false)).toBe(CLAUDE_INSTALL_OFFICIAL_CMD);
    expect(buildClaudeInstallCommand(false)).not.toContain('npmmirror');
  });

  it('exposes all 6 domestic Anthropic-compatible presets', () => {
    expect(CLAUDE_COMPAT_PRESETS.map((p) => p.provider)).toEqual([
      'deepseek_cc',
      'kimi_cc',
      'zhipu_cc',
      'minimax_cc',
      'qwen_cc',
      'custom_cc',
    ]);
    expect(getClaudeCompatPreset('deepseek_cc')?.defaultBaseUrl).toBe('https://api.deepseek.com/anthropic');
    expect(getClaudeCompatPreset('qwen_cc')?.defaultBaseUrl).toBe('https://dashscope.aliyuncs.com/apps/anthropic');
    expect(isClaudeCompatEngine({ kind: 'claude_compat' })).toBe(true);
    expect(isClaudeCompatEngine({ kind: 'api_anthropic' })).toBe(false);
  });

  it('treats ready claude_compat engine as usable even when no built-in CLI is logged in', () => {
    const host = makeHostWithClaudeCompat(true);
    expect(isEngineReady(host, 'Claude')).toBe(false);
    expect(isEngineReady(host, 'cc-deepseek')).toBe(true);
    expect(getFirstReadyEngine(host)).toBe('cc-deepseek');
  });

  it('renders 6 presets, default npmmirror install command when claude missing, CC badge, and masked key only', () => {
    const host = makeHostWithClaudeCompat(false);
    const configured: PublicCustomEngineConfig[] = [
      {
        id: 'cc-deepseek',
        displayName: 'DeepSeek CC',
        kind: 'claude_compat',
        provider: 'deepseek_cc',
        baseUrl: 'https://api.deepseek.com/anthropic',
        model: 'deepseek-chat',
        hasApiKey: true,
        apiKeyPreview: 'sk-****7890',
        contextWindow: 128000,
        accentColor: '#2563eb',
        enabled: true,
        installed: false,
      },
    ];
    const html = renderToStaticMarkup(
      <ClaudeCompatPresetCard
        host={host}
        hostOnline={true}
        engines={configured}
        allCustomIds={['cc-deepseek']}
        togglingId={null}
        itemTestState={{}}
        onToggleEnabled={() => {}}
        onTestItem={() => {}}
        onRequestDelete={() => {}}
        onRefreshStatus={() => {}}
      />,
    );
    for (const p of CLAUDE_COMPAT_PRESETS) {
      expect(html).toContain(`data-testid="cc-preset-${p.provider}"`);
    }
    expect(html).toContain('--registry=https://registry.npmmirror.com');
    expect(html).toContain('CC 直连');
    expect(html).toContain('sk-****7890');
    expect(html).not.toContain('sk-secret-raw');
  });
});
