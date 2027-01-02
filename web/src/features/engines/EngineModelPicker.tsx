import { useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { mergeAvailableModels, validateClientModelName } from '@/features/engines/engineModelHelpers';
import { useT } from '@/lib/i18n';

export interface EngineModelFetchOutcome {
  models: string[];
  source?: 'builtin' | 'live' | 'preset';
  warning?: string;
  error?: string;
}

export interface EngineModelPickerProps {
  value: string;
  onChange: (nextModel: string) => void;
  options: readonly string[];
  label?: string;
  placeholder?: string;
  allowEmptyDefault?: boolean;
  defaultModelHint?: string;
  hostOnline?: boolean;
  compact?: boolean;
  testIdPrefix?: string;
  onFetchModels?: () => Promise<EngineModelFetchOutcome>;
}

export function EngineModelPicker({
  value, onChange, options, label, placeholder, allowEmptyDefault = false,
  defaultModelHint, hostOnline = true, compact = false, testIdPrefix = 'engine-model', onFetchModels,
}: EngineModelPickerProps) {
  const { pick } = useT();
  const [fetching, setFetching] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [statusHint, setStatusHint] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const mergedOptions = mergeAvailableModels(fetchedModels, options, value);
  const validation = validateClientModelName(value);
  const inputH = compact ? 'h-8.5' : 'h-10';
  const surfaceBg = compact ? 'bg-[var(--surface-solid)]' : 'bg-[var(--fill-2)] focus:bg-[var(--surface-solid)]';

  const handleFetch = async () => {
    if (!onFetchModels || !hostOnline || fetching) return;
    setFetching(true);
    setStatusHint(null);
    try {
      const res = await onFetchModels();
      if (res.error) {
        setStatusHint({ tone: 'err', text: res.error });
      } else {
        setFetchedModels(res.models);
        if (res.warning) {
          setStatusHint({ tone: 'warn', text: pick(`在线探测受限，已回退推荐列表（${res.warning}）`, `Live probe fallback (${res.warning})`) });
        } else if (res.models.length > 0) {
          const srcLabel = res.source === 'live' ? pick('实时拉取', 'live') : res.source === 'builtin' ? pick('官方内置', 'built-in') : pick('推荐目录', 'preset');
          setStatusHint({ tone: 'ok', text: pick(`已加载 ${res.models.length} 个可用模型（${srcLabel}）`, `Loaded ${res.models.length} model(s) (${srcLabel})`) });
        } else {
          setStatusHint({ tone: 'warn', text: pick('接口未返回模型列表，可手动输入模型名', 'No models returned; enter model ID manually') });
        }
      }
    } finally {
      setFetching(false);
    }
  };

  return (
    <div data-testid={`${testIdPrefix}-picker`} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
          {label || (allowEmptyDefault ? pick('指定模型（可选）', 'Model Override (Optional)') : `${pick('模型名称', 'Model')} *`)}
        </label>
        {onFetchModels && (
          <button
            type="button" data-testid={`${testIdPrefix}-fetch-btn`} disabled={!hostOnline || fetching} onClick={() => void handleFetch()}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45 dark:text-[#60a5fa]"
          >
            {fetching ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            <span>{fetching ? pick('拉取中…', 'Fetching…') : pick('拉取可用模型', 'Fetch Models')}</span>
          </button>
        )}
      </div>

      {mergedOptions.length > 0 && (
        <select
          aria-label={label || pick('选择模型', 'Select model')} data-testid={`${testIdPrefix}-select`}
          value={mergedOptions.includes(value.trim()) ? value.trim() : ''}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputH} w-full rounded-xl ${surfaceBg} px-3 font-mono text-xs text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent)]`}
        >
          {allowEmptyDefault ? (
            <option value="">
              {defaultModelHint ? pick(`跟随引擎默认（${defaultModelHint}）`, `Engine default (${defaultModelHint})`) : pick('跟随引擎默认模型', 'Use engine default model')}
            </option>
          ) : (
            <option value="">{pick('从可用列表选择，或在下方自定义输入…', 'Pick a model or type a custom ID below…')}</option>
          )}
          {mergedOptions.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
      )}

      <input
        data-testid={`${testIdPrefix}-input`} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder || (allowEmptyDefault ? pick('留空则使用引擎默认模型，或直接输入自定义模型 ID', 'Leave blank for default, or enter custom model ID') : pick('输入服务商提供的模型名称', 'Enter the model ID from your provider'))}
        className={`${inputH} w-full rounded-xl ${surfaceBg} px-3 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]`}
      />

      {mergedOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {allowEmptyDefault && value.trim() && (
            <button
              type="button" onClick={() => onChange('')}
              className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              {pick('恢复默认', 'Default')}
            </button>
          )}
          {mergedOptions.slice(0, 6).map((m) => (
            <button
              key={m} type="button" onClick={() => onChange(m)}
              className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium transition ${
                value.trim() === m
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                  : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      )}

      {!validation.ok && (
        <p className="text-[11px] font-medium text-red-500">
          {validation.reason === 'leading_dash'
            ? pick('模型名不能以「-」开头', 'Model name cannot start with "-"')
            : validation.reason === 'too_long'
              ? pick('模型名长度不能超过 128 个字符', 'Model name must be <= 128 chars')
              : pick('模型名不能包含空格、引号或控制字符', 'Model name cannot contain spaces, quotes, or control chars')}
        </p>
      )}

      {statusHint && (
        <p className={`text-[11px] ${statusHint.tone === 'err' ? 'text-red-500' : statusHint.tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
          {statusHint.text}
        </p>
      )}
    </div>
  );
}
