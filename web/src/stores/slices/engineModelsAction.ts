import { hostWS } from '@/lib/ws';
import { buildModelsListRequestPayload, mergeAvailableModels } from '@/features/engines/engineModelHelpers';
import type { WsEnvelope } from '@/types/musedesk';

export interface EngineModelsListRequest {
  id?: string;
  engine?: string;
  kind?: string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface EngineModelsListResult {
  ok: boolean;
  id?: string;
  models: string[];
  source?: 'builtin' | 'live' | 'preset';
  warning?: string;
  error?: string;
}

const MODELS_LIST_TIMEOUT_MS = 6500;

export function fetchEngineModelsAction(req: EngineModelsListRequest): Promise<EngineModelsListResult> {
  const payload = buildModelsListRequestPayload(req);
  const expectedId = (payload.id || payload.engine || '').toLowerCase();

  if (typeof window === 'undefined') {
    return Promise.resolve({ ok: false, models: [], error: 'Browser environment unavailable' });
  }

  return new Promise<EngineModelsListResult>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: EngineModelsListResult) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      resolve(result);
    };

    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env || env.type !== 'engines.models.result') return;
      const b = (env.body || {}) as Record<string, unknown>;
      const resId = typeof b.id === 'string' ? b.id.trim().toLowerCase() : '';
      if (expectedId && resId && resId !== expectedId) return;
      const rawModels = Array.isArray(b.models)
        ? (b.models as unknown[]).map((x) => (typeof x === 'string' ? x : '')).filter(Boolean)
        : [];
      const src = b.source === 'builtin' || b.source === 'live' || b.source === 'preset' ? b.source : undefined;
      finish({
        ok: b.ok !== false,
        id: resId || undefined,
        models: mergeAvailableModels(rawModels),
        source: src,
        warning: typeof b.warning === 'string' && b.warning.trim() ? b.warning.trim() : undefined,
        error: b.ok === false ? String(b.error || '拉取模型列表失败') : undefined,
      });
    };

    window.addEventListener('musedesk:ws-envelope', onEnv);
    timer = setTimeout(() => {
      finish({ ok: false, models: [], error: '拉取模型列表超时，请检查主机在线状态或接口地址' });
    }, MODELS_LIST_TIMEOUT_MS);

    if (!hostWS.send('engines.models.list', '', '', payload)) {
      finish({ ok: false, models: [], error: '主机当前未在线，无法拉取模型列表' });
    }
  });
}
