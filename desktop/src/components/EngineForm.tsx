import { useState, type FormEvent } from 'react';
import type { PublicApiEngine, PureApiEngineKind, UpsertApiEngineInput } from '../api';
import {
  API_ENGINE_PRESETS,
  isLoopbackApiUrl,
  validateApiBaseUrl,
  validateEngineId,
  type ApiEnginePreset,
} from '../enginePresets';
import { extractErrorMessage } from '../validation';

interface EngineFormProps {
  editing: PublicApiEngine | null;
  existingIds: string[];
  onSubmit: (input: UpsertApiEngineInput) => Promise<void>;
  onCancel: () => void;
}

function pickUniqueSlug(base: string, existingIds: string[]): string {
  const taken = new Set(existingIds.map((id) => id.toLowerCase()));
  if (!taken.has(base)) {
    return base;
  }
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return `${base}-custom`;
}

export function EngineForm({ editing, existingIds, onSubmit, onCancel }: EngineFormProps) {
  const initialPreset = editing
    ? API_ENGINE_PRESETS.find((p) => p.provider === editing.provider) ?? API_ENGINE_PRESETS[0]
    : API_ENGINE_PRESETS[0];

  const [provider, setProvider] = useState(editing?.provider ?? initialPreset.provider);
  const [id, setId] = useState(() =>
    editing ? editing.id : pickUniqueSlug(initialPreset.defaultSlug, existingIds),
  );
  const [displayName, setDisplayName] = useState(editing?.displayName ?? initialPreset.labelZh);
  const [kind, setKind] = useState<PureApiEngineKind>(
    editing?.kind === 'api_anthropic' ? 'api_anthropic' : initialPreset.kind,
  );
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? initialPreset.defaultBaseUrl);
  const [model, setModel] = useState(editing?.model ?? initialPreset.defaultModel);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [accentColor, setAccentColor] = useState(editing?.accentColor ?? initialPreset.accentColor);
  const [contextWindow, setContextWindow] = useState(
    editing?.contextWindow ?? initialPreset.defaultContextWindow,
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activePreset = API_ENGINE_PRESETS.find((p) => p.provider === provider);
  const allowEmptyKey =
    Boolean(editing?.hasApiKey) ||
    Boolean(activePreset?.allowEmptyKey) ||
    isLoopbackApiUrl(baseUrl);

  function applyPreset(preset: ApiEnginePreset) {
    setError(null);
    setProvider(preset.provider);
    setDisplayName(preset.provider === 'custom' ? '' : preset.labelZh);
    setId(pickUniqueSlug(preset.defaultSlug, existingIds));
    setKind(preset.kind);
    setBaseUrl(preset.defaultBaseUrl);
    setModel(preset.defaultModel);
    setAccentColor(preset.accentColor);
    setContextWindow(preset.defaultContextWindow);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const idCheck = validateEngineId(id);
    if (!idCheck.ok) {
      setError(idCheck.error);
      return;
    }
    const cleanName = displayName.trim();
    if (!cleanName) {
      setError('请填写显示名称（例如 DeepSeek）');
      return;
    }
    const urlCheck = validateApiBaseUrl(baseUrl);
    if (!urlCheck.ok) {
      setError(urlCheck.error);
      return;
    }
    const cleanModel = model.trim();
    if (!cleanModel) {
      setError('请填写模型名称（例如 deepseek-chat）');
      return;
    }
    const cleanKey = apiKey.trim();
    if (!cleanKey && !allowEmptyKey) {
      setError('请填写 API Key（本地 Ollama 或 127.0.0.1 接口可留空）');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        id: idCheck.value,
        displayName: cleanName,
        kind,
        provider: provider.trim() || 'custom',
        baseUrl: urlCheck.value,
        model: cleanModel,
        apiKey: cleanKey,
        contextWindow,
        accentColor,
        enabled: editing ? editing.enabled : true,
        enableTools: editing ? editing.enableTools : true,
      });
      setApiKey('');
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="engine-form-box" onSubmit={handleSubmit} noValidate>
      {!editing && (
        <div className="preset-row" role="group" aria-label="模型预设">
          {API_ENGINE_PRESETS.map((preset) => (
            <button
              key={preset.provider}
              type="button"
              className={`preset-chip ${provider === preset.provider ? 'active' : ''}`}
              disabled={submitting}
              onClick={() => applyPreset(preset)}
            >
              <span className="accent-dot" style={{ background: preset.accentColor }} />
              {preset.labelZh}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <span className="alert-text">{error}</span>
        </div>
      )}

      <div className="form-grid">
        <label className="field">
          <span className="field-label">显示名称</span>
          <input
            type="text"
            name="engineDisplayName"
            className="input"
            placeholder="例如 DeepSeek"
            value={displayName}
            disabled={submitting}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>

        <label className="field">
          <span className="field-label">引擎 ID（小写字母/数字）</span>
          <input
            type="text"
            name="engineId"
            className="input mono"
            placeholder="例如 deepseek"
            value={id}
            disabled={submitting || Boolean(editing)}
            onChange={(e) => setId(e.target.value)}
          />
        </label>

        <label className="field">
          <span className="field-label">模型名</span>
          <input
            type="text"
            name="engineModel"
            className="input mono"
            placeholder="例如 deepseek-chat"
            value={model}
            disabled={submitting}
            onChange={(e) => setModel(e.target.value)}
          />
          {activePreset && activePreset.suggestedModels.length > 0 && (
            <div className="model-chips">
              {activePreset.suggestedModels.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="model-chip"
                  disabled={submitting}
                  onClick={() => setModel(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </label>

        <label className="field">
          <span className="field-label">接口协议</span>
          <select
            name="engineKind"
            className="input"
            value={kind}
            disabled={submitting}
            onChange={(e) =>
              setKind(e.target.value === 'api_anthropic' ? 'api_anthropic' : 'api_openai')
            }
          >
            <option value="api_openai">OpenAI 兼容（api_openai）</option>
            <option value="api_anthropic">Anthropic 原生（api_anthropic）</option>
          </select>
        </label>

        <label className="field field-full">
          <span className="field-label">接口地址（Base URL）</span>
          <input
            type="url"
            name="engineBaseUrl"
            className="input mono"
            placeholder="https://api.deepseek.com/v1"
            value={baseUrl}
            disabled={submitting}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </label>

        <div className="field field-full">
          <label className="field-label" htmlFor="engine-api-key-input">
            API Key
            {editing?.hasApiKey && `（留空保留已存 Key：${editing.apiKeyPreview}）`}
            {!editing && allowEmptyKey && '（本地模型可留空）'}
          </label>
          <div className="input-row">
            <input
              id="engine-api-key-input"
              type={showKey ? 'text' : 'password'}
              name="engineApiKey"
              className="input mono"
              autoComplete="off"
              spellCheck={false}
              placeholder={editing?.hasApiKey ? '如需更换请输入新 Key，否则留空' : '粘贴 sk-...'}
              value={apiKey}
              disabled={submitting}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={submitting || !apiKey}
              onClick={() => setShowKey((prev) => !prev)}
            >
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>
        </div>
      </div>

      <div className="action-row" style={{ marginTop: 14 }}>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? '保存并应用…' : editing ? '保存修改' : '保存并启用'}
        </button>
        <button type="button" className="btn" disabled={submitting} onClick={onCancel}>
          取消
        </button>
        <span className="inline-note">Key 仅以 0600 权限存于本机 engines.json，绝不回传明文</span>
      </div>
    </form>
  );
}
