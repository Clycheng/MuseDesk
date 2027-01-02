import type { RefObject } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { ApiEngineAdvancedFields } from '@/features/engines/ApiEngineAdvancedFields';
import { allowsEmptyApiKey, resolveApiKeyPlaceholder } from '@/features/engines/apiEngineFormLogic';
import type { EngineFormDraft } from '@/features/engines/engineFormHelpers';
import { API_ENGINE_PRESETS, getApiEnginePreset } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { ApiEnginePreset, PublicCustomEngineConfig } from '@/types/musedesk';

export interface ApiEngineFormSectionProps {
  draft: EngineFormDraft;
  editingEngine: PublicCustomEngineConfig | null;
  slugTrimmed: string;
  slugValid: boolean;
  slugConflict: boolean;
  advancedOpen: boolean;
  advancedSectionRef: RefObject<HTMLDivElement | null>;
  onUpdateDraft: (patch: Partial<EngineFormDraft>) => void;
  onApplyPreset: (preset: ApiEnginePreset) => void;
  onToggleAdvanced: () => void;
}

const INPUT_CLASS = 'h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]';

export function ApiEngineFormSection({
  draft, editingEngine, slugTrimmed, slugValid, slugConflict,
  advancedOpen, advancedSectionRef, onUpdateDraft, onApplyPreset, onToggleAdvanced,
}: ApiEngineFormSectionProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const activeApiPreset = getApiEnginePreset(draft.provider);
  const allowsEmptyKey = allowsEmptyApiKey(draft.provider, draft.baseUrl);
  const apiKeyPlaceholder = resolveApiKeyPlaceholder(editingEngine, draft.clearApiKey, allowsEmptyKey, pick);

  return (
    <>
      {!editingEngine && (
        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('选择预设（一键填入默认接口与推荐模型）', 'Choose a preset (auto-fills endpoint & model)')}</div>
          <div className="flex flex-wrap gap-1.5">
            {API_ENGINE_PRESETS.map((p) => {
              const selected = draft.provider === p.provider;
              return (
                <button
                  key={p.provider} type="button" aria-pressed={selected} onClick={() => onApplyPreset(p)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    selected ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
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
          data-testid="engine-display-name-input" value={draft.displayName} maxLength={32}
          onChange={(e) => onUpdateDraft({ displayName: e.target.value, nameTouched: e.target.value.trim().length > 0 })}
          placeholder={pick('例如：DeepSeek', 'e.g. DeepSeek')}
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>

      <div>
        <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">{pick('兼容协议', 'Protocol')} *</div>
        <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
          {([['api_openai', pick('OpenAI 兼容', 'OpenAI-compatible')], ['api_anthropic', pick('Anthropic 兼容', 'Anthropic-compatible')]] as const).map(([k, label]) => (
            <button
              key={k} type="button" role="radio" aria-checked={draft.apiKind === k} onClick={() => onUpdateDraft({ apiKind: k })}
              className={`h-8.5 rounded-lg text-xs font-semibold transition ${draft.apiKind === k ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('接口地址 (Base URL)', 'Base URL')} *</label>
        <input
          value={draft.baseUrl} onChange={(e) => onUpdateDraft({ baseUrl: e.target.value })}
          placeholder={draft.apiKind === 'api_anthropic' ? 'https://api.anthropic.com' : 'https://api.deepseek.com/v1'}
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('模型名称', 'Model')} *</label>
        <input
          value={draft.model} onChange={(e) => onUpdateDraft({ model: e.target.value })}
          placeholder={pick('输入服务商提供的模型名称', 'Enter the model ID from your provider')}
          className={INPUT_CLASS}
        />
        {activeApiPreset && activeApiPreset.suggestedModels.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--ink-2)]">{pick('常用模型：', 'Suggested:')}</span>
            {activeApiPreset.suggestedModels.map((m) => (
              <button
                key={m} type="button" onClick={() => onUpdateDraft({ model: m })}
                className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium transition ${
                  draft.model === m ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--ink-2)]">API Key {allowsEmptyKey ? pick('（可选）', '(Optional)') : '*'}</label>
          {editingEngine?.hasApiKey && allowsEmptyKey && !draft.clearApiKey && (
            <button type="button" onClick={() => onUpdateDraft({ clearApiKey: true, apiKey: '' })} className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400">
              {pick('清除已保存的密钥', 'Clear saved key')}
            </button>
          )}
        </div>
        <div className="relative">
          <input
            type={draft.showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={draft.apiKey} placeholder={apiKeyPlaceholder}
            onChange={(e) => onUpdateDraft({ apiKey: e.target.value, ...(draft.clearApiKey ? { clearApiKey: false } : {}) })}
            className="h-10 w-full rounded-xl bg-[var(--fill-2)] pr-10 pl-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
          <button
            type="button" onClick={() => onUpdateDraft({ showKey: !draft.showKey })}
            aria-label={draft.showKey ? pick('隐藏密钥', 'Hide API key') : pick('显示密钥', 'Show API key')}
            className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            {draft.showKey ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <p className="mt-1 text-[11px] text-[var(--ink-2)]">{pick('支持 $ENV_VAR 格式，由本机运行时自动读取环境变量。', 'Supports $ENV_VAR to read from your local environment at runtime.')}</p>
      </div>

      <ApiEngineAdvancedFields
        draft={draft} editingEngine={editingEngine} slugTrimmed={slugTrimmed} slugValid={slugValid}
        slugConflict={slugConflict} advancedOpen={advancedOpen} advancedSectionRef={advancedSectionRef}
        pick={pick} onUpdateDraft={onUpdateDraft} onToggleAdvanced={onToggleAdvanced}
      />
    </>
  );
}
