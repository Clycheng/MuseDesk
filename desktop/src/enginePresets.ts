import type { PureApiEngineKind } from './api';
import type { ValidationResult } from './validation';

export interface ApiEnginePreset {
  provider: string;
  labelZh: string;
  kind: PureApiEngineKind;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  defaultContextWindow: number;
  accentColor: string;
  allowEmptyKey: boolean;
  defaultSlug: string;
}

/**
 * Mirrors `packages/core/src/constants.ts::API_ENGINE_PRESETS` 1:1.
 */
export const API_ENGINE_PRESETS: ApiEnginePreset[] = [
  {
    provider: 'deepseek',
    labelZh: 'DeepSeek',
    kind: 'api_openai',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    defaultContextWindow: 128000,
    accentColor: '#2563eb',
    allowEmptyKey: false,
    defaultSlug: 'deepseek',
  },
  {
    provider: 'kimi',
    labelZh: 'Kimi',
    kind: 'api_openai',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0711-preview',
    suggestedModels: ['kimi-k2-0711-preview', 'moonshot-v1-128k'],
    defaultContextWindow: 128000,
    accentColor: '#7c3aed',
    allowEmptyKey: false,
    defaultSlug: 'kimi',
  },
  {
    provider: 'qwen',
    labelZh: '通义千问',
    kind: 'api_openai',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    suggestedModels: ['qwen-plus', 'qwen-max', 'qwen3-coder-plus'],
    defaultContextWindow: 128000,
    accentColor: '#0891b2',
    allowEmptyKey: false,
    defaultSlug: 'qwen',
  },
  {
    provider: 'openai',
    labelZh: 'OpenAI',
    kind: 'api_openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    suggestedModels: ['gpt-4.1', 'gpt-4o', 'o4-mini'],
    defaultContextWindow: 128000,
    accentColor: '#059669',
    allowEmptyKey: false,
    defaultSlug: 'openai',
  },
  {
    provider: 'anthropic',
    labelZh: 'Anthropic',
    kind: 'api_anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514'],
    defaultContextWindow: 200000,
    accentColor: '#ea580c',
    allowEmptyKey: false,
    defaultSlug: 'anthropic',
  },
  {
    provider: 'ollama',
    labelZh: 'Ollama 本地',
    kind: 'api_openai',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    suggestedModels: ['qwen2.5:14b', 'deepseek-r1:14b', 'llama3.3'],
    defaultContextWindow: 32768,
    accentColor: '#475569',
    allowEmptyKey: true,
    defaultSlug: 'ollama',
  },
  {
    provider: 'custom',
    labelZh: '自定义',
    kind: 'api_openai',
    defaultBaseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    defaultContextWindow: 128000,
    accentColor: '#0284c7',
    allowEmptyKey: false,
    defaultSlug: 'custom-api',
  },
];

const RESERVED_ENGINE_IDS = new Set(['claude', 'codex', 'antigravity']);
const ENGINE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Mirrors Rust `engines::validate_custom_engine_id` & Go `protocol.ValidateCustomEngineID`.
 */
export function validateEngineId(raw: string): ValidationResult<string> {
  const clean = raw.trim().toLowerCase();
  if (clean.length < 2 || clean.length > 40) {
    return { ok: false, error: '引擎 ID 长度需为 2–40 位小写字母、数字、下划线或短横线' };
  }
  if (!ENGINE_ID_RE.test(clean)) {
    return { ok: false, error: '引擎 ID 须以小写字母或数字开头，仅含小写字母、数字、下划线或短横线' };
  }
  if (RESERVED_ENGINE_IDS.has(clean)) {
    return { ok: false, error: `引擎 ID "${clean}" 为内置引擎保留名称，请换一个` };
  }
  return { ok: true, value: clean };
}

/**
 * Mirrors Rust `engines::validate_api_base_url`: preserves path, forbids query/fragment/credentials.
 */
export function validateApiBaseUrl(raw: string): ValidationResult<string> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: '接口地址（Base URL）不能为空' };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: '接口地址不能包含控制字符' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '接口地址格式无效' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '接口地址不允许包含账号或密码' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: '接口地址不能包含查询参数或锚点' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { ok: false, error: '接口地址缺少主机名' };
  }

  if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(host)) {
    return {
      ok: false,
      error: '公网模型接口必须使用 https://（仅本机 Ollama/联调允许 http://127.0.0.1 或 http://localhost）',
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    const scheme = parsed.protocol.replace(/:$/, '');
    return {
      ok: false,
      error: `不支持 "${scheme}://" 协议，仅支持 https:// 或本机 http://127.0.0.1`,
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return { ok: true, value: cleanPath ? `${parsed.origin}${cleanPath}` : parsed.origin };
}

export function isLoopbackApiUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) {
    return `${Math.round(safe)} B`;
  }
  if (safe < 1024 * 1024) {
    return `${(safe / 1024).toFixed(1)} KB`;
  }
  if (safe < 1024 * 1024 * 1024) {
    return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatModifiedTime(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    return '未知';
  }
  const d = new Date(tsMs);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}
