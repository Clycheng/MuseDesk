import type { MutableRefObject } from 'react';
import { ArgsArrayEditor } from '@/features/engines/ArgsArrayEditor';
import {
  detectCommandWithFlags,
  type EngineFormDraft,
  PLACEHOLDER_TOKENS,
} from '@/features/engines/engineFormHelpers';
import { PluginCliDeliveryFields } from '@/features/engines/PluginCliDeliveryFields';
import {
  applySplitCommandSuggestion,
  insertCliPlaceholderArg,
  MAX_PLUGIN_CLI_ARGS,
} from '@/features/engines/pluginCliFormLogic';
import { PLUGIN_CLI_PRESETS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { PluginCliPreset, PublicCustomEngineConfig } from '@/types/musedesk';

export interface PluginCliFormSectionProps {
  draft: EngineFormDraft;
  editingEngine: PublicCustomEngineConfig | null;
  focusedArgIdxRef: MutableRefObject<number | null>;
  onUpdateDraft: (patch: Partial<EngineFormDraft>) => void;
  onApplyPreset: (preset: PluginCliPreset) => void;
}

export function PluginCliFormSection({
  draft, editingEngine, focusedArgIdxRef, onUpdateDraft, onApplyPreset,
}: PluginCliFormSectionProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const commandSplitSuggestion = detectCommandWithFlags(draft.cliCommand);

  const insertPlaceholderToken = (token: (typeof PLACEHOLDER_TOKENS)[number]) => {
    const nextArgs = insertCliPlaceholderArg(draft.cliArgs, focusedArgIdxRef.current, token);
    if (nextArgs) onUpdateDraft({ cliArgs: nextArgs });
  };

  return (
    <>
      {!editingEngine && (
        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">
            {pick('选择 CLI 预设（一键填入推荐命令与参数，保存前可自由调整）', 'Choose a CLI preset (auto-fills command & args; editable before saving)')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PLUGIN_CLI_PRESETS.map((p) => {
              const selected = draft.provider === p.provider;
              return (
                <button
                  key={p.provider} type="button" data-testid={`plugin-cli-preset-${p.provider}`}
                  aria-pressed={selected} onClick={() => onApplyPreset(p)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    selected
                      ? 'bg-teal-500/14 text-[#0f766e] ring-1 ring-[#0f766e]/40 dark:bg-teal-500/20 dark:text-[#5eead4]'
                      : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.accentColor }} />
                  <span>{isEn ? p.labelEn : p.labelZh}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('显示名称', 'Display Name')} *</label>
        <input
          data-testid="engine-display-name-input"
          value={draft.displayName}
          onChange={(e) => onUpdateDraft({ displayName: e.target.value, nameTouched: e.target.value.trim().length > 0 })}
          maxLength={32}
          placeholder={pick('例如：Kimi CLI', 'e.g. Kimi CLI')}
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('可执行命令', 'Executable Command')} *</label>
        <input
          data-testid="plugin-cli-command-input"
          value={draft.cliCommand}
          onChange={(e) => onUpdateDraft({ cliCommand: e.target.value })}
          maxLength={260}
          spellCheck={false}
          placeholder={pick('命令名或绝对路径，如 kimi、gemini、/usr/local/bin/my-cli', 'Binary name or full path, e.g. kimi, gemini, /usr/local/bin/my-cli')}
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
        <p className="mt-1 text-[11px] text-[var(--ink-2)]">
          {pick('仅填程序名或绝对路径，不要在框里拼参数；参数请在下方逐项填写。', 'Enter only the binary name or absolute path; add flags in the argument list below.')}
        </p>
        {commandSplitSuggestion && (
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
            <span>{pick('检测到命令中包含参数，建议将参数移入下方参数数组', 'Arguments detected in command. Move them to the arguments list below.')}</span>
            <button
              type="button"
              onClick={() => onUpdateDraft(applySplitCommandSuggestion(draft.cliArgs, commandSplitSuggestion))}
              className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)] ring-1 ring-black/8 dark:ring-white/12"
            >
              {pick('拆分为命令与参数', 'Split command & args')}
            </button>
          </div>
        )}
      </div>

      <div>
        <ArgsArrayEditor
          label={pick('固定参数数组（每行 1 个独立参数）', 'Arguments Array (one argument per row)')}
          items={draft.cliArgs}
          onChange={(cliArgs) => onUpdateDraft({ cliArgs })}
          maxItems={MAX_PLUGIN_CLI_ARGS}
          placeholder={pick('例如：--print 或 {{prompt}}', 'e.g. --print or {{prompt}}')}
          listTestId="plugin-cli-args-list"
          inputTestIdPrefix="plugin-cli-arg-input"
          removeTestIdPrefix="plugin-cli-arg-remove"
          addTestId="plugin-cli-arg-add"
          onFocusIndex={(idx) => { focusedArgIdxRef.current = idx; }}
          addLabel={pick('添加参数', 'Add Arg')}
          limitLabel={pick('最多 32 项参数', 'Up to 32 arguments')}
          removeAriaLabel={(idx) => pick(`删除第 ${idx + 1} 项参数`, `Remove argument ${idx + 1}`)}
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--ink-2)]">{pick('插入占位符：', 'Insert placeholder:')}</span>
          {PLACEHOLDER_TOKENS.map((token) => (
            <button
              key={token} type="button" data-testid={`plugin-cli-placeholder-${token}`}
              onClick={() => insertPlaceholderToken(token)}
              className="rounded-full bg-[var(--fill-2)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] dark:ring-white/10"
            >
              {`{{${token}}}`}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-[var(--ink-2)]">
          {pick('每个输入框对应 1 个独立进程参数，直接传给系统执行，不经过 Shell 解释。', 'Each row is passed directly as an OS argument without shell interpolation.')}
        </p>
      </div>

      <PluginCliDeliveryFields draft={draft} onUpdateDraft={onUpdateDraft} />
    </>
  );
}
