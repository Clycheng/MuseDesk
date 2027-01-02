import {
  API_ENGINE_PRESETS, generateUniqueEngineSlug, getApiEnginePreset, getEngineDisplayName,
  getHostEngineList, getPluginCliPreset, isBuiltinEngine, isEngineReady, isLocalEndpointUrl,
  isPluginCliEngine, PLUGIN_CLI_PRESETS, toBackendEngineId, validateEngineSlug,
} from '@/lib/constants';
import type {
  Agent, ApiEnginePreset, Host, PluginCliOutputMode, PluginCliPreset,
  PluginCliPromptMode, PublicCustomEngineConfig,
} from '@/types/musedesk';

export interface TestResultState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  latencyMs?: number; version?: string; resolvedPath?: string; models?: string[]; error?: string;
}
export interface EnvDraftRow { uid: string; key: string; value: string; showValue: boolean; }
export interface EngineFormValidationError { message: string; inAdvanced?: boolean; }
export interface EngineDeleteMeta { affected: Agent[]; fallbackName: string; listedNames: string; }
export interface EngineFormDraft {
  category: 'api' | 'plugin_cli'; provider: string; displayName: string; nameTouched: boolean;
  slug: string; contextWindow: string; accentColor: string; apiKind: 'api_openai' | 'api_anthropic';
  baseUrl: string; model: string; apiKey: string; clearApiKey: boolean; showKey: boolean; enableTools: boolean;
  cliCommand: string; cliArgs: string[]; cliPromptMode: PluginCliPromptMode; cliOutputMode: PluginCliOutputMode;
  cliJsonlTextField: string; cliResumeArgs: string[]; cliVersionArgs: string[]; cliTimeoutSec: string;
  envRows: EnvDraftRow[]; removeEnvKeys: string[]; clearEnv: boolean;
}

export const ACCENT_SWATCHES = ['#7c3aed', '#0284c7', '#0d9488', '#334155', '#0f766e', '#ea580c'];
export const PLACEHOLDER_TOKENS = ['prompt', 'prompt_file', 'workspace', 'session_id'] as const;
export const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export const makeRowUid = (): string => `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export function detectCommandWithFlags(rawCmd: string): { bin: string; extraArgs: string[] } | null {
  const trimmed = rawCmd.trim();
  if (!trimmed || !/\s/.test(trimmed)) return null;
  const flagMatch = trimmed.match(/^(.*?)\s+(-[^\s].*)$/);
  if (!flagMatch) return null;
  const bin = flagMatch[1].trim(), rest = flagMatch[2].trim();
  if (!bin || !rest) return null;
  const extraArgs = rest.split(/\s+/).filter(Boolean);
  return extraArgs.length > 0 ? { bin, extraArgs } : null;
}

export function formatArgsPreview(command?: string, args?: string[]): string {
  const full = `$ ${[command || '', ...(args ?? [])].filter(Boolean).join(' ')}`;
  return full.length <= 48 ? full : `${full.slice(0, 47)}…`;
}

export function createApiDraft(preset: ApiEnginePreset | undefined, existingIds: string[], isEn: boolean): EngineFormDraft {
  const p = preset || API_ENGINE_PRESETS[0];
  return {
    category: 'api', provider: p.provider, displayName: isEn ? p.labelEn : p.labelZh, nameTouched: false,
    slug: generateUniqueEngineSlug(p.defaultSlug, existingIds), contextWindow: String(p.defaultContextWindow),
    accentColor: p.accentColor, apiKind: p.kind, baseUrl: p.defaultBaseUrl, model: p.defaultModel,
    apiKey: '', clearApiKey: false, showKey: false, enableTools: true,
    cliCommand: '', cliArgs: [], cliPromptMode: 'stdin', cliOutputMode: 'plain_stream',
    cliJsonlTextField: '', cliResumeArgs: [], cliVersionArgs: ['--version'], cliTimeoutSec: '300',
    envRows: [], removeEnvKeys: [], clearEnv: false,
  };
}

export function createPluginCliDraft(preset: PluginCliPreset | undefined, existingIds: string[], isEn: boolean): EngineFormDraft {
  const p = preset || PLUGIN_CLI_PRESETS[0];
  return {
    ...createApiDraft(API_ENGINE_PRESETS[0], [], isEn),
    category: 'plugin_cli', provider: p.provider, displayName: isEn ? p.labelEn : p.labelZh,
    slug: generateUniqueEngineSlug(p.defaultSlug, existingIds), contextWindow: String(p.defaultContextWindow),
    accentColor: p.accentColor, baseUrl: '', model: '', cliCommand: p.command, cliArgs: [...p.args],
    cliPromptMode: p.promptMode, cliOutputMode: p.outputMode, cliJsonlTextField: p.jsonlTextField || '',
    cliResumeArgs: p.resumeArgs ? [...p.resumeArgs] : [], cliVersionArgs: [...p.versionArgs], cliTimeoutSec: String(p.timeoutSec),
  };
}

export function createEditDraft(eng: PublicCustomEngineConfig): EngineFormDraft {
  const base = createApiDraft(API_ENGINE_PRESETS[0], [], false);
  if (isPluginCliEngine(eng)) {
    return {
      ...base, category: 'plugin_cli', provider: eng.provider || 'custom_cli', displayName: eng.displayName,
      nameTouched: true, slug: eng.id, contextWindow: String(eng.contextWindow || 128000),
      accentColor: eng.accentColor || getPluginCliPreset(eng.provider)?.accentColor || '#0f766e',
      cliCommand: eng.command || '', cliArgs: eng.args ? [...eng.args] : [],
      cliPromptMode: eng.promptMode || 'stdin', cliOutputMode: eng.outputMode || 'plain_stream',
      cliJsonlTextField: eng.jsonlTextField || '', cliResumeArgs: eng.resumeArgs ? [...eng.resumeArgs] : [],
      cliVersionArgs: eng.versionArgs ? [...eng.versionArgs] : ['--version'], cliTimeoutSec: String(eng.timeoutSec || 300),
    };
  }
  return {
    ...base, category: 'api', provider: eng.provider || 'custom', displayName: eng.displayName,
    nameTouched: true, slug: eng.id, contextWindow: String(eng.contextWindow || 128000),
    apiKind: eng.kind === 'api_anthropic' ? 'api_anthropic' : 'api_openai',
    baseUrl: eng.baseUrl || '', model: eng.model || '', apiKey: '', clearApiKey: false, showKey: false,
    accentColor: eng.accentColor || getApiEnginePreset(eng.provider)?.accentColor || '#0284c7',
    enableTools: eng.enableTools !== false,
  };
}

export function buildPluginEnvPayload(envRows: EnvDraftRow[], removeEnvKeys: string[], clearEnv: boolean) {
  const env: Record<string, string> = {};
  for (const row of envRows) {
    const k = row.key.trim();
    if (k && row.value !== '') env[k] = row.value;
  }
  return { env, removeEnvKeys, clearEnv };
}

export function validateEngineForm(params: {
  draft: EngineFormDraft; editingEngine: PublicCustomEngineConfig | null; existingIds: string[];
  hostOnline: boolean; forTest?: boolean; pick: (zh: string, en: string) => string;
}): EngineFormValidationError | null {
  const { draft, editingEngine, existingIds, hostOnline, forTest = false, pick } = params;
  if (!hostOnline) return { message: pick('主机当前离线，请先在电脑端启动 musedesk-node', 'Host is offline. Start musedesk-node on your computer first.') };
  const slugTrimmed = draft.slug.trim().toLowerCase();
  const slugValid = editingEngine ? true : validateEngineSlug(slugTrimmed);
  const slugConflict = !editingEngine && existingIds.some((id) => id.toLowerCase() === slugTrimmed);
  if (!forTest) {
    if (!draft.displayName.trim()) return { message: pick('请填写显示名称', 'Display name is required') };
    if (!editingEngine && (!slugValid || slugConflict)) {
      return {
        message: slugConflict
          ? pick(`引擎标识「${slugTrimmed}」已存在，请换一个`, `Engine ID "${slugTrimmed}" already exists`)
          : pick('仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名', 'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs'),
        inAdvanced: true,
      };
    }
  }
  if (draft.category === 'plugin_cli') {
    if (/[\r\n\u0000]/.test(draft.cliCommand)) return { message: pick('可执行命令不能包含换行或非法控制字符', 'Command cannot contain line breaks or control characters') };
    if (!draft.cliCommand.trim()) return { message: pick('请填写可执行命令（程序名或绝对路径）', 'Executable command (binary name or path) is required') };
    const parsedTimeout = Number.parseInt(draft.cliTimeoutSec, 10);
    if (!Number.isFinite(parsedTimeout) || parsedTimeout < 15 || parsedTimeout > 1800) {
      return { message: pick('单轮超时需在 15 到 1800 秒之间', 'Turn timeout must be between 15 and 1800 seconds'), inAdvanced: true };
    }
    for (const row of draft.envRows) {
      const k = row.key.trim(), hasVal = row.value.length > 0;
      if (!k && !hasVal) continue;
      if (!ENV_KEY_RE.test(k)) return { message: pick('环境变量名仅支持字母、数字和下划线，且不能以数字开头', 'Env var names must use letters, digits, or underscores and cannot start with a digit'), inAdvanced: true };
      const isExistingSaved = Boolean(editingEngine?.envKeys?.includes(k) && !draft.clearEnv && !draft.removeEnvKeys.includes(k));
      if (!hasVal && !isExistingSaved) return { message: pick('请填写新增环境变量的值，或删除空行', 'Enter a value for each new env var or remove the empty row'), inAdvanced: true };
    }
    return null;
  }
  if (!/^https?:\/\/\S+$/i.test(draft.baseUrl.trim())) return { message: pick('接口地址须以 http:// 或 https:// 开头', 'Base URL must start with http:// or https://') };
  if (!draft.model.trim()) return { message: pick('请填写模型名称', 'Model name is required') };
  const allowsEmptyKey = draft.provider === 'ollama' || isLocalEndpointUrl(draft.baseUrl);
  if (!allowsEmptyKey && !draft.apiKey.trim() && !(editingEngine?.hasApiKey && !draft.clearApiKey)) {
    return { message: pick('请填写 API Key（或 $ENV_VAR 环境变量名）', 'API Key (or $ENV_VAR) is required') };
  }
  return null;
}

export function buildEngineUpsertPayload(
  draft: EngineFormDraft, editingEngine: PublicCustomEngineConfig | null, forTest = false,
): Record<string, unknown> {
  const id = editingEngine ? editingEngine.id : forTest ? '' : draft.slug.trim().toLowerCase();
  const parsedCtx = Number.parseInt(draft.contextWindow, 10);
  const contextWindow = Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : 128000;
  if (draft.category === 'plugin_cli') {
    const { env, removeEnvKeys, clearEnv } = buildPluginEnvPayload(draft.envRows, draft.removeEnvKeys, draft.clearEnv);
    const parsedTimeout = Number.parseInt(draft.cliTimeoutSec, 10);
    return {
      id, displayName: draft.displayName.trim(), kind: 'plugin_cli', provider: draft.provider,
      command: draft.cliCommand.trim(), args: draft.cliArgs.filter((a) => a.length > 0),
      promptMode: draft.cliPromptMode, outputMode: draft.cliOutputMode,
      jsonlTextField: draft.cliOutputMode === 'jsonl' ? draft.cliJsonlTextField.trim() : '',
      resumeArgs: draft.cliResumeArgs.filter((a) => a.length > 0), versionArgs: draft.cliVersionArgs.filter((a) => a.length > 0),
      timeoutSec: Number.isFinite(parsedTimeout) ? parsedTimeout : 300, env, removeEnvKeys, clearEnv,
      ...(forTest ? {} : { contextWindow, accentColor: draft.accentColor, enabled: editingEngine ? editingEngine.enabled : true }),
    };
  }
  return {
    id, displayName: draft.displayName.trim(), kind: draft.apiKind, provider: draft.provider,
    baseUrl: draft.baseUrl.trim(), model: draft.model.trim(), apiKey: draft.apiKey.trim(), clearApiKey: draft.clearApiKey,
    ...(forTest ? {} : { contextWindow, accentColor: draft.accentColor, enabled: editingEngine ? editingEngine.enabled : true, enableTools: draft.enableTools }),
  };
}

export function buildToggleEnginePayload(eng: PublicCustomEngineConfig): Record<string, unknown> {
  if (isPluginCliEngine(eng)) {
    return {
      id: eng.id, displayName: eng.displayName, kind: 'plugin_cli', provider: eng.provider,
      command: eng.command || '', args: eng.args || [], promptMode: eng.promptMode || 'stdin',
      outputMode: eng.outputMode || 'plain_stream', jsonlTextField: eng.jsonlTextField || '',
      resumeArgs: eng.resumeArgs || [], versionArgs: eng.versionArgs || ['--version'],
      timeoutSec: eng.timeoutSec || 300, contextWindow: eng.contextWindow, accentColor: eng.accentColor, enabled: !eng.enabled,
    };
  }
  return {
    id: eng.id, displayName: eng.displayName, kind: eng.kind, provider: eng.provider,
    baseUrl: eng.baseUrl || '', model: eng.model || '', apiKey: '', contextWindow: eng.contextWindow,
    accentColor: eng.accentColor, enabled: !eng.enabled, enableTools: eng.enableTools !== false,
  };
}

export const buildItemTestPayload = (eng: PublicCustomEngineConfig): Record<string, unknown> =>
  isPluginCliEngine(eng)
    ? {
        id: eng.id, displayName: eng.displayName, kind: 'plugin_cli', provider: eng.provider,
        command: eng.command || '', args: eng.args || [], promptMode: eng.promptMode || 'stdin',
        outputMode: eng.outputMode || 'plain_stream', versionArgs: eng.versionArgs || ['--version'], timeoutSec: eng.timeoutSec || 300,
      }
    : { id: eng.id, displayName: eng.displayName, kind: eng.kind, provider: eng.provider, baseUrl: eng.baseUrl || '', model: eng.model || '', apiKey: '' };

export function computeEngineDeleteMeta(
  deleteTarget: PublicCustomEngineConfig | null, hostAgents: Agent[], host: Host | null, isEn: boolean,
): EngineDeleteMeta | null {
  if (!deleteTarget) return null;
  const affected = hostAgents.filter((a) => toBackendEngineId(a.engine) === deleteTarget.id);
  const allEngines = getHostEngineList(host);
  const fallback =
    allEngines.find((e) => isBuiltinEngine(e.engine) && isEngineReady(host, e.engine)) ||
    allEngines.find((e) => !isBuiltinEngine(e.engine) && e.engine !== deleteTarget.id && isEngineReady(host, e.engine));
  const listedNames = affected.length <= 5
    ? affected.map((a) => a.name).join(isEn ? ', ' : '、')
    : isEn ? `${affected.slice(0, 5).map((a) => a.name).join(', ')} and ${affected.length - 5} more`
      : `${affected.slice(0, 5).map((a) => a.name).join('、')} 等 ${affected.length} 位`;
  return { affected, fallbackName: fallback ? getEngineDisplayName(host, fallback.engine) : '', listedNames };
}
