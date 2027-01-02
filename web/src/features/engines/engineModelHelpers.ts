import { getEngineInfo, toBackendEngineId, toUIEngineKey } from '@/lib/constants';
import type { EngineKey, Host, PublicCustomEngineConfig } from '@/types/musedesk';

export const BUILTIN_CLI_MODELS: Record<string, readonly string[]> = {
  claude: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
  codex: ['gpt-5.4', 'gpt-5.3-codex', 'o3'],
  antigravity: ['gemini-2.5-pro', 'gemini-2.5-flash'],
};

export const PROVIDER_RECOMMENDED_MODELS: Record<string, readonly string[]> = {
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  deepseek_cc: ['deepseek-chat', 'deepseek-reasoner'],
  kimi: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview', 'moonshot-v1-128k'],
  kimi_cc: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview', 'moonshot-v1-128k'],
  moonshot: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview', 'moonshot-v1-128k'],
  glm: ['glm-4.7', 'glm-4.5-air', 'glm-4-plus'],
  glm_cc: ['glm-4.7', 'glm-4.5-air', 'glm-4-plus'],
  zhipu: ['glm-4.7', 'glm-4.5-air', 'glm-4-plus'],
  zhipu_cc: ['glm-4.7', 'glm-4.5-air', 'glm-4-plus'],
  qwen: ['qwen3-coder-plus', 'qwen-max', 'qwen-plus'],
  qwen_cc: ['qwen3-coder-plus', 'qwen-max', 'qwen-plus'],
  dashscope: ['qwen3-coder-plus', 'qwen-max', 'qwen-plus'],
  siliconflow: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-Coder-32B-Instruct'],
  minimax: ['MiniMax-M2.5', 'MiniMax-Text-01'],
  minimax_cc: ['MiniMax-M2.5', 'MiniMax-Text-01'],
  ollama: ['qwen2.5-coder:14b', 'deepseek-r1:14b', 'llama3.1:8b'],
  anthropic: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
  openai: ['gpt-4.1', 'gpt-4o', 'o3-mini'],
  openrouter: ['anthropic/claude-sonnet-4', 'deepseek/deepseek-chat-v3-0324', 'openai/gpt-4.1'],
};

const MAX_MODEL_LEN = 128;
const MAX_MODEL_OPTIONS = 100;

export function validateClientModelName(raw: string): {
  ok: boolean;
  value: string;
  reason?: 'leading_dash' | 'invalid_chars' | 'too_long';
} {
  const value = raw.trim();
  if (!value) return { ok: true, value: '' };
  if (value.length > MAX_MODEL_LEN) return { ok: false, value, reason: 'too_long' };
  if (value.startsWith('-')) return { ok: false, value, reason: 'leading_dash' };
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || value[i] === '"' || value[i] === "'" || value[i] === '`' || value[i] === '\\') {
      return { ok: false, value, reason: 'invalid_chars' };
    }
  }
  return { ok: true, value };
}

export function mergeAvailableModels(...sources: Array<string | readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushOne = (raw: string) => {
    if (out.length >= MAX_MODEL_OPTIONS) return;
    const v = validateClientModelName(raw);
    if (!v.ok || !v.value || seen.has(v.value)) return;
    seen.add(v.value);
    out.push(v.value);
  };
  for (const src of sources) {
    if (!src) continue;
    if (typeof src === 'string') pushOne(src);
    else for (const item of src) pushOne(item);
  }
  return out;
}

export function resolveEngineModelOptions(
  host: Host | null,
  engineKey: EngineKey,
  dynamicModels?: readonly string[],
  currentModel?: string,
): string[] {
  const backendId = toBackendEngineId(engineKey);
  const uiKey = toUIEngineKey(engineKey);
  const info = getEngineInfo(host, engineKey);
  const uiState = host?.engines?.[uiKey];
  const providerKey = (info?.provider || uiState?.provider || '').trim().toLowerCase();
  return mergeAvailableModels(
    currentModel,
    dynamicModels,
    info?.availableModels,
    uiState?.availableModels,
    info?.model,
    uiState?.model,
    BUILTIN_CLI_MODELS[backendId],
    PROVIDER_RECOMMENDED_MODELS[providerKey],
  );
}

export function resolveCustomEngineModelOptions(
  host: Host | null,
  eng: PublicCustomEngineConfig,
  dynamicModels?: readonly string[],
): string[] {
  const info = getEngineInfo(host, eng.id);
  const uiState = host?.engines?.[toUIEngineKey(eng.id)];
  const providerKey = (eng.provider || info?.provider || uiState?.provider || '').trim().toLowerCase();
  return mergeAvailableModels(
    eng.model,
    dynamicModels,
    info?.availableModels,
    uiState?.availableModels,
    PROVIDER_RECOMMENDED_MODELS[providerKey],
  );
}

export function sliceVisibleModelChips(
  models: readonly string[],
  currentModel: string | undefined,
  expanded: boolean,
  limit = 6,
): { visible: string[]; hiddenCount: number; total: number } {
  const ordered = mergeAvailableModels(currentModel, models);
  if (expanded || ordered.length <= limit) {
    return { visible: ordered, hiddenCount: 0, total: ordered.length };
  }
  return { visible: ordered.slice(0, limit), hiddenCount: ordered.length - limit, total: ordered.length };
}

export function buildQuickModelSwitchPayload(
  eng: PublicCustomEngineConfig,
  nextModel: string,
): Record<string, unknown> {
  const valid = validateClientModelName(nextModel);
  const model = valid.ok && valid.value ? valid.value : eng.model || '';
  return {
    id: eng.id,
    displayName: eng.displayName,
    kind: eng.kind,
    provider: eng.provider || (eng.kind === 'claude_compat' ? 'custom_cc' : 'custom'),
    baseUrl: eng.baseUrl || '',
    model,
    clearApiKey: false,
    contextWindow: eng.contextWindow,
    accentColor: eng.accentColor,
    enabled: eng.enabled,
    ...(eng.kind !== 'claude_compat' ? { enableTools: eng.enableTools !== false } : {}),
  };
}

export function buildModelsListRequestPayload(input: {
  id?: string;
  engine?: string;
  kind?: string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}): Record<string, string> {
  const out: Record<string, string> = {};
  const setIf = (k: string, v?: string) => {
    const trimmed = (v || '').trim();
    if (trimmed) out[k] = trimmed;
  };
  setIf('id', input.id);
  setIf('engine', input.engine);
  setIf('kind', input.kind);
  setIf('provider', input.provider);
  setIf('baseUrl', input.baseUrl);
  setIf('apiKey', input.apiKey);
  setIf('model', input.model);
  return out;
}
