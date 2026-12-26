import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Info,
  Loader2,
  MessageSquare,
  Pencil,
  Plug,
  Plus,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  API_ENGINE_PRESETS,
  APPLE_SPRING,
  BUILTIN_ENGINES,
  ENGINE_FULL,
  generateUniqueEngineSlug,
  getApiEnginePreset,
  getEngineDisplayName,
  getHostEngineList,
  isBuiltinEngine,
  isEngineReady,
  isLocalEndpointUrl,
  toBackendEngineId,
  toUIEngineKey,
  validateEngineSlug,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import { EngineLogo } from '@/components/Avatar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type {
  Agent,
  ApiEnginePreset,
  Host,
  PublicCustomEngineConfig,
  WsEnvelope,
} from '@/types/musedesk';

interface TestResultState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  latencyMs?: number;
  error?: string;
}

export interface EnginesModalProps {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agents: Agent[];
  wsStatus?: WsConnectionStatus;
  onFlash?: (text: string) => void;
}

export function EnginesModal({
  open,
  onClose,
  host,
  agents,
  wsStatus = 'connected',
  onFlash,
}: EnginesModalProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';

  const [view, setView] = useState<'list' | 'form'>('list');
  const [loading, setLoading] = useState(false);
  const [customEngines, setCustomEngines] = useState<PublicCustomEngineConfig[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [itemTestState, setItemTestState] = useState<Record<string, TestResultState>>({});

  // Form state
  const [editingEngine, setEditingEngine] = useState<PublicCustomEngineConfig | null>(null);
  const [provider, setProvider] = useState('deepseek');
  const [displayName, setDisplayName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [kind, setKind] = useState<'api_openai' | 'api_anthropic'>('api_openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [slug, setSlug] = useState('');
  const [contextWindow, setContextWindow] = useState('128000');
  const [accentColor, setAccentColor] = useState('#2563eb');
  const [enableTools, setEnableTools] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formTestState, setFormTestState] = useState<TestResultState>({ status: 'idle' });

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<PublicCustomEngineConfig | null>(null);
  const [deleting, setDeleting] = useState(false);

  const hostId = host?.id ?? null;
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const hostAgents = useMemo(
    () => (hostId ? agents.filter((a) => a.hostId === hostId) : []),
    [agents, hostId],
  );

  const initSessionKeyRef = useRef<string | null>(null);
  const prevOnlineRef = useRef<boolean>(false);

  const fetchList = useCallback(() => {
    if (!hostId || !hostOnline) return;
    setLoading(true);
    setListError(null);
    const ok = hostWS.send('engines.list', '', '', {});
    if (!ok) {
      setLoading(false);
    }
  }, [hostId, hostOnline]);

  useEffect(() => {
    if (!open) {
      initSessionKeyRef.current = null;
      prevOnlineRef.current = false;
      return;
    }
    const sessionKey = hostId || '__none__';
    if (initSessionKeyRef.current !== sessionKey) {
      initSessionKeyRef.current = sessionKey;
      prevOnlineRef.current = hostOnline;
      setView('list');
      setEditingEngine(null);
      setDeleteTarget(null);
      setFormError(null);
      setFormTestState({ status: 'idle' });
      setItemTestState({});
      if (hostId && hostOnline) {
        fetchList();
      }
      return;
    }
    if (!prevOnlineRef.current && hostOnline && hostId) {
      fetchList();
    }
    prevOnlineRef.current = hostOnline;
  }, [open, hostId, hostOnline, fetchList]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleteTarget) {
        if (view === 'form') {
          setView('list');
          setFormError(null);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, view, deleteTarget, onClose]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env || !env.type) return;
      const b = (env.body || {}) as Record<string, unknown>;

      if (env.type === 'engines.list.result') {
        setLoading(false);
        if (b.ok === false) {
          setListError(String(b.error || pick('读取引擎配置失败', 'Failed to load engines')));
          return;
        }
        if (Array.isArray(b.customEngines)) {
          setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
        }
        return;
      }

      if (env.type === 'engines.upsert.result') {
        setSaving(false);
        setTogglingId(null);
        if (b.ok === false) {
          const msg = String(b.error || pick('保存失败', 'Failed to save engine'));
          if (view === 'form') setFormError(msg);
          else setListError(msg);
          return;
        }
        if (Array.isArray(b.customEngines)) {
          setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
        }
        if (view === 'form') {
          setView('list');
          setEditingEngine(null);
          setFormError(null);
          onFlash?.(pick('API 引擎已保存并热生效', 'API engine saved and activated'));
        }
        return;
      }

      if (env.type === 'engines.delete.result') {
        setDeleting(false);
        setDeleteTarget(null);
        if (b.ok === false) {
          setListError(String(b.error || pick('删除失败', 'Failed to delete engine')));
          return;
        }
        if (Array.isArray(b.customEngines)) {
          setCustomEngines(b.customEngines as PublicCustomEngineConfig[]);
        }
        onFlash?.(pick('已删除自定义 API 引擎', 'Custom API engine deleted'));
        return;
      }

      if (env.type === 'engines.test.result') {
        const resId = String(b.id || '');
        const ok = Boolean(b.ok);
        const nextState: TestResultState = ok
          ? { status: 'ok', latencyMs: Number(b.latencyMs ?? 0) }
          : { status: 'error', error: String(b.error || pick('连接失败', 'Connection failed')) };
        if (view === 'form') {
          setFormTestState(nextState);
        }
        if (resId) {
          setItemTestState((prev) => ({ ...prev, [resId]: nextState }));
        }
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, view, pick, onFlash]);

  const openAddForm = (preset?: ApiEnginePreset) => {
    const p = preset || API_ENGINE_PRESETS[0];
    const existingIds = customEngines.map((e) => e.id);
    setEditingEngine(null);
    setProvider(p.provider);
    setDisplayName(isEn ? p.labelEn : p.labelZh);
    setNameTouched(false);
    setKind(p.kind);
    setBaseUrl(p.defaultBaseUrl);
    setModel(p.defaultModel);
    setApiKey('');
    setClearApiKey(false);
    setShowKey(false);
    setSlug(generateUniqueEngineSlug(p.defaultSlug, existingIds));
    setContextWindow(String(p.defaultContextWindow));
    setAccentColor(p.accentColor);
    setEnableTools(true);
    setAdvancedOpen(false);
    setFormError(null);
    setFormTestState({ status: 'idle' });
    setView('form');
  };

  const openEditForm = (eng: PublicCustomEngineConfig) => {
    setEditingEngine(eng);
    setProvider(eng.provider || 'custom');
    setDisplayName(eng.displayName);
    setNameTouched(true);
    setKind(eng.kind === 'api_anthropic' ? 'api_anthropic' : 'api_openai');
    setBaseUrl(eng.baseUrl);
    setModel(eng.model);
    setApiKey('');
    setClearApiKey(false);
    setShowKey(false);
    setSlug(eng.id);
    setContextWindow(String(eng.contextWindow || 128000));
    setAccentColor(eng.accentColor || getApiEnginePreset(eng.provider)?.accentColor || '#0284c7');
    setEnableTools(eng.enableTools !== false);
    setAdvancedOpen(false);
    setFormError(null);
    setFormTestState({ status: 'idle' });
    setView('form');
  };

  const applyPreset = (p: ApiEnginePreset) => {
    const existingIds = customEngines.map((e) => e.id);
    setProvider(p.provider);
    if (!nameTouched && !editingEngine) {
      setDisplayName(isEn ? p.labelEn : p.labelZh);
    }
    setKind(p.kind);
    setBaseUrl(p.defaultBaseUrl);
    setModel(p.defaultModel);
    setContextWindow(String(p.defaultContextWindow));
    setAccentColor(p.accentColor);
    if (!editingEngine) {
      setSlug(generateUniqueEngineSlug(p.defaultSlug, existingIds));
    }
    setFormTestState({ status: 'idle' });
    setFormError(null);
  };

  const activePreset = useMemo(() => getApiEnginePreset(provider), [provider]);
  const allowsEmptyKey = provider === 'ollama' || isLocalEndpointUrl(baseUrl);
  const slugTrimmed = slug.trim().toLowerCase();
  const slugValid = editingEngine ? true : validateEngineSlug(slugTrimmed);
  const slugConflict = !editingEngine && customEngines.some((e) => e.id.toLowerCase() === slugTrimmed);

  const validateForm = (forTest = false): string | null => {
    if (!hostOnline) {
      return pick('主机当前离线，请先在电脑端启动 musedesk-node', 'Host is offline. Start musedesk-node on your computer first.');
    }
    if (!forTest) {
      if (!displayName.trim()) return pick('请填写显示名称', 'Display name is required');
      if (!editingEngine && (!slugValid || slugConflict)) {
        return slugConflict
          ? pick(`引擎标识「${slugTrimmed}」已存在，请换一个`, `Engine ID "${slugTrimmed}" already exists`)
          : pick(
              '仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名',
              'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs',
            );
      }
    }
    const trimmedUrl = baseUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      return pick('接口地址须以 http:// 或 https:// 开头', 'Base URL must start with http:// or https://');
    }
    if (!model.trim()) {
      return pick('请填写模型名称', 'Model name is required');
    }
    const hasExistingSavedKey = Boolean(editingEngine?.hasApiKey && !clearApiKey);
    if (!allowsEmptyKey && !apiKey.trim() && !hasExistingSavedKey) {
      return pick('请填写 API Key（或 $ENV_VAR 环境变量名）', 'API Key (or $ENV_VAR) is required');
    }
    return null;
  };

  const handleTestForm = () => {
    const err = validateForm(true);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setFormTestState({ status: 'testing' });
    const ok = hostWS.send('engines.test', '', '', {
      id: editingEngine ? editingEngine.id : '',
      displayName: displayName.trim(),
      kind,
      provider,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim(),
      clearApiKey,
    });
    if (!ok) {
      setFormTestState({ status: 'error', error: pick('主机未在线', 'Host offline') });
    }
  };

  const handleSaveForm = () => {
    const err = validateForm(false);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setSaving(true);
    const parsedCtx = Number.parseInt(contextWindow, 10);
    const ok = hostWS.send('engines.upsert', '', '', {
      id: editingEngine ? editingEngine.id : slugTrimmed,
      displayName: displayName.trim(),
      kind,
      provider,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim(),
      clearApiKey,
      contextWindow: Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : 128000,
      accentColor,
      enabled: editingEngine ? editingEngine.enabled : true,
      enableTools,
    });
    if (!ok) {
      setSaving(false);
      setFormError(pick('主机未在线，无法保存', 'Host offline'));
    }
  };

  const handleToggleEnabled = (eng: PublicCustomEngineConfig) => {
    if (!hostOnline) return;
    setTogglingId(eng.id);
    const ok = hostWS.send('engines.upsert', '', '', {
      id: eng.id,
      displayName: eng.displayName,
      kind: eng.kind,
      provider: eng.provider,
      baseUrl: eng.baseUrl,
      model: eng.model,
      apiKey: '',
      contextWindow: eng.contextWindow,
      accentColor: eng.accentColor,
      enabled: !eng.enabled,
      enableTools: eng.enableTools !== false,
    });
    if (!ok) setTogglingId(null);
  };

  const handleTestItem = (eng: PublicCustomEngineConfig) => {
    if (!hostOnline) return;
    setItemTestState((prev) => ({ ...prev, [eng.id]: { status: 'testing' } }));
    const ok = hostWS.send('engines.test', '', '', {
      id: eng.id,
      displayName: eng.displayName,
      kind: eng.kind,
      provider: eng.provider,
      baseUrl: eng.baseUrl,
      model: eng.model,
      apiKey: '',
    });
    if (!ok) {
      setItemTestState((prev) => ({
        ...prev,
        [eng.id]: { status: 'error', error: pick('主机未在线', 'Host offline') },
      }));
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget || !hostOnline) return;
    setDeleting(true);
    const ok = hostWS.send('engines.delete', '', '', { id: deleteTarget.id });
    if (!ok) {
      setDeleting(false);
    }
  };

  const deleteMeta = useMemo(() => {
    if (!deleteTarget) return null;
    const affected = hostAgents.filter((a) => toBackendEngineId(a.engine) === deleteTarget.id);
    const allEngines = getHostEngineList(host);
    const fallback =
      allEngines.find((e) => isBuiltinEngine(e.engine) && isEngineReady(host, e.engine)) ||
      allEngines.find((e) => !isBuiltinEngine(e.engine) && e.engine !== deleteTarget.id && isEngineReady(host, e.engine));
    const fallbackName = fallback ? getEngineDisplayName(host, fallback.engine) : '';
    const listedNames =
      affected.length <= 5
        ? affected.map((a) => a.name).join(isEn ? ', ' : '、')
        : isEn
          ? `${affected.slice(0, 5).map((a) => a.name).join(', ')} and ${affected.length - 5} more`
          : `${affected.slice(0, 5).map((a) => a.name).join('、')} 等 ${affected.length} 位`;
    return { affected, fallbackName, listedNames };
  }, [deleteTarget, hostAgents, host, isEn]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !saving && !deleting) onClose();
            }}
            className="fixed inset-0 z-[72] flex items-center justify-center bg-black/30 p-3 backdrop-blur-md sm:p-5"
          >
            <motion.div
              data-testid="engines-modal"
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.97 }}
              transition={APPLE_SPRING}
              className="flex max-h-[84dvh] w-full max-w-[600px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/8 dark:ring-white/10"
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-4 py-3.5 sm:px-5 sm:py-4">
                {view === 'list' ? (
                  <>
                    <div className="min-w-0">
                      <h2 className="truncate text-[17px] font-bold tracking-tight sm:text-[18px]">
                        {pick('模型与引擎管理', 'Models & Engines')}
                      </h2>
                      {host && (
                        <p className="truncate text-xs text-[var(--ink-2)]">
                          {host.name} · {hostOnline ? pick('在线', 'Online') : pick('离线', 'Offline')}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        disabled={!hostOnline}
                        onClick={() => openAddForm()}
                        className="inline-flex h-8.5 items-center gap-1 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold whitespace-nowrap text-white shadow-[0_6px_14px_-6px_var(--accent)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 sm:px-3.5"
                      >
                        <Plus size={14} strokeWidth={2.6} />
                        <span className="sm:hidden">{pick('添加', 'Add')}</span>
                        <span className="hidden sm:inline">{pick('添加 API 引擎', 'Add API Engine')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        aria-label={pick('关闭', 'Close')}
                        className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setView('list');
                          setFormError(null);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                      >
                        <ArrowLeft size={13} />
                        <span>{pick('返回', 'Back')}</span>
                      </button>
                      <h2 className="truncate text-[16px] font-bold tracking-tight sm:text-[17px]">
                        {editingEngine
                          ? pick(`编辑 ${editingEngine.displayName}`, `Edit ${editingEngine.displayName}`)
                          : pick('添加 API 引擎', 'Add API Engine')}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={onClose}
                      aria-label={pick('关闭', 'Close')}
                      className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"
                    >
                      <X size={16} />
                    </button>
                  </>
                )}
              </div>

              {/* Body */}
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                {view === 'list' ? (
                  <div className="space-y-4">
                    {/* Zero-cloud 0600 privacy banner */}
                    <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#065f46] dark:bg-emerald-500/15 dark:text-[#a7f3d0]">
                      <ShieldCheck size={16} className="mt-0.5 shrink-0" />
                      <span>
                        {pick(
                          'API Key 仅以 0600 权限保存在你的电脑（~/.musedesk/engines.json），云端与中继不存储、不记录密钥。',
                          'API keys are saved locally with 0600 permissions (~/.musedesk/engines.json) and never stored or logged on cloud servers.',
                        )}
                      </span>
                    </div>

                    {!hostOnline && (
                      <div className="flex items-start gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                        <AlertCircle size={15} className="mt-0.5 shrink-0" />
                        <span>
                          {pick(
                            '主机当前离线，请先在电脑端启动 musedesk-node',
                            'Host is offline. Start musedesk-node on your computer first.',
                          )}
                        </span>
                      </div>
                    )}

                    {listError && (
                      <div className="flex items-start gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
                        <AlertCircle size={15} className="mt-0.5 shrink-0" />
                        <span className="break-words">{listError}</span>
                      </div>
                    )}

                    {/* Custom API Engines Section */}
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--ink-2)]">
                          {pick('自定义 API 引擎', 'Custom API Engines')} ({customEngines.length})
                        </span>
                        {loading && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                            <Loader2 size={11} className="animate-spin" />
                            {pick('读取中…', 'Loading…')}
                          </span>
                        )}
                      </div>

                      {customEngines.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4">
                          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                            {pick(
                              '还没有配置自定义 API 引擎，选一个常用预设即可快速接入：',
                              'No custom API engines yet. Pick a preset to get started:',
                            )}
                          </p>
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {API_ENGINE_PRESETS.map((p) => (
                              <button
                                key={p.provider}
                                type="button"
                                disabled={!hostOnline}
                                onClick={() => openAddForm(p)}
                                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 py-1 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/10"
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: p.accentColor }}
                                />
                                <span>{isEn ? p.labelEn : p.labelZh}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 dark:ring-white/8">
                          {customEngines.map((eng) => {
                            const boundCount = hostAgents.filter(
                              (a) => toBackendEngineId(a.engine) === eng.id,
                            ).length;
                            const testSt = itemTestState[eng.id];
                            const protoLabel = eng.kind === 'api_anthropic' ? 'Anthropic API' : 'OpenAI API';
                            const keyLabel = eng.hasApiKey
                              ? eng.apiKeyPreview || '****'
                              : pick('无需密钥', 'No key required');
                            const isToggling = togglingId === eng.id;

                            return (
                              <div key={eng.id} className="space-y-2.5 p-3.5 sm:p-4">
                                <div className="flex items-start justify-between gap-2.5">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <EngineLogo engine={toUIEngineKey(eng.id)} provider={eng.provider} size="md" />
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="truncate text-sm font-bold text-[var(--ink)]">
                                          {eng.displayName}
                                        </span>
                                        <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">
                                          {protoLabel}
                                        </span>
                                        {eng.enableTools !== false ? (
                                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                                            <Wrench size={10} className="shrink-0" />
                                            <span>{pick('工作区工具', 'Workspace Tools')}</span>
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)]">
                                            <MessageSquare size={10} className="shrink-0" />
                                            <span>{pick('仅对话', 'Chat Only')}</span>
                                          </span>
                                        )}
                                        {eng.envVarMissing && (
                                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:text-amber-300">
                                            {pick('环境变量未设置', 'Env var missing')}
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-2)]">
                                        <span className="truncate font-mono">{eng.model}</span>
                                        <span>·</span>
                                        <span className="font-mono text-[11px]">{keyLabel}</span>
                                        {boundCount > 0 && (
                                          <>
                                            <span>·</span>
                                            <span>
                                              {pick(`${boundCount} 位 Agent 使用中`, `Used by ${boundCount} agent(s)`)}
                                            </span>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={eng.enabled}
                                    aria-label={pick(
                                      `${eng.enabled ? '停用' : '启用'} ${eng.displayName}`,
                                      `${eng.enabled ? 'Disable' : 'Enable'} ${eng.displayName}`,
                                    )}
                                    disabled={!hostOnline || isToggling}
                                    onClick={() => handleToggleEnabled(eng)}
                                    className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition disabled:opacity-45 ${
                                      eng.enabled
                                        ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]'
                                        : 'bg-[var(--fill)] text-[var(--ink-3)]'
                                    }`}
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        eng.enabled ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                                      }`}
                                    />
                                    <span>{eng.enabled ? pick('就绪', 'Ready') : pick('已停用', 'Disabled')}</span>
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={!hostOnline || testSt?.status === 'testing'}
                                    onClick={() => handleTestItem(eng)}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:opacity-45 dark:ring-white/10"
                                  >
                                    {testSt?.status === 'testing' ? (
                                      <Loader2 size={12} className="animate-spin text-[var(--accent)]" />
                                    ) : (
                                      <Plug size={12} className="text-[var(--accent)]" />
                                    )}
                                    <span>
                                      {testSt?.status === 'testing'
                                        ? pick('测试中…', 'Testing…')
                                        : pick('测试连接', 'Test Connection')}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!hostOnline}
                                    onClick={() => openEditForm(eng)}
                                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink-2)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] hover:text-[var(--ink)] disabled:opacity-45 dark:ring-white/10"
                                  >
                                    <Pencil size={12} />
                                    <span>{pick('编辑', 'Edit')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!hostOnline}
                                    onClick={() => setDeleteTarget(eng)}
                                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-red-600 ring-1 ring-black/6 transition hover:bg-red-500/10 disabled:opacity-45 dark:text-red-400 dark:ring-white/10"
                                  >
                                    <Trash2 size={12} />
                                    <span>{pick('删除', 'Delete')}</span>
                                  </button>
                                </div>

                                {testSt && testSt.status === 'ok' && (
                                  <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]">
                                    <Check size={13} strokeWidth={2.8} className="shrink-0" />
                                    <span>
                                      {pick(
                                        `连接成功 · 响应耗时 ${testSt.latencyMs ?? 0} ms`,
                                        `Connected · ${testSt.latencyMs ?? 0} ms`,
                                      )}
                                    </span>
                                  </div>
                                )}
                                {testSt && testSt.status === 'error' && (
                                  <div className="flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
                                    <AlertCircle size={13} className="mt-0.5 shrink-0" />
                                    <span className="break-words">
                                      {pick(`连接失败：${testSt.error}`, `Connection failed: ${testSt.error}`)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Honest capability boundary note */}
                      <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                        <Info size={13.5} className="mt-0.5 shrink-0 text-[var(--ink-3)]" />
                        <span>
                          {pick(
                            '已开启「工作区工具」的 API 引擎可按 Agent 权限读取/编辑工作区文件、按需加载 Skill、检索记忆与运行命令；不支持工具的模型会自动回退纯对话。',
                            'API engines with Workspace Tools enabled can read/edit workspace files, load skills on demand, search memory, and run commands under your Agent’s permission mode. Models without tool support automatically fall back to plain chat.',
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Built-in local CLIs (Read-only) */}
                    <div>
                      <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">
                        {pick('内置本地终端（只读）', 'Built-in Local CLIs (Read-only)')}
                      </div>
                      <div className="grid grid-cols-1 gap-2 rounded-2xl bg-[var(--fill-2)] p-3 sm:grid-cols-3">
                        {BUILTIN_ENGINES.map((e) => {
                          const logged = Boolean(host?.engines[e]?.logged);
                          return (
                            <div
                              key={e}
                              className="flex items-center gap-2 rounded-xl bg-[var(--surface-solid)] px-2.5 py-2 ring-1 ring-black/5 dark:ring-white/8"
                            >
                              <EngineLogo engine={e} size="sm" />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-semibold text-[var(--ink)]">
                                  {ENGINE_FULL[e]}
                                </div>
                                <div className="flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${logged ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`}
                                  />
                                  <span>{logged ? pick('已登录', 'Signed in') : pick('未登录', 'Signed out')}</span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Preset Selector */}
                    {!editingEngine && (
                      <div>
                        <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">
                          {pick('选择预设（一键填入默认接口与推荐模型）', 'Choose a preset (auto-fills endpoint & model)')}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {API_ENGINE_PRESETS.map((p) => {
                            const selected = provider === p.provider;
                            return (
                              <button
                                key={p.provider}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => applyPreset(p)}
                                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                                  selected
                                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                                }`}
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: p.accentColor }}
                                />
                                <span>{isEn ? p.labelEn : p.labelZh}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Display Name */}
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
                        {pick('显示名称', 'Display Name')} *
                      </label>
                      <input
                        value={displayName}
                        onChange={(e) => {
                          setDisplayName(e.target.value);
                          setNameTouched(e.target.value.trim().length > 0);
                        }}
                        maxLength={32}
                        placeholder={pick('例如：DeepSeek', 'e.g. DeepSeek')}
                        className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                      />
                    </div>

                    {/* Protocol */}
                    <div>
                      <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">
                        {pick('兼容协议', 'Protocol')} *
                      </div>
                      <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
                        {(
                          [
                            ['api_openai', pick('OpenAI 兼容', 'OpenAI-compatible')],
                            ['api_anthropic', pick('Anthropic 兼容', 'Anthropic-compatible')],
                          ] as const
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            role="radio"
                            aria-checked={kind === k}
                            onClick={() => setKind(k)}
                            className={`h-8.5 rounded-lg text-xs font-semibold transition ${
                              kind === k
                                ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                                : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Base URL */}
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
                        {pick('接口地址 (Base URL)', 'Base URL')} *
                      </label>
                      <input
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder={
                          kind === 'api_anthropic'
                            ? 'https://api.anthropic.com'
                            : 'https://api.deepseek.com/v1'
                        }
                        className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                      />
                    </div>

                    {/* Model */}
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
                        {pick('模型名称', 'Model')} *
                      </label>
                      <input
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder={pick('输入服务商提供的模型名称', 'Enter the model ID from your provider')}
                        className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                      />
                      {activePreset && activePreset.suggestedModels.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-[var(--ink-3)]">{pick('常用模型：', 'Suggested:')}</span>
                          {activePreset.suggestedModels.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setModel(m)}
                              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium transition ${
                                model === m
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* API Key */}
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-[var(--ink-2)]">
                          API Key {allowsEmptyKey ? pick('（可选）', '(Optional)') : '*'}
                        </label>
                        {editingEngine?.hasApiKey && allowsEmptyKey && !clearApiKey && (
                          <button
                            type="button"
                            onClick={() => {
                              setClearApiKey(true);
                              setApiKey('');
                            }}
                            className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
                          >
                            {pick('清除已保存的密钥', 'Clear saved key')}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showKey ? 'text' : 'password'}
                          autoComplete="off"
                          spellCheck={false}
                          value={apiKey}
                          onChange={(e) => {
                            setApiKey(e.target.value);
                            if (clearApiKey) setClearApiKey(false);
                          }}
                          placeholder={
                            editingEngine
                              ? clearApiKey
                                ? pick('将清除已保存密钥（本地端点可留空）', 'Saved key will be cleared (optional locally)')
                                : editingEngine.hasApiKey
                                  ? pick(
                                      `已保存（${editingEngine.apiKeyPreview || '****'}），留空保持原密钥不变`,
                                      `Saved (${editingEngine.apiKeyPreview || '****'}) — leave blank to keep current key`,
                                    )
                                  : pick('当前未配置密钥（本地端点可留空）', 'No key set (optional for local endpoints)')
                              : allowsEmptyKey
                                ? pick('本地端点可留空，如设置了鉴权也可填写', 'Optional for local endpoints')
                                : pick(
                                    '输入 API Key，或填写 $DEEPSEEK_API_KEY 引用本机环境变量',
                                    'Enter API key or $DEEPSEEK_API_KEY for a local env var',
                                  )
                          }
                          className="h-10 w-full rounded-xl bg-[var(--fill-2)] pr-10 pl-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((v) => !v)}
                          aria-label={showKey ? pick('隐藏密钥', 'Hide API key') : pick('显示密钥', 'Show API key')}
                          className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"
                        >
                          {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                        {pick(
                          '支持 $ENV_VAR 格式，由本机运行时自动读取环境变量。',
                          'Supports $ENV_VAR to read from your local environment at runtime.',
                        )}
                      </p>
                    </div>

                    {/* Local Workspace Tools Toggle */}
                    <div className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[var(--ink)]">
                          {pick('本机工作区工具 (Tool Calling)', 'Local Workspace Tools (Tool Calling)')}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">
                          {pick(
                            '允许模型在当前工作区安全范围内读写文件、按需加载 Skill、检索记忆与受审批运行命令。若目标模型不支持工具调用，运行时会自动回退纯对话。',
                            'Lets the model read/edit workspace files, load skills on demand, search memory, and run approved commands within safety guards. Models without tool support automatically fall back to plain chat.',
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        data-testid="engine-enable-tools-switch"
                        aria-checked={enableTools}
                        aria-label={pick('本机工作区工具 (Tool Calling)', 'Local Workspace Tools (Tool Calling)')}
                        onClick={() => setEnableTools((v) => !v)}
                        className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition ${
                          enableTools
                            ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]'
                            : 'bg-[var(--fill)] text-[var(--ink-2)]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            enableTools ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                          }`}
                        />
                        <span>{enableTools ? pick('开启', 'On') : pick('关闭', 'Off')}</span>
                      </button>
                    </div>

                    {/* Advanced Collapsible */}
                    <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => setAdvancedOpen((v) => !v)}
                        className="flex w-full items-center justify-between text-xs font-semibold text-[var(--ink-2)]"
                      >
                        <span>
                          {pick(
                            `高级设置（引擎标识 ${slugTrimmed || '自动'} · 上下文窗口 ${contextWindow || '128000'}）`,
                            `Advanced (ID: ${slugTrimmed || 'auto'} · Context: ${contextWindow || '128000'})`,
                          )}
                        </span>
                        <ChevronDown
                          size={14}
                          className={`transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {advancedOpen && (
                        <div className="mt-3 space-y-3 border-t border-[var(--sep)] pt-3">
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
                              {pick('引擎标识 (ID)', 'Engine ID')}
                            </label>
                            <input
                              value={slug}
                              readOnly={Boolean(editingEngine)}
                              onChange={(e) => setSlug(e.target.value.toLowerCase())}
                              className={`h-9 w-full rounded-xl px-3 font-mono text-xs outline-none ${
                                editingEngine
                                  ? 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-3)]'
                                  : 'bg-[var(--surface-solid)] ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10'
                              }`}
                            />
                            {!editingEngine && (!slugValid || slugConflict) && (
                              <p className="mt-1 text-[11px] text-[#b91c1c] dark:text-[#fca5a5]">
                                {slugConflict
                                  ? pick('该引擎标识已被使用，请换一个', 'This engine ID is already taken')
                                  : pick(
                                      '仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名',
                                      'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs',
                                    )}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
                              {pick('上下文窗口 (Tokens)', 'Context Window (Tokens)')}
                            </label>
                            <input
                              type="number"
                              min={4096}
                              max={2000000}
                              value={contextWindow}
                              onChange={(e) => setContextWindow(e.target.value)}
                              className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                            />
                            <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                              {pick('用于计算上下文容量条，不了解可保持默认。', 'Used for the context usage bar. Keep default if unsure.')}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Inline Form Validation or Test Result */}
                    {formError && (
                      <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <span className="break-words">{formError}</span>
                      </div>
                    )}
                    {formTestState.status === 'ok' && (
                      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]">
                        <Check size={14} strokeWidth={2.8} className="shrink-0" />
                        <span>
                          {pick(
                            `连接成功 · 响应耗时 ${formTestState.latencyMs ?? 0} ms`,
                            `Connected · ${formTestState.latencyMs ?? 0} ms`,
                          )}
                        </span>
                      </div>
                    )}
                    {formTestState.status === 'error' && (
                      <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <span className="break-words">
                          {pick(`连接失败：${formTestState.error}`, `Connection failed: ${formTestState.error}`)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Form Footer */}
              {view === 'form' && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3 sm:px-5">
                  <button
                    type="button"
                    disabled={!hostOnline || formTestState.status === 'testing' || saving}
                    onClick={handleTestForm}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
                  >
                    {formTestState.status === 'testing' ? (
                      <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
                    ) : (
                      <Plug size={13} className="text-[var(--accent)]" />
                    )}
                    <span>
                      {formTestState.status === 'testing'
                        ? pick('测试中…', 'Testing…')
                        : pick('测试连接', 'Test Connection')}
                    </span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setView('list');
                        setFormError(null);
                      }}
                      className="h-9 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold whitespace-nowrap text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
                    >
                      {pick('取消', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      disabled={!hostOnline || saving}
                      onClick={handleSaveForm}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold whitespace-nowrap text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {saving && <Loader2 size={13} className="animate-spin" />}
                      <span>
                        {editingEngine ? pick('保存修改', 'Save Changes') : pick('保存并启用', 'Save & Enable')}
                      </span>
                    </button>
                  </div>
                </div>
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
        title={
          deleteTarget
            ? pick(`确认删除「${deleteTarget.displayName}」？`, `Delete "${deleteTarget.displayName}"?`)
            : ''
        }
        description={
          deleteTarget && deleteMeta
            ? deleteMeta.affected.length === 0
              ? pick(
                  '将从本机配置移除该引擎，不影响其他引擎与已有对话记录。',
                  'This removes the engine from your local config. Other engines and chat history stay intact.',
                )
              : deleteMeta.fallbackName
                ? pick(
                    `以下 ${deleteMeta.affected.length} 位 Agent 正在使用该引擎：${deleteMeta.listedNames}。删除后它们将自动切换为「${deleteMeta.fallbackName}」，历史对话与记忆不受影响。`,
                    `${deleteMeta.affected.length} agent(s) currently use this engine: ${deleteMeta.listedNames}. They will automatically switch to "${deleteMeta.fallbackName}" with chat history and memory preserved.`,
                  )
                : pick(
                    `以下 ${deleteMeta.affected.length} 位 Agent 正在使用该引擎：${deleteMeta.listedNames}。删除后当前没有其他可用引擎，它们将暂停回复，直到你重新登录终端或添加新引擎。`,
                    `${deleteMeta.affected.length} agent(s) currently use this engine: ${deleteMeta.listedNames}. No other engine is ready, so they will pause until you sign in to a CLI or add a new engine.`,
                  )
            : ''
        }
        confirmLabel={deleting ? pick('删除中…', 'Deleting…') : pick('确认删除', 'Delete Engine')}
      />
    </>,
    document.body,
  );
}
