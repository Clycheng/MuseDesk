import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildEngineUpsertPayload, buildItemTestPayload, buildToggleEnginePayload, computeEngineDeleteMeta,
  createApiDraft, createEditDraft, createPluginCliDraft, type EngineFormDraft,
  type EngineFormValidationError, type TestResultState, validateEngineForm,
} from '@/features/engines/engineFormHelpers';
import { buildQuickModelSwitchPayload, validateClientModelName } from '@/features/engines/engineModelHelpers';
import {
  API_ENGINE_PRESETS, isApiEngine, isClaudeCompatEngine, isPluginCliEngine, PLUGIN_CLI_PRESETS, validateEngineSlug,
} from '@/lib/constants';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import type {
  Agent, ApiEnginePreset, Host, PluginCliPreset, PublicCustomEngineConfig, WsEnvelope,
} from '@/types/musedesk';
import { applyApiPresetToDraft, applyPluginCliPresetToDraft, dispatchEnginesWsEnvelope } from './enginesModalHelpers';

export interface UseEnginesModalControllerParams {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agents: Agent[];
  wsStatus: WsConnectionStatus;
  onFlash?: (text: string) => void;
  pick: (zh: string, en: string) => string;
  isEn: boolean;
}

export function useEnginesModalController({
  open, onClose, host, agents, wsStatus, onFlash, pick, isEn,
}: UseEnginesModalControllerParams) {
  const [view, setView] = useState<'list' | 'form'>('list');
  const [loading, setLoading] = useState(false);
  const [customEngines, setCustomEngines] = useState<PublicCustomEngineConfig[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [switchingModelId, setSwitchingModelId] = useState<string | null>(null);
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
  const lastSwitchedModelRef = useRef<{ id: string; displayName: string; model: string } | null>(null);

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
    if (!open || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleteTarget) {
        if (view === 'form') { setView('list'); setFormError(null); } else onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, view, deleteTarget, onClose]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onEnv = (evt: Event) =>
      dispatchEnginesWsEnvelope((evt as CustomEvent<WsEnvelope>).detail, {
        view, pick, onFlash, lastSavedCategoryRef, lastDeletedCategoryRef, lastSwitchedModelRef,
        setLoading, setListError, setCustomEngines, setSaving, setTogglingId, setSwitchingModelId, setFormError,
        setView, setEditingEngine, setDeleting, setDeleteTarget, setFormTestState, setItemTestState,
      });
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, view, pick, onFlash]);

  const applyApiPreset = (p: ApiEnginePreset) => {
    setDraft((prev) => applyApiPresetToDraft(prev, p, editingEngine, existingIds, isEn));
    setFormTestState({ status: 'idle' }); setFormError(null);
  };
  const applyPluginCliPreset = (p: PluginCliPreset) => {
    setDraft((prev) => applyPluginCliPresetToDraft(prev, p, editingEngine, existingIds, isEn));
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
  const handleQuickSwitchModel = (eng: PublicCustomEngineConfig, nextModel: string) => {
    if (!hostOnline || switchingModelId !== null) return;
    const valid = validateClientModelName(nextModel);
    if (!valid.ok || !valid.value || valid.value === eng.model) return;
    setListError(null); setSwitchingModelId(eng.id);
    lastSwitchedModelRef.current = { id: eng.id, displayName: eng.displayName, model: valid.value };
    if (!hostWS.send('engines.upsert', '', '', buildQuickModelSwitchPayload(eng, valid.value))) {
      setSwitchingModelId(null); lastSwitchedModelRef.current = null;
      setListError(pick('主机未在线，无法切换默认模型', 'Host offline. Cannot switch model.'));
    }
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

  return {
    view, loading, customEngines, listError, togglingId, switchingModelId, itemTestState, editingEngine, draft, advancedOpen,
    saving, formError, formTestState, deleteTarget, deleting, focusedArgIdxRef, advancedSectionRef,
    hostOnline, hostAgents, claudeCompatList, apiEngineList, pluginCliList, slugTrimmed, slugValid, slugConflict, deleteMeta,
    setAdvancedOpen, setDeleteTarget, updateDraft, fetchList, applyApiPreset, applyPluginCliPreset,
    openAddApiForm, openAddPluginCliForm, switchAddCategory, openEditForm, handleTestForm, handleSaveForm,
    handleToggleEnabled, handleQuickSwitchModel, handleTestItem, handleConfirmDelete, backToList: () => { setView('list'); setFormError(null); },
  };
}
