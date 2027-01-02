import type { PLACEHOLDER_TOKENS } from '@/features/engines/engineFormHelpers';
import type { PluginCliPromptMode } from '@/types/musedesk';

export const MAX_PLUGIN_CLI_ARGS = 32;

export type PluginCliPlaceholderToken = (typeof PLACEHOLDER_TOKENS)[number];

export interface CommandSplitSuggestion {
  bin: string;
  extraArgs: string[];
}

export function insertCliPlaceholderArg(
  cliArgs: string[],
  focusedIdx: number | null,
  token: PluginCliPlaceholderToken,
): string[] | null {
  const snippet = `{{${token}}}`;
  if (focusedIdx !== null && focusedIdx >= 0 && focusedIdx < cliArgs.length) {
    const next = [...cliArgs];
    next[focusedIdx] = next[focusedIdx] ? `${next[focusedIdx]}${snippet}` : snippet;
    return next;
  }
  if (cliArgs.length < MAX_PLUGIN_CLI_ARGS) {
    return [...cliArgs, snippet];
  }
  return null;
}

export function applySplitCommandSuggestion(
  cliArgs: string[],
  suggestion: CommandSplitSuggestion,
): { cliCommand: string; cliArgs: string[] } {
  return {
    cliCommand: suggestion.bin,
    cliArgs: [...suggestion.extraArgs, ...cliArgs].slice(0, MAX_PLUGIN_CLI_ARGS),
  };
}

export function resolveMissingPromptPlaceholder(
  promptMode: PluginCliPromptMode,
  cliArgs: string[],
): '{{prompt}}' | '{{prompt_file}}' | null {
  if (promptMode === 'arg' && !cliArgs.some((a) => a.includes('{{prompt}}'))) {
    return '{{prompt}}';
  }
  if (promptMode === 'temp_file' && !cliArgs.some((a) => a.includes('{{prompt_file}}'))) {
    return '{{prompt_file}}';
  }
  return null;
}

export function resolvePromptModeDescription(
  promptMode: PluginCliPromptMode,
  pick: (zh: string, en: string) => string,
): string {
  if (promptMode === 'stdin') {
    return pick(
      '通过管道写入标准输入，适合长文本，不受系统命令行长度限制。',
      'Pipes the prompt to stdin. Safe for long text without OS argument length limits.',
    );
  }
  if (promptMode === 'arg') {
    return pick(
      '将对话内容替换到参数中的 {{prompt}} 位置，作为独立参数传入。',
      'Substitutes the prompt into the {{prompt}} argument entry directly.',
    );
  }
  return pick(
    '将对话内容写入本机 0600 临时文件并替换 {{prompt_file}}，本轮结束后自动删除。',
    'Writes the prompt to a local 0600 temp file for {{prompt_file}} and deletes it after the turn.',
  );
}
