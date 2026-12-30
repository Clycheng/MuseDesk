import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Plug, Plus, Terminal, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ApiEngineFormSection } from '@/features/engines/ApiEngineFormSection';
import { EngineFormFooter, EngineFormStatusBanners } from '@/features/engines/EngineFormFooter';
import {
  buildEngineUpsertPayload, buildItemTestPayload, buildToggleEnginePayload, computeEngineDeleteMeta,
  createApiDraft, createEditDraft, createPluginCliDraft, type EngineFormDraft,
  type EngineFormValidationError, type TestResultState, validateEngineForm,
} from '@/features/engines/engineFormHelpers';
import { EnginesListView } from '@/features/engines/EnginesListView';
import { PluginCliAdvancedSection } from '@/features/engines/PluginCliAdvancedSection';
import { PluginCliFormSection } from '@/features/engines/PluginCliFormSection';
import {
  API_ENGINE_PRESETS, APPLE_SPRING, generateUniqueEngineSlug, isApiEngine,
  isClaudeCompatEngine, isPluginCliEngine, PLUGIN_CLI_PRESETS, validateEngineSlug,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import type {
  Agent, ApiEnginePreset, Host, PluginCliPreset, PublicCustomEngineConfig, WsEnvelope,
} from '@/types/musedesk';

export interface EnginesModalProps {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agents: Agent[];
  wsStatus?: WsConnectionStatus;
  onFlash?: (text: string) => void;
}

export function EnginesModal({ open, onClose, host, agents, wsStatus = 'connected', onFlash }: EnginesModalProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';

  const [view, setView] = useState<'list' | 'form'>('list');
  const [loading, setLoading] = useState(false);
  const [customEngines, setCustomEngines] = useState<PublicCustomEngineConfig[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [itemTestState, setItemTestState] = useState<Record<string, TestResultState>>({});
  const [editingEngine, setEditingEngine] = useState<PublicCustomEngineConfig | null>(null);
  const [draft, setDraft] = useState<EngineFormDraft>(() => createApiDraft(API_ENGINE_PRESETS[0], [], false));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formTestState, setFormTestState] = useState<TestResultState>({ status: 'idle' });
  const [deleteTarget, setDeleteTarget] = useState<PublicCustomEngineConfig | null>(null);
  const [deleting, setDeleting] = useState(false);

  const focusedArgIdxRef = useRef<number | null>(null);
  const advancedSectionRef = useRef<HTMLDivElement | null>(null);
  const initSessionKeyRef = useRef<string | null>(null);
  const prevOnlineRef = useRef<boolean>(false);
  const lastSavedCategoryRef = useRef<'api' | 'plugin_cli'>('api');
  const lastDeletedCategoryRef = useRef<'api' | 'plugin_cli' | 'claude_compat'>('api');

  const hostId = host?.id ?? null;
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const hostAgents = useMemo(() => (hostId ? agents.filter((a) => a.hostId === hostId) : []), [agents, hostId]);
  const claudeCompatList = useMemo(() => customEngines.filter((e) => isClaudeCompatEngine(e)), [customEngines]);
  const apiEngineList = useMemo(() => customEngines.filter((e) => isApiEngine(e)), [customEngines]);
  const pluginCliList = useMemo(() => customEngines.filter((e) => isPluginCliEngine(e)), [customEngines]);
  const existingIds = useMemo(() => customEngines.map((e) => e.id), [customEngines]);
  const updateDraft = useCallback((patch: Partial<EngineFormDraft>) => setDraft((prev) => ({ ...prev, ...patch })), []);

  const fetchList = useCallback(() => {
    if (!hostId || !hostOnline) return;
    setLoading(true); setListError(null);
    if (!hostWS.send('engines.list', '', '', {})) setLoading(false);
  }, [hostId, hostOnline]);

  // CR-0301-1 draft immunity: only initialize when opening modal or changing hostId.
  useEffect(() => {
    if (!open) { initSessionKeyRef.current = null; prevOnlineRef.current = false; return; }
    const sessionKey = hostId || '__none__';
    if (initSessionKeyRef.current !== sessionKey) {
      initSessionKeyRef.current = sessionKey; prevOnlineRef.current = hostOnline;
      setView('list'); setEditingEngine(null); setDeleteTarget(null);
      setFormError(null); setFormTestState({ status: 'idle' }); setItemTestState({});
      if (hostId && hostOnline) fetchList();
      return;
    }
    if (!prevOnlineRef.current && hostOnline && hostId) fetchList();
    prevOnlineRef.current = hostOnline;
  }, [open, hostId, hostOnline, fetchList]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleteTarget) {
        if (view === 'form') { setView('list'); setFormError(null); } else onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, view, deleteTarget, onClose]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env?.type) return;
      const b = (env.body || {}) as Record<string, unknown>;
      if (env.type === 'engines.list.result') {
        setLoading(false);
        if (b.ok === false) { setListError(String(b.error || pick('读取引擎配置失败', 'Failed to load engines'))); return; }
        if (Array.isArray(b.customEngines)) setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
      } else if (env.type === 'engines.upsert.result') {
        setSaving(false); setTogglingId(null);
        if (b.ok === false) {
          const msg = String(b.error || pick('保存失败', 'Failed to save engine'));
          if (view === 'form') setFormError(msg); else setListError(msg);
          return;
        }
        setListError(null);
        if (Array.isArray(b.customEngines)) setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
        if (view === 'form') {
          setView('list'); setEditingEngine(null); setFormError(null);
          onFlash?.(lastSavedCategoryRef.current === 'plugin_cli'
            ? pick('本机插件 CLI 已保存并热生效', 'Plugin CLI saved and activated')
            : pick('API 引擎已保存并热生效', 'API engine saved and activated'));
        }
      } else if (env.type === 'engines.delete.result') {
        setDeleting(false); setDeleteTarget(null);
        if (b.ok === false) { setListError(String(b.error || pick('删除失败', 'Failed to delete engine'))); return; }
        setListError(null);
        if (Array.isArray(b.customEngines)) setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
        onFlash?.(lastDeletedCategoryRef.current === 'plugin_cli'
          ? pick('已删除本机插件 CLI', 'Plugin CLI deleted')
          : lastDeletedCategoryRef.current === 'claude_compat'
            ? pick('已删除国产 CC 直连引擎', 'Claude-compat engine deleted')
            : pick('已删除自定义 API 引擎', 'Custom API engine deleted'));
      } else if (env.type === 'engines.test.result') {
        const resId = String(b.id || '');
        const nextState: TestResultState = b.ok
          ? {
              status: 'ok', latencyMs: Number(b.latencyMs ?? 0),
              version: typeof b.version === 'string' && b.version ? b.version : undefined,
              resolvedPath: typeof b.resolvedPath === 'string' && b.resolvedPath ? b.resolvedPath : undefined,
            }
          : { status: 'error', error: String(b.error || pick('连接失败', 'Connection failed')) };
        if (view === 'form') setFormTestState(nextState);
        if (resId) setItemTestState((prev) => ({ ...prev, [resId]: nextState }));
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, view, pick, onFlash]);

  const applyApiPreset = (p: ApiEnginePreset) => {
    setDraft((prev) => ({
      ...prev, provider: p.provider, apiKind: p.kind, baseUrl: p.defaultBaseUrl, model: p.defaultModel,
      contextWindow: String(p.defaultContextWindow), accentColor: p.accentColor,
      ...(!prev.nameTouched && !editingEngine ? { displayName: isEn ? p.labelEn : p.labelZh } : {}),
      ...(!editingEngine ? { slug: generateUniqueEngineSlug(p.defaultSlug, existingIds) } : {}),
    }));
    setFormTestState({ status: 'idle' }); setFormError(null);
  };

  const applyPluginCliPreset = (p: PluginCliPreset) => {
    setDraft((prev) => ({
      ...prev, provider: p.provider, cliCommand: p.command, cliArgs: [...p.args],
      cliPromptMode: p.promptMode, cliOutputMode: p.outputMode, cliJsonlTextField: p.jsonlTextField || '',
      cliResumeArgs: p.resumeArgs ? [...p.resumeArgs] : [], cliVersionArgs: [...p.versionArgs],
      cliTimeoutSec: String(p.timeoutSec), contextWindow: String(p.defaultContextWindow), accentColor: p.accentColor,
      ...(!prev.nameTouched && !editingEngine ? { displayName: isEn ? p.labelEn : p.labelZh } : {}),
      ...(!editingEngine ? { slug: generateUniqueEngineSlug(p.defaultSlug, existingIds) } : {}),
    }));
    focusedArgIdxRef.current = null; setFormTestState({ status: 'idle' }); setFormError(null);
  };

  const openAddApiForm = (preset?: ApiEnginePreset) => {
    setEditingEngine(null); setAdvancedOpen(false); setFormError(null); setFormTestState({ status: 'idle' });
    setDraft(createApiDraft(preset, existingIds, isEn)); setView('form');
  };
  const openAddPluginCliForm = (preset?: PluginCliPreset) => {
    setEditingEngine(null); setAdvancedOpen(false); setFormError(null); setFormTestState({ status: 'idle' });
    focusedArgIdxRef.current = null; setDraft(createPluginCliDraft(preset, existingIds, isEn)); setView('form');
  };
  const switchAddCategory = (nextCat: 'api' | 'plugin_cli') => {
    if (editingEngine || nextCat === draft.category) return;
    setAdvancedOpen(false); setFormError(null); setFormTestState({ status: 'idle' }); focusedArgIdxRef.current = null;
    setDraft(nextCat === 'plugin_cli' ? createPluginCliDraft(PLUGIN_CLI_PRESETS[0], existingIds, isEn) : createApiDraft(API_ENGINE_PRESETS[0], existingIds, isEn));
  };
  const openEditForm = (eng: PublicCustomEngineConfig) => {
    setEditingEngine(eng); setFormError(null); setFormTestState({ status: 'idle' }); focusedArgIdxRef.current = null;
    setAdvancedOpen(isPluginCliEngine(eng) ? Boolean(eng.envVarMissing) : false);
    setDraft(createEditDraft(eng)); setView('form');
  };

  const revealValidationError = (err: EngineFormValidationError) => {
    setFormError(err.message);
    if (err.inAdvanced) {
      setAdvancedOpen(true);
      requestAnimationFrame(() => advancedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    }
  };
  const handleTestForm = () => {
    const err = validateEngineForm({ draft, editingEngine, existingIds, hostOnline, forTest: true, pick });
    if (err) { revealValidationError(err); return; }
    setFormError(null); setFormTestState({ status: 'testing' });
    if (!hostWS.send('engines.test', '', '', buildEngineUpsertPayload(draft, editingEngine, true))) {
      setFormTestState({ status: 'error', error: pick('主机未在线', 'Host offline') });
    }
  };
  const handleSaveForm = () => {
    const err = validateEngineForm({ draft, editingEngine, existingIds, hostOnline, forTest: false, pick });
    if (err) { revealValidationError(err); return; }
    setFormError(null); setSaving(true); lastSavedCategoryRef.current = draft.category;
    if (!hostWS.send('engines.upsert', '', '', buildEngineUpsertPayload(draft, editingEngine, false))) {
      setSaving(false); setFormError(pick('主机未在线，无法保存', 'Host offline'));
    }
  };
  const handleToggleEnabled = (eng: PublicCustomEngineConfig) => {
    if (!hostOnline) return;
    setTogglingId(eng.id);
    if (!hostWS.send('engines.upsert', '', '', buildToggleEnginePayload(eng))) setTogglingId(null);
  };
  const handleTestItem = (eng: PublicCustomEngineConfig) => {
    if (!hostOnline) return;
    setItemTestState((prev) => ({ ...prev, [eng.id]: { status: 'testing' } }));
    if (!hostWS.send('engines.test', '', '', buildItemTestPayload(eng))) {
      setItemTestState((prev) => ({ ...prev, [eng.id]: { status: 'error', error: pick('主机未在线', 'Host offline') } }));
    }
  };
  const handleConfirmDelete = () => {
    if (!deleteTarget || !hostOnline) return;
    lastDeletedCategoryRef.current = isPluginCliEngine(deleteTarget) ? 'plugin_cli' : isClaudeCompatEngine(deleteTarget) ? 'claude_compat' : 'api';
    setDeleting(true);
    if (!hostWS.send('engines.delete', '', '', { id: deleteTarget.id })) setDeleting(false);
  };

  const slugTrimmed = draft.slug.trim().toLowerCase();
  const slugValid = editingEngine ? true : validateEngineSlug(slugTrimmed);
  const slugConflict = !editingEngine && customEngines.some((e) => e.id.toLowerCase() === slugTrimmed);
  const deleteMeta = useMemo(() => computeEngineDeleteMeta(deleteTarget, hostAgents, host, isEn), [deleteTarget, hostAgents, host, isEn]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onMouseDown={(e) => { if (e.target === e.currentTarget && !saving && !deleting) onClose(); }}
            className="fixed inset-0 z-[72] flex items-center justify-center bg-black/30 p-3 backdrop-blur-md sm:p-5"
          >
            <motion.div
              data-testid="engines-modal" initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }} transition={APPLE_SPRING}
              className="flex max-h-[84dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/8 dark:ring-white/10"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-4 py-3.5 sm:px-5 sm:py-4">
                {view === 'list' ? (
                  <>
                    <div className="min-w-0">
                      <h2 className="truncate text-[17px] font-bold tracking-tight sm:text-[18px]">{pick('模型与引擎管理', 'Models & Engines')}</h2>
                      {host && <p className="truncate text-xs text-[var(--ink-2)]">{host.name} · {hostOnline ? pick('在线', 'Online') : pick('离线', 'Offline')}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                      <button type="button" data-testid="engines-add-btn" disabled={!hostOnline} onClick={() => openAddApiForm()} className="inline-flex h-8.5 items-center gap-1 rounded-full bg-[#0071e3] px-3 text-xs font-semibold whitespace-nowrap text-white shadow-[0_6px_14px_-6px_rgba(0,113,227,0.55)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0066cc] sm:px-3.5">
                        <Plus size={14} strokeWidth={2.6} /><span className="sm:hidden">{pick('添加', 'Add')}</span><span className="hidden sm:inline">{pick('添加引擎', 'Add Engine')}</span>
                      </button>
                      <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"><X size={16} /></button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <button type="button" onClick={() => { setView('list'); setFormError(null); }} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]">
                        <ArrowLeft size={13} /><span>{pick('返回', 'Back')}</span>
                      </button>
                      <h2 className="truncate text-[16px] font-bold tracking-tight sm:text-[17px]">
                        {editingEngine ? pick(`编辑 ${editingEngine.displayName}`, `Edit ${editingEngine.displayName}`) : pick('添加引擎', 'Add Engine')}
                      </h2>
                      {editingEngine && (
                        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${draft.category === 'plugin_cli' ? 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>
                          {draft.category === 'plugin_cli' && <Terminal size={10} />}
                          <span>{draft.category === 'plugin_cli' ? pick('本机 CLI', 'Plugin CLI') : draft.apiKind === 'api_anthropic' ? 'Anthropic API' : 'OpenAI API'}</span>
                        </span>
                      )}
                    </div>
                    <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"><X size={16} /></button>
                  </>
                )}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                {view === 'list' ? (
                  <EnginesListView
                    host={host} hostOnline={hostOnline} hostAgents={hostAgents} loading={loading} listError={listError}
                    customEngines={customEngines} claudeCompatList={claudeCompatList} apiEngineList={apiEngineList}
                    pluginCliList={pluginCliList} togglingId={togglingId} itemTestState={itemTestState}
                    onOpenAddApi={openAddApiForm} onOpenAddPluginCli={openAddPluginCliForm} onOpenEdit={openEditForm}
                    onToggleEnabled={handleToggleEnabled} onTestItem={handleTestItem} onRequestDelete={setDeleteTarget}
                    onRefreshStatus={() => { fetchList(); hostWS.send('quota.refresh', '', '', {}); }} onFlash={onFlash}
                  />
                ) : (
                  <div className="space-y-4">
                    {!editingEngine && (
                      <div role="tablist" data-testid="engine-category-switch" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
                        <button type="button" role="tab" data-testid="engine-category-api" aria-selected={draft.category === 'api'} onClick={() => switchAddCategory('api')} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${draft.category === 'api' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                          <Plug size={13} /><span>{pick('兼容 API', 'Compatible API')}</span>
                        </button>
                        <button type="button" role="tab" data-testid="engine-category-plugin-cli" aria-selected={draft.category === 'plugin_cli'} onClick={() => switchAddCategory('plugin_cli')} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${draft.category === 'plugin_cli' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                          <Terminal size={13} /><span>{pick('本机插件 CLI', 'Local Plugin CLI')}</span>
                        </button>
                      </div>
                    )}
                    {draft.category === 'api' ? (
                      <ApiEngineFormSection
                        draft={draft} editingEngine={editingEngine} slugTrimmed={slugTrimmed} slugValid={slugValid}
                        slugConflict={slugConflict} advancedOpen={advancedOpen} advancedSectionRef={advancedSectionRef}
                        onUpdateDraft={updateDraft} onApplyPreset={applyApiPreset} onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
                      />
                    ) : (
                      <>
                        <PluginCliFormSection draft={draft} editingEngine={editingEngine} focusedArgIdxRef={focusedArgIdxRef} onUpdateDraft={updateDraft} onApplyPreset={applyPluginCliPreset} />
                        <PluginCliAdvancedSection
                          draft={draft} editingEngine={editingEngine} slugValid={slugValid} slugConflict={slugConflict}
                          advancedOpen={advancedOpen} advancedSectionRef={advancedSectionRef}
                          onUpdateDraft={updateDraft} onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
                        />
                      </>
                    )}
                    <EngineFormStatusBanners category={draft.category} formError={formError} formTestState={formTestState} />
                  </div>
                )}
              </div>

              {view === 'form' && (
                <EngineFormFooter
                  category={draft.category} editing={Boolean(editingEngine)} hostOnline={hostOnline}
                  saving={saving} testStatus={formTestState.status} onTest={handleTestForm}
                  onCancel={() => { setView('list'); setFormError(null); }} onSave={handleSaveForm}
                />
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => !deleting && setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        tone="danger"
        title={deleteTarget ? pick(`确认删除「${deleteTarget.displayName}」？`, `Delete "${deleteTarget.displayName}"?`) : ''}
        description={
          deleteTarget && deleteMeta
            ? deleteMeta.affected.length === 0
              ? pick('将从本机配置移除该引擎，不影响其他引擎与已有对话记录。', 'This removes the engine from your local config. Other engines and chat history stay intact.')
              : deleteMeta.fallbackName
                ? pick(`以下 ${deleteMeta.affected.length} 位 Agent 正在使用该引擎：${deleteMeta.listedNames}。删除后它们将自动切换为「${deleteMeta.fallbackName}」，历史对话与记忆不受影响。`, `${deleteMeta.affected.length} agent(s) currently use this engine: ${deleteMeta.listedNames}. They will automatically switch to "${deleteMeta.fallbackName}" with chat history and memory preserved.`)
                : pick(`以下 ${deleteMeta.affected.length} 位 Agent 正在使用该引擎：${deleteMeta.listedNames}。删除后当前没有其他可用引擎，它们将暂停回复，直到你重新登录终端或添加新引擎。`, `${deleteMeta.affected.length} agent(s) currently use this engine: ${deleteMeta.listedNames}. No other engine is ready, so they will pause until you sign in to a CLI or add a new engine.`)
            : ''
        }
        confirmLabel={deleting ? pick('删除中…', 'Deleting…') : pick('确认删除', 'Delete Engine')}
      />
    </>,
    document.body,
  );
}
