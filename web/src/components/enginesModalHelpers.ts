import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { EngineFormDraft, TestResultState } from '@/features/engines/engineFormHelpers';
import { generateUniqueEngineSlug } from '@/lib/constants';
import type { ApiEnginePreset, PluginCliPreset, PublicCustomEngineConfig, WsEnvelope } from '@/types/musedesk';

type PickFn = (zh: string, en: string) => string;

export function applyApiPresetToDraft(
  prev: EngineFormDraft,
  p: ApiEnginePreset,
  editingEngine: PublicCustomEngineConfig | null,
  existingIds: string[],
  isEn: boolean,
): EngineFormDraft {
  return {
    ...prev,
    provider: p.provider,
    apiKind: p.kind,
    baseUrl: p.defaultBaseUrl,
    model: p.defaultModel,
    contextWindow: String(p.defaultContextWindow),
    accentColor: p.accentColor,
    ...(!prev.nameTouched && !editingEngine ? { displayName: isEn ? p.labelEn : p.labelZh } : {}),
    ...(!editingEngine ? { slug: generateUniqueEngineSlug(p.defaultSlug, existingIds) } : {}),
  };
}

export function applyPluginCliPresetToDraft(
  prev: EngineFormDraft,
  p: PluginCliPreset,
  editingEngine: PublicCustomEngineConfig | null,
  existingIds: string[],
  isEn: boolean,
): EngineFormDraft {
  return {
    ...prev,
    provider: p.provider,
    cliCommand: p.command,
    cliArgs: [...p.args],
    cliPromptMode: p.promptMode,
    cliOutputMode: p.outputMode,
    cliJsonlTextField: p.jsonlTextField || '',
    cliResumeArgs: p.resumeArgs ? [...p.resumeArgs] : [],
    cliVersionArgs: [...p.versionArgs],
    cliTimeoutSec: String(p.timeoutSec),
    contextWindow: String(p.defaultContextWindow),
    accentColor: p.accentColor,
    ...(!prev.nameTouched && !editingEngine ? { displayName: isEn ? p.labelEn : p.labelZh } : {}),
    ...(!editingEngine ? { slug: generateUniqueEngineSlug(p.defaultSlug, existingIds) } : {}),
  };
}

export interface EnginesWsDispatchContext {
  view: 'list' | 'form';
  pick: PickFn;
  onFlash?: (text: string) => void;
  lastSavedCategoryRef: MutableRefObject<'api' | 'plugin_cli'>;
  lastDeletedCategoryRef: MutableRefObject<'api' | 'plugin_cli' | 'claude_compat'>;
  lastSwitchedModelRef?: MutableRefObject<{ id: string; displayName: string; model: string } | null>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setListError: Dispatch<SetStateAction<string | null>>;
  setCustomEngines: Dispatch<SetStateAction<PublicCustomEngineConfig[]>>;
  setSaving: Dispatch<SetStateAction<boolean>>;
  setTogglingId: Dispatch<SetStateAction<string | null>>;
  setSwitchingModelId?: Dispatch<SetStateAction<string | null>>;
  setFormError: Dispatch<SetStateAction<string | null>>;
  setView: Dispatch<SetStateAction<'list' | 'form'>>;
  setEditingEngine: Dispatch<SetStateAction<PublicCustomEngineConfig | null>>;
  setDeleting: Dispatch<SetStateAction<boolean>>;
  setDeleteTarget: Dispatch<SetStateAction<PublicCustomEngineConfig | null>>;
  setFormTestState: Dispatch<SetStateAction<TestResultState>>;
  setItemTestState: Dispatch<SetStateAction<Record<string, TestResultState>>>;
}

export function dispatchEnginesWsEnvelope(env: WsEnvelope | undefined, ctx: EnginesWsDispatchContext) {
  if (!env?.type) return;
  const b = (env.body || {}) as Record<string, unknown>;
  const { pick } = ctx;
  if (env.type === 'engines.list.result') {
    ctx.setLoading(false);
    if (b.ok === false) { ctx.setListError(String(b.error || pick('读取引擎配置失败', 'Failed to load engines'))); return; }
    if (Array.isArray(b.customEngines)) ctx.setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
  } else if (env.type === 'engines.upsert.result') {
    ctx.setSaving(false); ctx.setTogglingId(null); ctx.setSwitchingModelId?.(null);
    if (b.ok === false) {
      if (ctx.lastSwitchedModelRef) ctx.lastSwitchedModelRef.current = null;
      const msg = String(b.error || pick('保存失败', 'Failed to save engine'));
      if (ctx.view === 'form') ctx.setFormError(msg); else ctx.setListError(msg);
      return;
    }
    ctx.setListError(null);
    if (Array.isArray(b.customEngines)) ctx.setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
    if (ctx.view === 'form') {
      ctx.setView('list'); ctx.setEditingEngine(null); ctx.setFormError(null);
      ctx.onFlash?.(ctx.lastSavedCategoryRef.current === 'plugin_cli'
        ? pick('本机插件 CLI 已保存并热生效', 'Plugin CLI saved and activated')
        : pick('API 引擎已保存并热生效', 'API engine saved and activated'));
    } else if (ctx.lastSwitchedModelRef?.current) {
      const sw = ctx.lastSwitchedModelRef.current;
      ctx.lastSwitchedModelRef.current = null;
      ctx.onFlash?.(pick(`已将「${sw.displayName}」默认模型切为 ${sw.model}`, `Switched "${sw.displayName}" default model to ${sw.model}`));
    }
  } else if (env.type === 'engines.delete.result') {
    ctx.setDeleting(false); ctx.setDeleteTarget(null);
    if (b.ok === false) { ctx.setListError(String(b.error || pick('删除失败', 'Failed to delete engine'))); return; }
    ctx.setListError(null);
    if (Array.isArray(b.customEngines)) ctx.setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
    const cat = ctx.lastDeletedCategoryRef.current;
    ctx.onFlash?.(cat === 'plugin_cli'
      ? pick('已删除本机插件 CLI', 'Plugin CLI deleted')
      : cat === 'claude_compat'
        ? pick('已删除国产 CC 直连引擎', 'Claude-compat engine deleted')
        : pick('已删除自定义 API 引擎', 'Custom API engine deleted'));
  } else if (env.type === 'engines.test.result') {
    const resId = String(b.id || '');
    const models = Array.isArray(b.models)
      ? (b.models as unknown[]).map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
      : undefined;
    const nextState: TestResultState = b.ok
      ? {
          status: 'ok',
          latencyMs: Number(b.latencyMs ?? 0),
          version: typeof b.version === 'string' && b.version ? b.version : undefined,
          resolvedPath: typeof b.resolvedPath === 'string' && b.resolvedPath ? b.resolvedPath : undefined,
          ...(models && models.length > 0 ? { models } : {}),
        }
      : { status: 'error', error: String(b.error || pick('连接失败', 'Connection failed')) };
    if (ctx.view === 'form') ctx.setFormTestState(nextState);
    if (resId) ctx.setItemTestState((prev) => ({ ...prev, [resId]: nextState }));
  }
}
