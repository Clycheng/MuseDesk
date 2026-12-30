import type { RefObject } from 'react';
import { ChevronDown, Eye, EyeOff } from 'lucide-react';
import type { EngineFormDraft } from '@/features/engines/engineFormHelpers';
import { API_ENGINE_PRESETS, getApiEnginePreset, isLocalEndpointUrl } from '@/lib/constants';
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

export function ApiEngineFormSection({
  draft, editingEngine, slugTrimmed, slugValid, slugConflict,
  advancedOpen, advancedSectionRef, onUpdateDraft, onApplyPreset, onToggleAdvanced,
}: ApiEngineFormSectionProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const activeApiPreset = getApiEnginePreset(draft.provider);
  const allowsEmptyKey = draft.provider === 'ollama' || isLocalEndpointUrl(draft.baseUrl);

  return (
    <>
      {!editingEngine && (
        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">
            {pick('选择预设（一键填入默认接口与推荐模型）', 'Choose a preset (auto-fills endpoint & model)')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {API_ENGINE_PRESETS.map((p) => {
              const selected = draft.provider === p.provider;
              return (
                <button
                  key={p.provider} type="button" aria-pressed={selected} onClick={() => onApplyPreset(p)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    selected
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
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
          placeholder={pick('例如：DeepSeek', 'e.g. DeepSeek')}
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>

      <div>
        <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">{pick('兼容协议', 'Protocol')} *</div>
        <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
          {([['api_openai', pick('OpenAI 兼容', 'OpenAI-compatible')], ['api_anthropic', pick('Anthropic 兼容', 'Anthropic-compatible')]] as const).map(([k, label]) => (
            <button
              key={k} type="button" role="radio" aria-checked={draft.apiKind === k}
              onClick={() => onUpdateDraft({ apiKind: k })}
              className={`h-8.5 rounded-lg text-xs font-semibold transition ${
                draft.apiKind === k ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('接口地址 (Base URL)', 'Base URL')} *</label>
        <input
          value={draft.baseUrl}
          onChange={(e) => onUpdateDraft({ baseUrl: e.target.value })}
          placeholder={draft.apiKind === 'api_anthropic' ? 'https://api.anthropic.com' : 'https://api.deepseek.com/v1'}
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('模型名称', 'Model')} *</label>
        <input
          value={draft.model}
          onChange={(e) => onUpdateDraft({ model: e.target.value })}
          placeholder={pick('输入服务商提供的模型名称', 'Enter the model ID from your provider')}
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
        {activeApiPreset && activeApiPreset.suggestedModels.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--ink-2)]">{pick('常用模型：', 'Suggested:')}</span>
            {activeApiPreset.suggestedModels.map((m) => (
              <button
                key={m} type="button" onClick={() => onUpdateDraft({ model: m })}
                className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium transition ${
                  draft.model === m
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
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
          <label className="text-xs font-semibold text-[var(--ink-2)]">
            API Key {allowsEmptyKey ? pick('（可选）', '(Optional)') : '*'}
          </label>
          {editingEngine?.hasApiKey && allowsEmptyKey && !draft.clearApiKey && (
            <button
              type="button"
              onClick={() => onUpdateDraft({ clearApiKey: true, apiKey: '' })}
              className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
            >
              {pick('清除已保存的密钥', 'Clear saved key')}
            </button>
          )}
        </div>
        <div className="relative">
          <input
            type={draft.showKey ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            value={draft.apiKey}
            onChange={(e) => onUpdateDraft({ apiKey: e.target.value, ...(draft.clearApiKey ? { clearApiKey: false } : {}) })}
            placeholder={
              editingEngine
                ? draft.clearApiKey
                  ? pick('将清除已保存密钥（本地端点可留空）', 'Saved key will be cleared (optional locally)')
                  : editingEngine.hasApiKey
                    ? pick(`已保存（${editingEngine.apiKeyPreview || '****'}），留空保持原密钥不变`, `Saved (${editingEngine.apiKeyPreview || '****'}) — leave blank to keep current key`)
                    : pick('当前未配置密钥（本地端点可留空）', 'No key set (optional for local endpoints)')
                : allowsEmptyKey
                  ? pick('本地端点可留空，如设置了鉴权也可填写', 'Optional for local endpoints')
                  : pick('输入 API Key，或填写 $DEEPSEEK_API_KEY 引用本机环境变量', 'Enter API key or $DEEPSEEK_API_KEY for a local env var')
            }
            className="h-10 w-full rounded-xl bg-[var(--fill-2)] pr-10 pl-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
          <button
            type="button"
            onClick={() => onUpdateDraft({ showKey: !draft.showKey })}
            aria-label={draft.showKey ? pick('隐藏密钥', 'Hide API key') : pick('显示密钥', 'Show API key')}
            className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            {draft.showKey ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <p className="mt-1 text-[11px] text-[var(--ink-2)]">
          {pick('支持 $ENV_VAR 格式，由本机运行时自动读取环境变量。', 'Supports $ENV_VAR to read from your local environment at runtime.')}
        </p>
      </div>

      <div className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55 px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-[var(--ink)]">{pick('本机工作区工具 (Tool Calling)', 'Local Workspace Tools (Tool Calling)')}</div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '允许模型在当前工作区安全范围内读写文件、按需加载 Skill、检索记忆与受审批运行命令。若目标模型不支持工具调用，运行时会自动回退纯对话。',
              'Lets the model read/edit workspace files, load skills on demand, search memory, and run approved commands within safety guards. Models without tool support automatically fall back to plain chat.',
            )}
          </p>
        </div>
        <button
          type="button" role="switch" data-testid="engine-enable-tools-switch" aria-checked={draft.enableTools}
          aria-label={pick('本机工作区工具 (Tool Calling)', 'Local Workspace Tools (Tool Calling)')}
          onClick={() => onUpdateDraft({ enableTools: !draft.enableTools })}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition ${
            draft.enableTools ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]' : 'bg-[var(--fill)] text-[var(--ink-2)]'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${draft.enableTools ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
          <span>{draft.enableTools ? pick('开启', 'On') : pick('关闭', 'Off')}</span>
        </button>
      </div>

      <div ref={advancedSectionRef} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3.5 py-2.5">
        <button type="button" onClick={onToggleAdvanced} className="flex w-full items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
          <span>
            {pick(
              `高级设置（引擎标识 ${slugTrimmed || '自动'} · 上下文窗口 ${draft.contextWindow || '128000'}）`,
              `Advanced (ID: ${slugTrimmed || 'auto'} · Context: ${draft.contextWindow || '128000'})`,
            )}
          </span>
          <ChevronDown size={14} className={`transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
        </button>
        {advancedOpen && (
          <div className="mt-3 space-y-3 border-t border-[var(--sep)] pt-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('引擎标识 (ID)', 'Engine ID')}</label>
              <input
                value={draft.slug}
                readOnly={Boolean(editingEngine)}
                onChange={(e) => onUpdateDraft({ slug: e.target.value.toLowerCase() })}
                className={`h-9 w-full rounded-xl px-3 font-mono text-xs outline-none ${
                  editingEngine
                    ? 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)]'
                    : 'bg-[var(--surface-solid)] ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10'
                }`}
              />
              {!editingEngine && (!slugValid || slugConflict) && (
                <p className="mt-1 text-[11px] text-[#b91c1c] dark:text-[#fca5a5]">
                  {slugConflict
                    ? pick('该引擎标识已被使用，请换一个', 'This engine ID is already taken')
                    : pick('仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名', 'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs')}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('上下文窗口 (Tokens)', 'Context Window (Tokens)')}</label>
              <input
                type="number" min={4096} max={2000000} value={draft.contextWindow}
                onChange={(e) => onUpdateDraft({ contextWindow: e.target.value })}
                className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
              />
              <p className="mt-1 text-[11px] text-[var(--ink-2)]">{pick('用于计算上下文容量条，不了解可保持默认。', 'Used for the context usage bar. Keep default if unsure.')}</p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
