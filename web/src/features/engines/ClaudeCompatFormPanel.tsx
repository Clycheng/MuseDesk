import { Eye, EyeOff, Loader2, Plug, ShieldCheck } from 'lucide-react';
import { mergeAvailableModels } from '@/features/engines/engineModelHelpers';
import { EngineModelPicker } from '@/features/engines/EngineModelPicker';
import { useT } from '@/lib/i18n';
import { fetchEngineModelsAction } from '@/stores/slices/engineModelsAction';
import type { ClaudeCompatPreset } from '@/types/musedesk';
import type { ClaudeCompatFormState, CompatTestState } from './claudeCompatHelpers';

export interface ClaudeCompatFormPanelProps {
  form: ClaudeCompatFormState;
  activePreset?: ClaudeCompatPreset;
  showKey: boolean;
  advancedOpen: boolean;
  saving: boolean;
  formError: string | null;
  testState: CompatTestState;
  hostOnline: boolean;
  onPatchForm: (patch: Partial<ClaudeCompatFormState>) => void;
  onToggleShowKey: () => void;
  onToggleAdvanced: () => void;
  onCancel: () => void;
  onTest: () => void;
  onSave: () => void;
}

export function ClaudeCompatFormPanel({
  form, activePreset, showKey, advancedOpen, saving, formError, testState, hostOnline,
  onPatchForm, onToggleShowKey, onToggleAdvanced, onCancel, onTest, onSave,
}: ClaudeCompatFormPanelProps) {
  const { pick } = useT();
  const modelOptions = mergeAvailableModels(testState.models, activePreset?.suggestedModels, form.model);

  return (
    <div data-testid="claude-compat-form" className="space-y-2.5 rounded-xl bg-[var(--surface-solid)] p-3.5 ring-1 ring-amber-500/35">
      <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
        <ShieldCheck size={13} className="shrink-0" />
        <span>{pick('复用原生 Claude Code 全能力，隔离运行不污染本机 Claude 登录态与 ~/.claude', 'Runs native Claude Code in isolated env without touching ~/.claude or your native login.')}</span>
      </div>
      <input value={form.displayName} onChange={(e) => onPatchForm({ displayName: e.target.value })} placeholder={pick('名称（如 DeepSeek CC）', 'Display name')} className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
      <EngineModelPicker
        value={form.model}
        onChange={(model) => onPatchForm({ model })}
        options={modelOptions}
        hostOnline={hostOnline}
        compact
        testIdPrefix="cc-engine-model"
        placeholder={pick('模型名（如 deepseek-chat）', 'Model name')}
        onFetchModels={() =>
          fetchEngineModelsAction({
            id: form.editing?.id,
            kind: 'claude_compat',
            provider: form.provider,
            baseUrl: form.baseUrl,
            apiKey: form.apiKey,
            model: form.model,
          })
        }
      />
      <input value={form.baseUrl} onChange={(e) => onPatchForm({ baseUrl: e.target.value })} placeholder="https://api.deepseek.com/anthropic" className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
      <div className="relative">
        <input
          type={showKey ? 'text' : 'password'}
          value={form.apiKey}
          onChange={(e) => onPatchForm({ apiKey: e.target.value })}
          placeholder={form.editing ? pick('留空保持原 Key（或输入新 Key / $ENV_VAR）', 'Leave blank to keep existing key') : pick('API Key（支持 $ENV_VAR 引用本机环境变量）', 'API Key or $ENV_VAR')}
          className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 pr-9 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
        />
        <button type="button" onClick={onToggleShowKey} aria-label="toggle key" className="absolute top-1.5 right-2 inline-flex h-6 w-6 items-center justify-center text-[var(--ink-2)]">
          {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      </div>
      <button type="button" onClick={onToggleAdvanced} className="text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]">
        {advancedOpen ? pick('收起高级选项', 'Hide advanced') : pick('展开高级选项（slug / 上下文窗口）', 'Advanced (slug / context)')}
      </button>
      {advancedOpen && (
        <div className="grid gap-2 sm:grid-cols-2">
          <input disabled={Boolean(form.editing)} value={form.slug} onChange={(e) => onPatchForm({ slug: e.target.value })} placeholder="cc-deepseek" className="h-8 rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none disabled:opacity-60" />
          <input value={form.contextWindow} onChange={(e) => onPatchForm({ contextWindow: e.target.value })} placeholder="128000" className="h-8 rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none" />
        </div>
      )}
      {formError && <p className="text-[11.5px] font-medium text-red-500">{formError}</p>}
      {testState.status === 'ok' && (
        <p className="text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400">
          {pick(`连通正常（${testState.latencyMs ?? 0}ms${testState.version ? ` · ${testState.version}` : ''}）`, `Connected (${testState.latencyMs ?? 0}ms)`)}
        </p>
      )}
      {testState.status === 'error' && <p className="text-[11.5px] font-medium text-red-500">{testState.error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="h-8 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)]">{pick('取消', 'Cancel')}</button>
        <button type="button" disabled={testState.status === 'testing' || !hostOnline} onClick={onTest} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)]">
          {testState.status === 'testing' ? <Loader2 size={12} className="animate-spin" /> : <Plug size={12} />}
          <span>{pick('测试连通性', 'Test')}</span>
        </button>
        <button type="button" disabled={saving || !hostOnline} onClick={onSave} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#0071e3] px-3.5 text-xs font-semibold text-white disabled:opacity-50">
          {saving && <Loader2 size={12} className="animate-spin" />}
          <span>{pick('保存并热生效', 'Save & Activate')}</span>
        </button>
      </div>
    </div>
  );
}
