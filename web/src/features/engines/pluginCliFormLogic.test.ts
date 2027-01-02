import { describe, expect, it } from 'vitest';
import {
  applySplitCommandSuggestion,
  insertCliPlaceholderArg,
  MAX_PLUGIN_CLI_ARGS,
  resolveMissingPromptPlaceholder,
  resolvePromptModeDescription,
} from '@/features/engines/pluginCliFormLogic';

describe('pluginCliFormLogic', () => {
  it('inserts placeholder into focused arg slot or appends up to MAX_PLUGIN_CLI_ARGS', () => {
    expect(insertCliPlaceholderArg(['--prompt='], 0, 'prompt')).toEqual(['--prompt={{prompt}}']);
    expect(insertCliPlaceholderArg(['', '--print'], 0, 'workspace')).toEqual(['{{workspace}}', '--print']);
    expect(insertCliPlaceholderArg(['--print'], null, 'prompt')).toEqual(['--print', '{{prompt}}']);
    expect(insertCliPlaceholderArg(['--print'], 5, 'session_id')).toEqual(['--print', '{{session_id}}']);
    expect(insertCliPlaceholderArg(['--print'], -1, 'prompt_file')).toEqual(['--print', '{{prompt_file}}']);

    const fullArgs = Array.from({ length: MAX_PLUGIN_CLI_ARGS }, (_, i) => `--a${i}`);
    expect(insertCliPlaceholderArg(fullArgs, null, 'prompt')).toBeNull();
    expect(insertCliPlaceholderArg(fullArgs, 0, 'prompt')?.[0]).toBe('--a0{{prompt}}');
  });

  it('prepends split suggestion extraArgs and caps total length at MAX_PLUGIN_CLI_ARGS', () => {
    const basic = applySplitCommandSuggestion(['{{prompt}}'], {
      bin: '/usr/local/bin/kimi',
      extraArgs: ['--print', '--quiet'],
    });
    expect(basic).toEqual({
      cliCommand: '/usr/local/bin/kimi',
      cliArgs: ['--print', '--quiet', '{{prompt}}'],
    });

    const existing = Array.from({ length: 31 }, (_, i) => `--x${i}`);
    const capped = applySplitCommandSuggestion(existing, {
      bin: 'kimi',
      extraArgs: ['-a', '-b', '-c'],
    });
    expect(capped.cliCommand).toBe('kimi');
    expect(capped.cliArgs).toHaveLength(MAX_PLUGIN_CLI_ARGS);
    expect(capped.cliArgs.slice(0, 4)).toEqual(['-a', '-b', '-c', '--x0']);
  });

  it('resolves missing prompt placeholder across all three prompt modes', () => {
    expect(resolveMissingPromptPlaceholder('stdin', [])).toBeNull();
    expect(resolveMissingPromptPlaceholder('arg', ['--print'])).toBe('{{prompt}}');
    expect(resolveMissingPromptPlaceholder('arg', ['--msg={{prompt}}'])).toBeNull();
    expect(resolveMissingPromptPlaceholder('temp_file', ['--print'])).toBe('{{prompt_file}}');
    expect(resolveMissingPromptPlaceholder('temp_file', ['-f', '{{prompt_file}}'])).toBeNull();
  });

  it('resolves localized description for stdin, arg, and temp_file modes', () => {
    const pickZh = (zh: string) => zh;
    const pickEn = (_zh: string, en: string) => en;

    expect(resolvePromptModeDescription('stdin', pickZh)).toContain('标准输入');
    expect(resolvePromptModeDescription('stdin', pickEn)).toContain('stdin');
    expect(resolvePromptModeDescription('arg', pickZh)).toContain('{{prompt}}');
    expect(resolvePromptModeDescription('arg', pickEn)).toContain('{{prompt}}');
    expect(resolvePromptModeDescription('temp_file', pickZh)).toContain('0600');
    expect(resolvePromptModeDescription('temp_file', pickEn)).toContain('{{prompt_file}}');
  });
});
