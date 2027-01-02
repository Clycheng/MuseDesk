import { generateUniqueEngineSlug, isLocalEndpointUrl, validateEngineSlug } from '@/lib/constants';
import type { ClaudeCompatPreset, Host, PublicCustomEngineConfig } from '@/types/musedesk';

export type PickTextFn = (zh: string, en: string) => string;

export interface CompatTestState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  latencyMs?: number; version?: string; resolvedPath?: string; models?: string[]; error?: string;
}

export interface ClaudeCompatFormState {
  editing: PublicCustomEngineConfig | null; provider: string; displayName: string;
  baseUrl: string; model: string; apiKey: string; slug: string; contextWindow: string; accentColor: string;
}

export const INITIAL_CLAUDE_COMPAT_FORM: ClaudeCompatFormState = {
  editing: null, provider: 'deepseek_cc', displayName: '', baseUrl: '',
  model: '', apiKey: '', slug: '', contextWindow: '128000', accentColor: '#2563eb',
};

export function resolveClaudeCliInstallInfo(host: Host | null): { installed: boolean; version: string } {
  const claudeEntry = host?.engineCatalog?.find((e) => e.engine === 'claude');
  return {
    installed: Boolean(claudeEntry?.installed ?? host?.engines?.Claude?.installed),
    version: claudeEntry?.version || host?.engines?.Claude?.version || '',
  };
}

export function createPresetCompatFormState(
  preset: ClaudeCompatPreset, isEn: boolean, allCustomIds: string[],
): ClaudeCompatFormState {
  return {
    editing: null, provider: preset.provider,
    displayName: `${isEn ? preset.labelEn : preset.labelZh} CC`,
    baseUrl: preset.defaultBaseUrl, model: preset.defaultModel, apiKey: '',
    slug: generateUniqueEngineSlug(preset.defaultSlug, allCustomIds),
    contextWindow: String(preset.defaultContextWindow), accentColor: preset.accentColor,
  };
}

export function createEditCompatFormState(eng: PublicCustomEngineConfig): ClaudeCompatFormState {
  return {
    editing: eng, provider: eng.provider || 'custom_cc', displayName: eng.displayName,
    baseUrl: eng.baseUrl || '', model: eng.model || '', apiKey: '', slug: eng.id,
    contextWindow: String(eng.contextWindow || 200000), accentColor: eng.accentColor || '#d97706',
  };
}

export function validateClaudeCompatForm(form: ClaudeCompatFormState, pick: PickTextFn): string | null {
  if (!form.displayName.trim()) return pick('请输入引擎名称', 'Display name is required');
  if (!form.baseUrl.trim()) return pick('请输入 Anthropic 兼容端点地址', 'Base URL is required');
  if (!form.model.trim()) return pick('请输入模型名称', 'Model name is required');
  if (!form.editing && !form.apiKey.trim() && !isLocalEndpointUrl(form.baseUrl)) {
    return pick('请输入 API Key（支持 $ENV_VAR）', 'API Key is required (supports $ENV_VAR)');
  }
  const cleanSlug = form.slug.trim().toLowerCase();
  if (cleanSlug && !validateEngineSlug(cleanSlug)) {
    return pick('标识 slug 仅支持小写字母、数字和短横线', 'Invalid slug');
  }
  return null;
}

export function buildClaudeCompatTestPayload(form: ClaudeCompatFormState) {
  return {
    id: form.editing ? form.editing.id : form.slug.trim().toLowerCase(),
    displayName: form.displayName.trim(), kind: 'claude_compat' as const, provider: form.provider,
    baseUrl: form.baseUrl.trim(), model: form.model.trim(), apiKey: form.apiKey.trim(),
  };
}

export function buildClaudeCompatUpsertPayload(form: ClaudeCompatFormState) {
  const parsedCtx = Number.parseInt(form.contextWindow, 10);
  return {
    ...buildClaudeCompatTestPayload(form),
    contextWindow: Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : 200000,
    accentColor: form.accentColor, enabled: form.editing ? form.editing.enabled : true,
  };
}

export function parseClaudeCompatTestResult(body: Record<string, unknown>, pick: PickTextFn): CompatTestState {
  if (body.ok) {
    const models = Array.isArray(body.models)
      ? (body.models as unknown[]).map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
      : undefined;
    return {
      status: 'ok', latencyMs: Number(body.latencyMs ?? 0),
      version: typeof body.version === 'string' ? body.version : undefined,
      resolvedPath: typeof body.resolvedPath === 'string' ? body.resolvedPath : undefined,
      ...(models && models.length > 0 ? { models } : {}),
    };
  }
  return { status: 'error', error: String(body.error || pick('连通性探测失败', 'Connection failed')) };
}
