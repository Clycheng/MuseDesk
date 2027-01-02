import type { EngineFormDraft } from '@/features/engines/engineFormHelpers';
import {
  MAX_PLUGIN_CLI_ARGS,
  resolveMissingPromptPlaceholder,
  resolvePromptModeDescription,
} from '@/features/engines/pluginCliFormLogic';
import { useT } from '@/lib/i18n';

export interface PluginCliDeliveryFieldsProps {
  draft: EngineFormDraft;
  onUpdateDraft: (patch: Partial<EngineFormDraft>) => void;
}

export function PluginCliDeliveryFields({ draft, onUpdateDraft }: PluginCliDeliveryFieldsProps) {
  const { pick } = useT();
  const missingPlaceholder = resolveMissingPromptPlaceholder(draft.cliPromptMode, draft.cliArgs);

  return (
    <>
      <div>
        <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">{pick('Prompt 传递方式', 'Prompt Delivery')} *</div>
        <div role="radiogroup" data-testid="plugin-cli-prompt-mode" className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--fill)] p-1">
          {([
            ['stdin', pick('标准输入 (stdin)', 'Standard Input (stdin)'), pick('stdin', 'stdin')],
            ['arg', pick('命令行参数', 'CLI Arg'), pick('参数', 'Arg')],
            ['temp_file', pick('临时文件', 'Temp File'), pick('临时文件', 'Temp File')],
          ] as const).map(([mode, desktopLbl, mobileLbl]) => (
            <button
              key={mode} type="button" role="radio" data-testid={`plugin-cli-prompt-mode-${mode}`}
              aria-checked={draft.cliPromptMode === mode} onClick={() => onUpdateDraft({ cliPromptMode: mode })}
              className={`h-8.5 rounded-lg px-1.5 text-xs font-semibold transition ${
                draft.cliPromptMode === mode ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <span className="sm:hidden">{mobileLbl}</span>
              <span className="hidden sm:inline">{desktopLbl}</span>
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-[var(--ink-2)]">
          {resolvePromptModeDescription(draft.cliPromptMode, pick)}
        </p>
        {missingPlaceholder && (
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
            <span>{pick(`参数数组中尚未包含 ${missingPlaceholder} 占位符`, `Arguments do not include ${missingPlaceholder} yet`)}</span>
            <button
              type="button"
              onClick={() => draft.cliArgs.length < MAX_PLUGIN_CLI_ARGS && onUpdateDraft({ cliArgs: [...draft.cliArgs, missingPlaceholder] })}
              className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink)] ring-1 ring-black/8 dark:ring-white/12"
            >
              + {pick(`插入 ${missingPlaceholder}`, `Insert ${missingPlaceholder}`)}
            </button>
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">{pick('输出解析模式', 'Output Mode')} *</div>
        <div role="radiogroup" data-testid="plugin-cli-output-mode" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
          {([['plain_stream', pick('纯文本流', 'Plain Stream')], ['jsonl', pick('JSONL 事件流', 'JSONL Stream')]] as const).map(([mode, label]) => (
            <button
              key={mode} type="button" role="radio" data-testid={`plugin-cli-output-mode-${mode}`}
              aria-checked={draft.cliOutputMode === mode} onClick={() => onUpdateDraft({ cliOutputMode: mode })}
              className={`h-8.5 rounded-lg text-xs font-semibold transition ${
                draft.cliOutputMode === mode ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {draft.cliOutputMode === 'jsonl' && (
          <div className="mt-2">
            <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('文本字段路径（可选）', 'Text Field Path (Optional)')}</label>
            <input
              data-testid="plugin-cli-jsonl-field-input"
              value={draft.cliJsonlTextField}
              onChange={(e) => onUpdateDraft({ cliJsonlTextField: e.target.value })}
              maxLength={128}
              spellCheck={false}
              placeholder={pick('留空自动识别 delta / text / content / result，或填如 message.content', 'Auto-detects delta / text / content / result, or e.g. message.content')}
              className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
        )}
      </div>
    </>
  );
}
