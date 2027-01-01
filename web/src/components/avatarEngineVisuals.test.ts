import { describe, expect, it } from 'vitest';
import {
  computeAvatarFontSize,
  resolveEngineLogoSpec,
  resolveEnginePillPresentation,
  resolveEngineVisualKey,
} from './avatarEngineVisuals';
import type { EngineInfo } from '@/types/musedesk';

function makeInfo(overrides: Partial<EngineInfo> = {}): EngineInfo {
  return { engine: 'claude', installed: true, loggedIn: true, ...overrides };
}

describe('avatarEngineVisuals', () => {
  it('computes avatar font sizes with multi-char minimum floor', () => {
    expect(computeAvatarFontSize('研', 40)).toBe(17);
    expect(computeAvatarFontSize('PM', 40)).toBe(13);
    expect(computeAvatarFontSize('PM', 20)).toBe(9);
  });

  it('resolves visual key from trimmed lowercase provider or backend engine id', () => {
    expect(resolveEngineVisualKey('Claude', '  DeepSeek  ')).toBe('deepseek');
    expect(resolveEngineVisualKey('Claude', '   ')).toBe('claude');
    expect(resolveEngineVisualKey('Antigravity')).toBe('antigravity');
  });

  it('resolves all 14 preset engine logos plus plugin_cli and default fallbacks', () => {
    const expected: Array<[string, string, string]> = [
      ['claude', 'from-amber-400 to-orange-500', 'sparkles'],
      ['codex', 'from-zinc-700 to-black', 'terminal'],
      ['antigravity', 'from-indigo-400 to-indigo-600', 'arrowUp'],
      ['deepseek', 'from-blue-500 to-blue-700', 'brain'],
      ['kimi', 'from-violet-500 to-purple-700', 'moon'],
      ['kimi_cli', 'from-purple-600 to-indigo-700', 'moon'],
      ['gemini_cli', 'from-blue-500 to-cyan-500', 'sparkles'],
      ['aider', 'from-emerald-600 to-teal-700', 'code'],
      ['opencode', 'from-zinc-700 to-slate-900', 'terminal'],
      ['custom_cli', 'from-teal-500 to-emerald-600', 'squareTerminal'],
      ['qwen', 'from-cyan-500 to-teal-600', 'layers'],
      ['openai', 'from-emerald-500 to-teal-600', 'cpu'],
      ['anthropic', 'from-orange-500 to-rose-600', 'sparkles'],
      ['ollama', 'from-slate-600 to-slate-800', 'server'],
    ];
    for (const [key, gradientCls, icon] of expected) {
      expect(resolveEngineLogoSpec(key)).toEqual({ gradientCls, icon });
    }
    expect(resolveEngineLogoSpec('my_cli', undefined, 'plugin_cli')).toEqual({
      gradientCls: 'from-teal-500 to-emerald-600',
      icon: 'squareTerminal',
    });
    expect(resolveEngineLogoSpec('unknown_vendor')).toEqual({
      gradientCls: 'from-sky-500 to-blue-600',
      icon: 'plug',
    });
  });

  it('builds EnginePill presentation for plugin_cli command/version/CLI, model, and fallback', () => {
    const base = { engine: 'custom_runner', kind: 'plugin_cli' as const, displayName: 'Runner' };
    const pluginCmd = resolveEnginePillPresentation(
      'custom_runner',
      makeInfo({ ...base, command: 'runner-cli', version: '1.2.0' }),
    );
    expect(pluginCmd).toMatchObject({ label: 'Runner', titleText: 'Runner (runner-cli)' });
    expect(pluginCmd.cls).toContain('text-[#0f766e]');

    const pluginVer = resolveEnginePillPresentation('custom_runner', makeInfo({ ...base, version: '2.0' }));
    expect(pluginVer.titleText).toBe('Runner (2.0)');

    const pluginDefault = resolveEnginePillPresentation('custom_runner', makeInfo(base));
    expect(pluginDefault.titleText).toBe('Runner (CLI)');

    const apiModel = resolveEnginePillPresentation(
      'ds_1',
      makeInfo({ engine: 'ds_1', provider: 'DeepSeek', displayName: 'DeepSeek', model: 'deepseek-r1' }),
    );
    expect(apiModel.titleText).toBe('DeepSeek (deepseek-r1)');
    expect(apiModel.cls).toContain('text-[#1d4ed8]');

    const bare = resolveEnginePillPresentation('Claude');
    expect(bare).toMatchObject({ label: 'Claude', titleText: 'Claude' });
    expect(bare.cls).toContain('text-[#b45309]');
  });
});
