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
  Terminal,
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
  getPluginCliPreset,
  isBuiltinEngine,
  isEngineReady,
  isLocalEndpointUrl,
  isPluginCliEngine,
  PLUGIN_CLI_PRESETS,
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
  PluginCliOutputMode,
  PluginCliPreset,
  PluginCliPromptMode,
  PublicCustomEngineConfig,
  WsEnvelope,
} from '@/types/musedesk';

interface TestResultState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  latencyMs?: number;
  version?: string;
  resolvedPath?: string;
  error?: string;
}

interface EnvDraftRow {
  uid: string;
  key: string;
  value: string;
  showValue: boolean;
}

const ACCENT_SWATCHES = ['#7c3aed', '#0284c7', '#0d9488', '#334155', '#0f766e', '#ea580c'];
const PLACEHOLDER_TOKENS = ['prompt', 'prompt_file', 'workspace', 'session_id'] as const;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

function makeRowUid(): string {
  return `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function detectCommandWithFlags(rawCmd: string): { bin: string; extraArgs: string[] } | null {
  const trimmed = rawCmd.trim();
  if (!trimmed || !/\s/.test(trimmed)) return null;
  // Ignore Windows absolute path with spaces unless followed by a space + flag token like " --foo"
  const flagMatch = trimmed.match(/^(.*?)\s+(-[^\s].*)$/);
  if (!flagMatch) return null;
  const bin = flagMatch[1].trim();
  const rest = flagMatch[2].trim();
  if (!bin || !rest) return null;
  const extraArgs = rest.split(/\s+/).filter(Boolean);
  if (extraArgs.length === 0) return null;
  return { bin, extraArgs };
}

function formatArgsPreview(command?: string, args?: string[]): string {
  const parts = [command || '', ...(args ?? [])].filter(Boolean);
  const full = `$ ${parts.join(' ')}`;
  if (full.length <= 48) return full;
  return `${full.slice(0, 47)}…`;
}

interface ArgsArrayEditorProps {
  label: string;
  items: string[];
  onChange: (next: string[]) => void;
  maxItems: number;
  placeholder: string;
  listTestId: string;
  inputTestIdPrefix?: string;
  removeTestIdPrefix?: string;
  addTestId?: string;
  onFocusIndex?: (idx: number) => void;
  addLabel: string;
  limitLabel: string;
  removeAriaLabel: (idx: number) => string;
}

function ArgsArrayEditor({
  label,
  items,
  onChange,
  maxItems,
  placeholder,
  listTestId,
  inputTestIdPrefix,
  removeTestIdPrefix,
  addTestId,
  onFocusIndex,
  addLabel,
  limitLabel,
  removeAriaLabel,
}: ArgsArrayEditorProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const atLimit = items.length >= maxItems;

  const handleAdd = () => {
    if (atLimit) return;
    const nextIdx = items.length;
    onChange([...items, '']);
    requestAnimationFrame(() => {
      inputRefs.current[nextIdx]?.focus();
    });
  };

  return (
    <div data-testid={listTestId}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-[var(--ink-2)]">{label}</label>
        <button
          type="button"
          data-testid={addTestId}
          disabled={atLimit}
          onClick={handleAdd}
          title={atLimit ? limitLabel : addLabel}
          className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Plus size={12} />
          <span>{atLimit ? limitLabel : addLabel}</span>
        </button>
      </div>
      {items.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 p-2">
          {items.map((val, idx) => (
            <div key={idx} className="grid grid-cols-[20px_minmax(0,1fr)_32px] items-center gap-1.5">
              <span className="text-right font-mono text-[11px] text-[var(--ink-2)] tabular-nums">
                {idx + 1}
              </span>
              <input
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                data-testid={inputTestIdPrefix ? `${inputTestIdPrefix}-${idx}` : undefined}
                value={val}
                maxLength={1024}
                onFocus={() => onFocusIndex?.(idx)}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\u0000/g, '');
                  const next = [...items];
                  next[idx] = clean;
                  onChange(next);
                }}
                placeholder={placeholder}
                className="h-9 min-w-0 w-full rounded-xl bg-[var(--surface-solid)] px-2.5 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
              />
              <button
                type="button"
                data-testid={removeTestIdPrefix ? `${removeTestIdPrefix}-${idx}` : undefined}
                aria-label={removeAriaLabel(idx)}
                onClick={() => onChange(items.filter((_, i) => i !== idx))}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--ink-2)] transition hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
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

  // Shared form state
  const [editingEngine, setEditingEngine] = useState<PublicCustomEngineConfig | null>(null);
  const [category, setCategory] = useState<'api' | 'plugin_cli'>('api');
  const [provider, setProvider] = useState('deepseek');
  const [displayName, setDisplayName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [slug, setSlug] = useState('');
  const [contextWindow, setContextWindow] = useState('128000');
  const [accentColor, setAccentColor] = useState('#2563eb');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formTestState, setFormTestState] = useState<TestResultState>({ status: 'idle' });

  // API-specific form state
  const [apiKind, setApiKind] = useState<'api_openai' | 'api_anthropic'>('api_openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [enableTools, setEnableTools] = useState(true);

  // Plugin CLI-specific form state
  const [cliCommand, setCliCommand] = useState('');
  const [cliArgs, setCliArgs] = useState<string[]>([]);
  const [cliPromptMode, setCliPromptMode] = useState<PluginCliPromptMode>('stdin');
  const [cliOutputMode, setCliOutputMode] = useState<PluginCliOutputMode>('plain_stream');
  const [cliJsonlTextField, setCliJsonlTextField] = useState('');
  const [cliResumeArgs, setCliResumeArgs] = useState<string[]>([]);
  const [cliVersionArgs, setCliVersionArgs] = useState<string[]>(['--version']);
  const [cliTimeoutSec, setCliTimeoutSec] = useState('300');
  const [envRows, setEnvRows] = useState<EnvDraftRow[]>([]);
  const [removeEnvKeys, setRemoveEnvKeys] = useState<string[]>([]);
  const [clearEnv, setClearEnv] = useState(false);
  const focusedArgIdxRef = useRef<number | null>(null);
  const envValRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const advancedSectionRef = useRef<HTMLDivElement | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<PublicCustomEngineConfig | null>(null);
  const [deleting, setDeleting] = useState(false);

  const hostId = host?.id ?? null;
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const hostAgents = useMemo(
    () => (hostId ? agents.filter((a) => a.hostId === hostId) : []),
    [agents, hostId],
  );

  const apiEngineList = useMemo(
    () => customEngines.filter((e) => !isPluginCliEngine(e)),
    [customEngines],
  );
  const pluginCliList = useMemo(
    () => customEngines.filter((e) => isPluginCliEngine(e)),
    [customEngines],
  );

  const initSessionKeyRef = useRef<string | null>(null);
  const prevOnlineRef = useRef<boolean>(false);
  const lastSavedCategoryRef = useRef<'api' | 'plugin_cli'>('api');
  const lastDeletedCategoryRef = useRef<'api' | 'plugin_cli'>('api');

  const fetchList = useCallback(() => {
    if (!hostId || !hostOnline) return;
    setLoading(true);
    setListError(null);
    const ok = hostWS.send('engines.list', '', '', {});
    if (!ok) {
      setLoading(false);
    }
  }, [hostId, hostOnline]);

  // CR-0301-1 draft immunity: only initialize when opening modal or changing hostId.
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
          onFlash?.(
            lastSavedCategoryRef.current === 'plugin_cli'
              ? pick('本机插件 CLI 已保存并热生效', 'Plugin CLI saved and activated')
              : pick('API 引擎已保存并热生效', 'API engine saved and activated'),
          );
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
        onFlash?.(
          lastDeletedCategoryRef.current === 'plugin_cli'
            ? pick('已删除本机插件 CLI', 'Plugin CLI deleted')
            : pick('已删除自定义 API 引擎', 'Custom API engine deleted'),
        );
        return;
      }

      if (env.type === 'engines.test.result') {
        const resId = String(b.id || '');
        const ok = Boolean(b.ok);
        const nextState: TestResultState = ok
          ? {
              status: 'ok',
              latencyMs: Number(b.latencyMs ?? 0),
              version: typeof b.version === 'string' && b.version ? b.version : undefined,
              resolvedPath: typeof b.resolvedPath === 'string' && b.resolvedPath ? b.resolvedPath : undefined,
            }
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

  const applyApiPreset = (p: ApiEnginePreset, resetName = false) => {
    const existingIds = customEngines.map((e) => e.id);
    setProvider(p.provider);
    if (resetName || (!nameTouched && !editingEngine)) {
      setDisplayName(isEn ? p.labelEn : p.labelZh);
    }
    setApiKind(p.kind);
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

  const applyPluginCliPreset = (p: PluginCliPreset, resetName = false) => {
    const existingIds = customEngines.map((e) => e.id);
    setProvider(p.provider);
    if (resetName || (!nameTouched && !editingEngine)) {
      setDisplayName(isEn ? p.labelEn : p.labelZh);
    }
    setCliCommand(p.command);
    setCliArgs([...p.args]);
    setCliPromptMode(p.promptMode);
    setCliOutputMode(p.outputMode);
    setCliJsonlTextField(p.jsonlTextField || '');
    setCliResumeArgs(p.resumeArgs ? [...p.resumeArgs] : []);
    setCliVersionArgs([...p.versionArgs]);
    setCliTimeoutSec(String(p.timeoutSec));
    setContextWindow(String(p.defaultContextWindow));
    setAccentColor(p.accentColor);
    if (!editingEngine) {
      setSlug(generateUniqueEngineSlug(p.defaultSlug, existingIds));
    }
    focusedArgIdxRef.current = null;
    setFormTestState({ status: 'idle' });
    setFormError(null);
  };

  const openAddApiForm = (preset?: ApiEnginePreset) => {
    const p = preset || API_ENGINE_PRESETS[0];
    setEditingEngine(null);
    setCategory('api');
    setNameTouched(false);
    setApiKey('');
    setClearApiKey(false);
    setShowKey(false);
    setEnableTools(true);
    setAdvancedOpen(false);
    applyApiPreset(p, true);
    setView('form');
  };

  const openAddPluginCliForm = (preset?: PluginCliPreset) => {
    const p = preset || PLUGIN_CLI_PRESETS[0];
    setEditingEngine(null);
    setCategory('plugin_cli');
    setNameTouched(false);
    setEnvRows([]);
    setRemoveEnvKeys([]);
    setClearEnv(false);
    setAdvancedOpen(false);
    applyPluginCliPreset(p, true);
    setView('form');
  };

  const switchAddCategory = (nextCat: 'api' | 'plugin_cli') => {
    if (editingEngine || nextCat === category) return;
    setCategory(nextCat);
    setNameTouched(false);
    setAdvancedOpen(false);
    setFormError(null);
    setFormTestState({ status: 'idle' });
    if (nextCat === 'plugin_cli') {
      setEnvRows([]);
      setRemoveEnvKeys([]);
      setClearEnv(false);
      applyPluginCliPreset(PLUGIN_CLI_PRESETS[0], true);
    } else {
      setApiKey('');
      setClearApiKey(false);
      setShowKey(false);
      setEnableTools(true);
      applyApiPreset(API_ENGINE_PRESETS[0], true);
    }
  };

  const openEditForm = (eng: PublicCustomEngineConfig) => {
    setEditingEngine(eng);
    setDisplayName(eng.displayName);
    setNameTouched(true);
    setSlug(eng.id);
    setContextWindow(String(eng.contextWindow || 128000));
    setFormError(null);
    setFormTestState({ status: 'idle' });

    if (isPluginCliEngine(eng)) {
      setCategory('plugin_cli');
      setProvider(eng.provider || 'custom_cli');
      setCliCommand(eng.command || '');
      setCliArgs(eng.args ? [...eng.args] : []);
      setCliPromptMode(eng.promptMode || 'stdin');
      setCliOutputMode(eng.outputMode || 'plain_stream');
      setCliJsonlTextField(eng.jsonlTextField || '');
      setCliResumeArgs(eng.resumeArgs ? [...eng.resumeArgs] : []);
      setCliVersionArgs(eng.versionArgs ? [...eng.versionArgs] : ['--version']);
      setCliTimeoutSec(String(eng.timeoutSec || 300));
      setAccentColor(eng.accentColor || getPluginCliPreset(eng.provider)?.accentColor || '#0f766e');
      setEnvRows([]);
      setRemoveEnvKeys([]);
      setClearEnv(false);
      setAdvancedOpen(Boolean(eng.envVarMissing));
      focusedArgIdxRef.current = null;
    } else {
      setCategory('api');
      setProvider(eng.provider || 'custom');
      setApiKind(eng.kind === 'api_anthropic' ? 'api_anthropic' : 'api_openai');
      setBaseUrl(eng.baseUrl || '');
      setModel(eng.model || '');
      setApiKey('');
      setClearApiKey(false);
      setShowKey(false);
      setAccentColor(eng.accentColor || getApiEnginePreset(eng.provider)?.accentColor || '#0284c7');
      setEnableTools(eng.enableTools !== false);
      setAdvancedOpen(false);
    }
    setView('form');
  };

  const activeApiPreset = useMemo(() => getApiEnginePreset(provider), [provider]);
  const allowsEmptyKey = provider === 'ollama' || isLocalEndpointUrl(baseUrl);
  const slugTrimmed = slug.trim().toLowerCase();
  const slugValid = editingEngine ? true : validateEngineSlug(slugTrimmed);
  const slugConflict = !editingEngine && customEngines.some((e) => e.id.toLowerCase() === slugTrimmed);
  const commandSplitSuggestion = useMemo(
    () => (category === 'plugin_cli' ? detectCommandWithFlags(cliCommand) : null),
    [category, cliCommand],
  );

  const insertPlaceholderToken = (token: (typeof PLACEHOLDER_TOKENS)[number]) => {
    const snippet = `{{${token}}}`;
    const idx = focusedArgIdxRef.current;
    if (idx !== null && idx >= 0 && idx < cliArgs.length) {
      const next = [...cliArgs];
      next[idx] = next[idx] ? `${next[idx]}${snippet}` : snippet;
      setCliArgs(next);
      return;
    }
    if (cliArgs.length < 32) {
      setCliArgs([...cliArgs, snippet]);
    }
  };

  const buildPluginEnvPayload = (): { env: Record<string, string>; removeEnvKeys: string[]; clearEnv: boolean } => {
    const env: Record<string, string> = {};
    for (const row of envRows) {
      const k = row.key.trim();
      if (k && row.value !== '') {
        env[k] = row.value;
      }
    }
    return { env, removeEnvKeys, clearEnv };
  };

  const validateForm = (forTest = false): { message: string; inAdvanced?: boolean } | null => {
    if (!hostOnline) {
      return {
        message: pick('主机当前离线，请先在电脑端启动 musedesk-node', 'Host is offline. Start musedesk-node on your computer first.'),
      };
    }
    if (!forTest) {
      if (!displayName.trim()) {
        return { message: pick('请填写显示名称', 'Display name is required') };
      }
      if (!editingEngine && (!slugValid || slugConflict)) {
        return {
          message: slugConflict
            ? pick(`引擎标识「${slugTrimmed}」已存在，请换一个`, `Engine ID "${slugTrimmed}" already exists`)
            : pick(
                '仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名',
                'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs',
              ),
          inAdvanced: true,
        };
      }
    }

    if (category === 'plugin_cli') {
      if (/[\r\n\u0000]/.test(cliCommand)) {
        return {
          message: pick('可执行命令不能包含换行或非法控制字符', 'Command cannot contain line breaks or control characters'),
        };
      }
      if (!cliCommand.trim()) {
        return {
          message: pick('请填写可执行命令（程序名或绝对路径）', 'Executable command (binary name or path) is required'),
        };
      }
      const parsedTimeout = Number.parseInt(cliTimeoutSec, 10);
      if (!Number.isFinite(parsedTimeout) || parsedTimeout < 15 || parsedTimeout > 1800) {
        return {
          message: pick('单轮超时需在 15 到 1800 秒之间', 'Turn timeout must be between 15 and 1800 seconds'),
          inAdvanced: true,
        };
      }
      for (const row of envRows) {
        const k = row.key.trim();
        const hasVal = row.value.length > 0;
        if (!k && !hasVal) continue;
        if (!ENV_KEY_RE.test(k)) {
          return {
            message: pick(
              '环境变量名仅支持字母、数字和下划线，且不能以数字开头',
              'Env var names must use letters, digits, or underscores and cannot start with a digit',
            ),
            inAdvanced: true,
          };
        }
        const isExistingSaved = Boolean(editingEngine?.envKeys?.includes(k) && !clearEnv && !removeEnvKeys.includes(k));
        if (!hasVal && !isExistingSaved) {
          return {
            message: pick('请填写新增环境变量的值，或删除空行', 'Enter a value for each new env var or remove the empty row'),
            inAdvanced: true,
          };
        }
      }
      return null;
    }

    const trimmedUrl = baseUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      return { message: pick('接口地址须以 http:// 或 https:// 开头', 'Base URL must start with http:// or https://') };
    }
    if (!model.trim()) {
      return { message: pick('请填写模型名称', 'Model name is required') };
    }
    const hasExistingSavedKey = Boolean(editingEngine?.hasApiKey && !clearApiKey);
    if (!allowsEmptyKey && !apiKey.trim() && !hasExistingSavedKey) {
      return { message: pick('请填写 API Key（或 $ENV_VAR 环境变量名）', 'API Key (or $ENV_VAR) is required') };
    }
    return null;
  };

  const revealValidationError = (err: { message: string; inAdvanced?: boolean }) => {
    setFormError(err.message);
    if (err.inAdvanced) {
      setAdvancedOpen(true);
      requestAnimationFrame(() => {
        advancedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  };

  const handleTestForm = () => {
    const err = validateForm(true);
    if (err) {
      revealValidationError(err);
      return;
    }
    setFormError(null);
    setFormTestState({ status: 'testing' });

    if (category === 'plugin_cli') {
      const { env, removeEnvKeys: remKeys, clearEnv: clrEnv } = buildPluginEnvPayload();
      const parsedTimeout = Number.parseInt(cliTimeoutSec, 10);
      const ok = hostWS.send('engines.test', '', '', {
        id: editingEngine ? editingEngine.id : '',
        displayName: displayName.trim(),
        kind: 'plugin_cli',
        provider,
        command: cliCommand.trim(),
        args: cliArgs.filter((a) => a.length > 0),
        promptMode: cliPromptMode,
        outputMode: cliOutputMode,
        jsonlTextField: cliOutputMode === 'jsonl' ? cliJsonlTextField.trim() : '',
        resumeArgs: cliResumeArgs.filter((a) => a.length > 0),
        versionArgs: cliVersionArgs.filter((a) => a.length > 0),
        timeoutSec: Number.isFinite(parsedTimeout) ? parsedTimeout : 300,
        env,
        removeEnvKeys: remKeys,
        clearEnv: clrEnv,
      });
      if (!ok) {
        setFormTestState({ status: 'error', error: pick('主机未在线', 'Host offline') });
      }
      return;
    }

    const ok = hostWS.send('engines.test', '', '', {
      id: editingEngine ? editingEngine.id : '',
      displayName: displayName.trim(),
      kind: apiKind,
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
      revealValidationError(err);
      return;
    }
    setFormError(null);
    setSaving(true);
    lastSavedCategoryRef.current = category;
    const parsedCtx = Number.parseInt(contextWindow, 10);

    if (category === 'plugin_cli') {
      const { env, removeEnvKeys: remKeys, clearEnv: clrEnv } = buildPluginEnvPayload();
      const parsedTimeout = Number.parseInt(cliTimeoutSec, 10);
      const ok = hostWS.send('engines.upsert', '', '', {
        id: editingEngine ? editingEngine.id : slugTrimmed,
        displayName: displayName.trim(),
        kind: 'plugin_cli',
        provider,
        command: cliCommand.trim(),
        args: cliArgs.filter((a) => a.length > 0),
        promptMode: cliPromptMode,
        outputMode: cliOutputMode,
        jsonlTextField: cliOutputMode === 'jsonl' ? cliJsonlTextField.trim() : '',
        resumeArgs: cliResumeArgs.filter((a) => a.length > 0),
        versionArgs: cliVersionArgs.filter((a) => a.length > 0),
        timeoutSec: Number.isFinite(parsedTimeout) ? parsedTimeout : 300,
        env,
        removeEnvKeys: remKeys,
        clearEnv: clrEnv,
        contextWindow: Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : 128000,
        accentColor,
        enabled: editingEngine ? editingEngine.enabled : true,
      });
      if (!ok) {
        setSaving(false);
        setFormError(pick('主机未在线，无法保存', 'Host offline'));
      }
      return;
    }

    const ok = hostWS.send('engines.upsert', '', '', {
      id: editingEngine ? editingEngine.id : slugTrimmed,
      displayName: displayName.trim(),
      kind: apiKind,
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
    if (isPluginCliEngine(eng)) {
      const ok = hostWS.send('engines.upsert', '', '', {
        id: eng.id,
        displayName: eng.displayName,
        kind: 'plugin_cli',
        provider: eng.provider,
        command: eng.command || '',
        args: eng.args || [],
        promptMode: eng.promptMode || 'stdin',
        outputMode: eng.outputMode || 'plain_stream',
        jsonlTextField: eng.jsonlTextField || '',
        resumeArgs: eng.resumeArgs || [],
        versionArgs: eng.versionArgs || ['--version'],
        timeoutSec: eng.timeoutSec || 300,
        contextWindow: eng.contextWindow,
        accentColor: eng.accentColor,
        enabled: !eng.enabled,
      });
      if (!ok) setTogglingId(null);
      return;
    }
    const ok = hostWS.send('engines.upsert', '', '', {
      id: eng.id,
      displayName: eng.displayName,
      kind: eng.kind,
      provider: eng.provider,
      baseUrl: eng.baseUrl || '',
      model: eng.model || '',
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
    const payload = isPluginCliEngine(eng)
      ? {
          id: eng.id,
          displayName: eng.displayName,
          kind: 'plugin_cli',
          provider: eng.provider,
          command: eng.command || '',
          args: eng.args || [],
          promptMode: eng.promptMode || 'stdin',
          outputMode: eng.outputMode || 'plain_stream',
          versionArgs: eng.versionArgs || ['--version'],
          timeoutSec: eng.timeoutSec || 300,
        }
      : {
          id: eng.id,
          displayName: eng.displayName,
          kind: eng.kind,
          provider: eng.provider,
          baseUrl: eng.baseUrl || '',
          model: eng.model || '',
          apiKey: '',
        };
    const ok = hostWS.send('engines.test', '', '', payload);
    if (!ok) {
      setItemTestState((prev) => ({
        ...prev,
        [eng.id]: { status: 'error', error: pick('主机未在线', 'Host offline') },
      }));
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget || !hostOnline) return;
    lastDeletedCategoryRef.current = isPluginCliEngine(deleteTarget) ? 'plugin_cli' : 'api';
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

  const savedEnvKeys = editingEngine && isPluginCliEngine(editingEngine) ? editingEngine.envKeys ?? [] : [];
  const activeEnvCount =
    (clearEnv ? 0 : savedEnvKeys.filter((k) => !removeEnvKeys.includes(k)).length) +
    envRows.filter((r) => r.key.trim() && !savedEnvKeys.includes(r.key.trim())).length;

  const missingPromptPlaceholder =
    category === 'plugin_cli' && cliPromptMode === 'arg' && !cliArgs.some((a) => a.includes('{{prompt}}'));
  const missingPromptFilePlaceholder =
    category === 'plugin_cli' && cliPromptMode === 'temp_file' && !cliArgs.some((a) => a.includes('{{prompt_file}}'));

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
              className="flex max-h-[84dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/8 dark:ring-white/10"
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
                        data-testid="engines-add-btn"
                        disabled={!hostOnline}
                        onClick={() => openAddApiForm()}
                        className="inline-flex h-8.5 items-center gap-1 rounded-full bg-[#0071e3] px-3 text-xs font-semibold whitespace-nowrap text-white shadow-[0_6px_14px_-6px_rgba(0,113,227,0.55)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0066cc] sm:px-3.5"
                      >
                        <Plus size={14} strokeWidth={2.6} />
                        <span className="sm:hidden">{pick('添加', 'Add')}</span>
                        <span className="hidden sm:inline">{pick('添加引擎', 'Add Engine')}</span>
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
                          : pick('添加引擎', 'Add Engine')}
                      </h2>
                      {editingEngine && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                            category === 'plugin_cli'
                              ? 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]'
                              : 'bg-[var(--fill)] text-[var(--ink-2)]'
                          }`}
                        >
                          {category === 'plugin_cli' && <Terminal size={10} />}
                          <span>
                            {category === 'plugin_cli'
                              ? pick('本机 CLI', 'Plugin CLI')
                              : apiKind === 'api_anthropic'
                                ? 'Anthropic API'
                                : 'OpenAI API'}
                          </span>
                        </span>
                      )}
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
                  <div className="space-y-5">
                    {/* Zero-cloud 0600 privacy banner */}
                    <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#065f46] dark:bg-emerald-500/15 dark:text-[#a7f3d0]">
                      <ShieldCheck size={16} className="mt-0.5 shrink-0" />
                      <span>
                        {pick(
                          'API Key 与插件 CLI 环境变量仅以 0600 权限保存在你的电脑（~/.musedesk/engines.json），云端与中继不存储、不记录密钥。',
                          'API keys and plugin CLI environment variables stay on your computer with 0600 permissions (~/.musedesk/engines.json) and are never stored or logged on cloud servers.',
                        )}
                      </span>
                    </div>

                    {!hostOnline && (
                      <div className="flex items-start gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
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
                      <div
                        role="alert"
                        aria-live="polite"
                        className="flex items-start gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
                      >
                        <AlertCircle size={15} className="mt-0.5 shrink-0" />
                        <span className="break-words">{listError}</span>
                      </div>
                    )}

                    {/* Section 1: Compatible API Engines */}
                    <div data-testid="engines-api-section">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[var(--ink-2)]">
                            {pick('兼容 API 引擎', 'Compatible API Engines')} ({apiEngineList.length})
                          </span>
                          {loading && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                              <Loader2 size={11} className="animate-spin" />
                              {pick('读取中…', 'Loading…')}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          data-testid="engines-add-api-btn"
                          disabled={!hostOnline}
                          onClick={() => openAddApiForm()}
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Plus size={11} />
                          <span>{pick('添加 API', 'Add API')}</span>
                        </button>
                      </div>

                      {apiEngineList.length === 0 ? (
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
                                onClick={() => openAddApiForm(p)}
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
                          {apiEngineList.map((eng) => {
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
                              <div key={eng.id} data-testid={`engine-card-${eng.id}`} className="space-y-2.5 p-3.5 sm:p-4">
                                <div className="flex items-start justify-between gap-2.5">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <EngineLogo engine={toUIEngineKey(eng.id)} provider={eng.provider} kind={eng.kind} size="md" />
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="truncate text-sm font-bold text-[var(--ink)]">
                                          {eng.displayName}
                                        </span>
                                        <span
                                          data-testid={`engine-kind-badge-${eng.id}`}
                                          className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10"
                                        >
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
                                          <span className="rounded-full bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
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
                                        : 'bg-[var(--fill)] text-[var(--ink-2)]'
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
                                    data-testid={`engine-item-test-btn-${eng.id}`}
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
                                    data-testid={`engine-item-edit-btn-${eng.id}`}
                                    disabled={!hostOnline}
                                    onClick={() => openEditForm(eng)}
                                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink-2)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] hover:text-[var(--ink)] disabled:opacity-45 dark:ring-white/10"
                                  >
                                    <Pencil size={12} />
                                    <span>{pick('编辑', 'Edit')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`engine-item-delete-btn-${eng.id}`}
                                    disabled={!hostOnline}
                                    onClick={() => setDeleteTarget(eng)}
                                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-red-600 ring-1 ring-black/6 transition hover:bg-red-500/10 disabled:opacity-45 dark:text-red-400 dark:ring-white/10"
                                  >
                                    <Trash2 size={12} />
                                    <span>{pick('删除', 'Delete')}</span>
                                  </button>
                                </div>

                                {testSt && testSt.status === 'ok' && (
                                  <div
                                    role="status"
                                    aria-live="polite"
                                    data-testid={`engine-item-test-result-${eng.id}`}
                                    className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]"
                                  >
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
                                  <div
                                    role="alert"
                                    aria-live="polite"
                                    data-testid={`engine-item-test-result-${eng.id}`}
                                    className="flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
                                  >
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

                      <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                        <Info size={13.5} className="mt-0.5 shrink-0 text-[var(--ink-2)]" />
                        <span>
                          {pick(
                            '已开启「工作区工具」的 API 引擎可按 Agent 权限读取/编辑工作区文件、按需加载 Skill、检索记忆与运行命令；不支持工具的模型会自动回退纯对话。',
                            'API engines with Workspace Tools enabled can read/edit workspace files, load skills on demand, search memory, and run commands under your Agent’s permission mode. Models without tool support automatically fall back to plain chat.',
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Section 2: Local Plugin CLIs */}
                    <div data-testid="engines-plugin-cli-section">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--ink-2)]">
                          {pick('本机插件 CLI', 'Local Plugin CLIs')} ({pluginCliList.length})
                        </span>
                        <button
                          type="button"
                          data-testid="engines-add-cli-btn"
                          disabled={!hostOnline}
                          onClick={() => openAddPluginCliForm()}
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Plus size={11} />
                          <span>{pick('添加插件 CLI', 'Add Plugin CLI')}</span>
                        </button>
                      </div>

                      {pluginCliList.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4">
                          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                            {pick(
                              '还没有接入本机插件 CLI，选一个预设即可快速配置：',
                              'No local plugin CLIs yet. Pick a preset to configure one:',
                            )}
                          </p>
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {PLUGIN_CLI_PRESETS.map((p) => (
                              <button
                                key={p.provider}
                                type="button"
                                data-testid={`plugin-cli-preset-${p.provider}`}
                                disabled={!hostOnline}
                                onClick={() => openAddPluginCliForm(p)}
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
                          {pluginCliList.map((eng) => {
                            const boundCount = hostAgents.filter(
                              (a) => toBackendEngineId(a.engine) === eng.id,
                            ).length;
                            const testSt = itemTestState[eng.id];
                            const isToggling = togglingId === eng.id;
                            const notFound = eng.enabled && eng.installed === false;
                            const envMissing = eng.enabled && !notFound && Boolean(eng.envVarMissing);
                            const isReadyState = eng.enabled && !notFound && !envMissing;

                            const statusBadgeCls = !eng.enabled
                              ? 'bg-[var(--fill)] text-[var(--ink-2)]'
                              : isReadyState
                                ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]'
                                : 'bg-amber-500/14 text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]';
                            const statusDotCls = !eng.enabled
                              ? 'bg-[var(--ink-3)]'
                              : isReadyState
                                ? 'bg-[#34c759]'
                                : 'bg-[#f59e0b]';
                            const statusText = !eng.enabled
                              ? pick('已停用', 'Disabled')
                              : notFound
                                ? pick('未找到', 'Not found')
                                : envMissing
                                  ? pick('缺少变量', 'Missing env')
                                  : pick('就绪', 'Ready');

                            const envKeys = eng.envKeys ?? [];
                            const envSummary =
                              envKeys.length === 0
                                ? ''
                                : envKeys.length <= 2
                                  ? pick(`环境变量：${envKeys.join(', ')}`, `Env: ${envKeys.join(', ')}`)
                                  : pick(`${envKeys.length} 个环境变量`, `${envKeys.length} env var(s)`);

                            return (
                              <div key={eng.id} data-testid={`engine-card-${eng.id}`} className="space-y-2.5 p-3.5 sm:p-4">
                                <div className="flex items-start justify-between gap-2.5">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <EngineLogo engine={toUIEngineKey(eng.id)} provider={eng.provider} kind="plugin_cli" size="md" />
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="truncate text-sm font-bold text-[var(--ink)]">
                                          {eng.displayName}
                                        </span>
                                        <span
                                          data-testid={`engine-kind-badge-${eng.id}`}
                                          className="inline-flex items-center gap-1 rounded-full bg-teal-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]"
                                        >
                                          <Terminal size={10} className="shrink-0" />
                                          <span>{pick('本机 CLI', 'Plugin CLI')}</span>
                                        </span>
                                        <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">
                                          {eng.promptMode || 'stdin'}
                                        </span>
                                        {notFound && (
                                          <span className="rounded-full bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                                            {pick('未找到命令', 'Command not found')}
                                          </span>
                                        )}
                                        {envMissing && (
                                          <span className="rounded-full bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                                            {pick('环境变量未设置', 'Env var missing')}
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-2)]">
                                        <span className="break-all font-mono">
                                          {formatArgsPreview(eng.command, eng.args)}
                                        </span>
                                        {eng.version && (
                                          <>
                                            <span>·</span>
                                            <span className="font-mono text-[11px]">{eng.version}</span>
                                          </>
                                        )}
                                        {envSummary && (
                                          <>
                                            <span>·</span>
                                            <span className="font-mono text-[11px]">{envSummary}</span>
                                          </>
                                        )}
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
                                    className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition disabled:opacity-45 ${statusBadgeCls}`}
                                  >
                                    <span className={`h-1.5 w-1.5 rounded-full ${statusDotCls}`} />
                                    <span>{statusText}</span>
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    data-testid={`engine-item-test-btn-${eng.id}`}
                                    disabled={!hostOnline || testSt?.status === 'testing'}
                                    onClick={() => handleTestItem(eng)}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:opacity-45 dark:ring-white/10"
                                  >
                                    {testSt?.status === 'testing' ? (
                                      <Loader2 size={12} className="animate-spin text-[#0f766e] dark:text-[#5eead4]" />
                                    ) : (
                                      <Terminal size={12} className="text-[#0f766e] dark:text-[#5eead4]" />
                                    )}
                                    <span>
                                      {testSt?.status === 'testing'
                                        ? pick('探活中…', 'Probing…')
                                        : pick('测试探活', 'Test Probe')}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`engine-item-edit-btn-${eng.id}`}
                                    disabled={!hostOnline}
                                    onClick={() => openEditForm(eng)}
                                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink-2)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] hover:text-[var(--ink)] disabled:opacity-45 dark:ring-white/10"
                                  >
                                    <Pencil size={12} />
                                    <span>{pick('编辑', 'Edit')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`engine-item-delete-btn-${eng.id}`}
                                    disabled={!hostOnline}
                                    onClick={() => setDeleteTarget(eng)}
                                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-red-600 ring-1 ring-black/6 transition hover:bg-red-500/10 disabled:opacity-45 dark:text-red-400 dark:ring-white/10"
                                  >
                                    <Trash2 size={12} />
                                    <span>{pick('删除', 'Delete')}</span>
                                  </button>
                                </div>

                                {testSt && testSt.status === 'ok' && (
                                  <div
                                    role="status"
                                    aria-live="polite"
                                    data-testid={`engine-item-test-result-${eng.id}`}
                                    className="space-y-0.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <Check size={13} strokeWidth={2.8} className="shrink-0" />
                                      <span>
                                        {testSt.version
                                          ? pick(
                                              `探活成功 · ${testSt.version} · 耗时 ${testSt.latencyMs ?? 0} ms`,
                                              `Probe succeeded · ${testSt.version} · ${testSt.latencyMs ?? 0} ms`,
                                            )
                                          : pick(
                                              `探活成功 · 已找到可执行命令 · 耗时 ${testSt.latencyMs ?? 0} ms`,
                                              `Probe succeeded · Binary found · ${testSt.latencyMs ?? 0} ms`,
                                            )}
                                      </span>
                                    </div>
                                    {testSt.resolvedPath && (
                                      <div className="break-all pl-5 font-mono text-[11px] opacity-90">
                                        {pick(`路径：${testSt.resolvedPath}`, `Path: ${testSt.resolvedPath}`)}
                                      </div>
                                    )}
                                  </div>
                                )}
                                {testSt && testSt.status === 'error' && (
                                  <div
                                    role="alert"
                                    aria-live="polite"
                                    data-testid={`engine-item-test-result-${eng.id}`}
                                    className="flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
                                  >
                                    <AlertCircle size={13} className="mt-0.5 shrink-0" />
                                    <span className="break-words">
                                      {pick(`探活失败：${testSt.error}`, `Probe failed: ${testSt.error}`)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                        <Info size={13.5} className="mt-0.5 shrink-0 text-[var(--ink-2)]" />
                        <span>
                          {pick(
                            '插件 CLI 在工作区目录以独立参数数组运行本机命令（不经过 Shell 拼接），自动共享三层记忆、能力名片与群聊接力；运行中支持随时中断并回收进程树。',
                            'Plugin CLIs run locally in the workspace with an explicit argument array (no shell interpolation), sharing 3-layer memory, ability profiles, and group handoff, with instant process-tree cancellation.',
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Section 3: Built-in local CLIs (Read-only) */}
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
                    {/* Add-mode Category Switcher */}
                    {!editingEngine && (
                      <div
                        role="tablist"
                        data-testid="engine-category-switch"
                        className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1"
                      >
                        <button
                          type="button"
                          role="tab"
                          data-testid="engine-category-api"
                          aria-selected={category === 'api'}
                          onClick={() => switchAddCategory('api')}
                          className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                            category === 'api'
                              ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                              : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          <Plug size={13} />
                          <span>{pick('兼容 API', 'Compatible API')}</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          data-testid="engine-category-plugin-cli"
                          aria-selected={category === 'plugin_cli'}
                          onClick={() => switchAddCategory('plugin_cli')}
                          className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                            category === 'plugin_cli'
                              ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                              : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          <Terminal size={13} />
                          <span>{pick('本机插件 CLI', 'Local Plugin CLI')}</span>
                        </button>
                      </div>
                    )}

                    {category === 'api' ? (
                      <>
                        {/* API Preset Selector */}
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
                                    onClick={() => applyApiPreset(p)}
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
                            data-testid="engine-display-name-input"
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
                                aria-checked={apiKind === k}
                                onClick={() => setApiKind(k)}
                                className={`h-8.5 rounded-lg text-xs font-semibold transition ${
                                  apiKind === k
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
                              apiKind === 'api_anthropic'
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
                          {activeApiPreset && activeApiPreset.suggestedModels.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-[var(--ink-2)]">{pick('常用模型：', 'Suggested:')}</span>
                              {activeApiPreset.suggestedModels.map((m) => (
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
                              className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]"
                            >
                              {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          </div>
                          <p className="mt-1 text-[11px] text-[var(--ink-2)]">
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

                        {/* API Advanced Collapsible */}
                        <div ref={advancedSectionRef} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3.5 py-2.5">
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
                                      ? 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)]'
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
                                <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                                  {pick('用于计算上下文容量条，不了解可保持默认。', 'Used for the context usage bar. Keep default if unsure.')}
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        {/* Plugin CLI Preset Selector */}
                        {!editingEngine && (
                          <div>
                            <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">
                              {pick(
                                '选择 CLI 预设（一键填入推荐命令与参数，保存前可自由调整）',
                                'Choose a CLI preset (auto-fills command & args; editable before saving)',
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {PLUGIN_CLI_PRESETS.map((p) => {
                                const selected = provider === p.provider;
                                return (
                                  <button
                                    key={p.provider}
                                    type="button"
                                    data-testid={`plugin-cli-preset-${p.provider}`}
                                    aria-pressed={selected}
                                    onClick={() => applyPluginCliPreset(p)}
                                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                                      selected
                                        ? 'bg-teal-500/14 text-[#0f766e] ring-1 ring-[#0f766e]/40 dark:bg-teal-500/20 dark:text-[#5eead4]'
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
                            data-testid="engine-display-name-input"
                            value={displayName}
                            onChange={(e) => {
                              setDisplayName(e.target.value);
                              setNameTouched(e.target.value.trim().length > 0);
                            }}
                            maxLength={32}
                            placeholder={pick('例如：Kimi CLI', 'e.g. Kimi CLI')}
                            className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                          />
                        </div>

                        {/* Executable Command */}
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">
                            {pick('可执行命令', 'Executable Command')} *
                          </label>
                          <input
                            data-testid="plugin-cli-command-input"
                            value={cliCommand}
                            onChange={(e) => setCliCommand(e.target.value)}
                            maxLength={260}
                            spellCheck={false}
                            placeholder={pick(
                              '命令名或绝对路径，如 kimi、gemini、/usr/local/bin/my-cli',
                              'Binary name or full path, e.g. kimi, gemini, /usr/local/bin/my-cli',
                            )}
                            className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                          />
                          <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                            {pick(
                              '仅填程序名或绝对路径，不要在框里拼参数；参数请在下方逐项填写。',
                              'Enter only the binary name or absolute path; add flags in the argument list below.',
                            )}
                          </p>
                          {commandSplitSuggestion && (
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                              <span>
                                {pick(
                                  '检测到命令中包含参数，建议将参数移入下方参数数组',
                                  'Arguments detected in command. Move them to the arguments list below.',
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setCliCommand(commandSplitSuggestion.bin);
                                  setCliArgs([...commandSplitSuggestion.extraArgs, ...cliArgs].slice(0, 32));
                                }}
                                className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)] ring-1 ring-black/8 dark:ring-white/12"
                              >
                                {pick('拆分为命令与参数', 'Split command & args')}
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Discrete Arguments Array Editor */}
                        <div>
                          <ArgsArrayEditor
                            label={pick('固定参数数组（每行 1 个独立参数）', 'Arguments Array (one argument per row)')}
                            items={cliArgs}
                            onChange={setCliArgs}
                            maxItems={32}
                            placeholder={pick('例如：--print 或 {{prompt}}', 'e.g. --print or {{prompt}}')}
                            listTestId="plugin-cli-args-list"
                            inputTestIdPrefix="plugin-cli-arg-input"
                            removeTestIdPrefix="plugin-cli-arg-remove"
                            addTestId="plugin-cli-arg-add"
                            onFocusIndex={(idx) => {
                              focusedArgIdxRef.current = idx;
                            }}
                            addLabel={pick('添加参数', 'Add Arg')}
                            limitLabel={pick('最多 32 项参数', 'Up to 32 arguments')}
                            removeAriaLabel={(idx) => pick(`删除第 ${idx + 1} 项参数`, `Remove argument ${idx + 1}`)}
                          />
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-[var(--ink-2)]">
                              {pick('插入占位符：', 'Insert placeholder:')}
                            </span>
                            {PLACEHOLDER_TOKENS.map((token) => (
                              <button
                                key={token}
                                type="button"
                                data-testid={`plugin-cli-placeholder-${token}`}
                                onClick={() => insertPlaceholderToken(token)}
                                className="rounded-full bg-[var(--fill-2)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] dark:ring-white/10"
                              >
                                {`{{${token}}}`}
                              </button>
                            ))}
                          </div>
                          <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                            {pick(
                              '每个输入框对应 1 个独立进程参数，直接传给系统执行，不经过 Shell 解释。',
                              'Each row is passed directly as an OS argument without shell interpolation.',
                            )}
                          </p>
                        </div>

                        {/* Prompt Delivery Mode */}
                        <div>
                          <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">
                            {pick('Prompt 传递方式', 'Prompt Delivery')} *
                          </div>
                          <div
                            role="radiogroup"
                            data-testid="plugin-cli-prompt-mode"
                            className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--fill)] p-1"
                          >
                            {(
                              [
                                ['stdin', pick('标准输入 (stdin)', 'Standard Input (stdin)'), pick('stdin', 'stdin')],
                                ['arg', pick('命令行参数', 'CLI Arg'), pick('参数', 'Arg')],
                                ['temp_file', pick('临时文件', 'Temp File'), pick('临时文件', 'Temp File')],
                              ] as const
                            ).map(([mode, desktopLbl, mobileLbl]) => (
                              <button
                                key={mode}
                                type="button"
                                role="radio"
                                data-testid={`plugin-cli-prompt-mode-${mode}`}
                                aria-checked={cliPromptMode === mode}
                                onClick={() => setCliPromptMode(mode)}
                                className={`h-8.5 rounded-lg px-1.5 text-xs font-semibold transition ${
                                  cliPromptMode === mode
                                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                                }`}
                              >
                                <span className="sm:hidden">{mobileLbl}</span>
                                <span className="hidden sm:inline">{desktopLbl}</span>
                              </button>
                            ))}
                          </div>
                          <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                            {cliPromptMode === 'stdin'
                              ? pick(
                                  '通过管道写入标准输入，适合长文本，不受系统命令行长度限制。',
                                  'Pipes the prompt to stdin. Safe for long text without OS argument length limits.',
                                )
                              : cliPromptMode === 'arg'
                                ? pick(
                                    '将对话内容替换到参数中的 {{prompt}} 位置，作为独立参数传入。',
                                    'Substitutes the prompt into the {{prompt}} argument entry directly.',
                                  )
                                : pick(
                                    '将对话内容写入本机 0600 临时文件并替换 {{prompt_file}}，本轮结束后自动删除。',
                                    'Writes the prompt to a local 0600 temp file for {{prompt_file}} and deletes it after the turn.',
                                  )}
                          </p>
                          {missingPromptPlaceholder && (
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                              <span>
                                {pick(
                                  '参数数组中尚未包含 {{prompt}} 占位符',
                                  'Arguments do not include {{prompt}} yet',
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => cliArgs.length < 32 && setCliArgs([...cliArgs, '{{prompt}}'])}
                                className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink)] ring-1 ring-black/8 dark:ring-white/12"
                              >
                                + {pick('插入 {{prompt}}', 'Insert {{prompt}}')}
                              </button>
                            </div>
                          )}
                          {missingPromptFilePlaceholder && (
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                              <span>
                                {pick(
                                  '参数数组中尚未包含 {{prompt_file}} 占位符',
                                  'Arguments do not include {{prompt_file}} yet',
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => cliArgs.length < 32 && setCliArgs([...cliArgs, '{{prompt_file}}'])}
                                className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink)] ring-1 ring-black/8 dark:ring-white/12"
                              >
                                + {pick('插入 {{prompt_file}}', 'Insert {{prompt_file}}')}
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Output Mode */}
                        <div>
                          <div className="mb-1 text-xs font-semibold text-[var(--ink-2)]">
                            {pick('输出解析模式', 'Output Mode')} *
                          </div>
                          <div
                            role="radiogroup"
                            data-testid="plugin-cli-output-mode"
                            className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1"
                          >
                            {(
                              [
                                ['plain_stream', pick('纯文本流', 'Plain Stream')],
                                ['jsonl', pick('JSONL 事件流', 'JSONL Stream')],
                              ] as const
                            ).map(([mode, label]) => (
                              <button
                                key={mode}
                                type="button"
                                role="radio"
                                data-testid={`plugin-cli-output-mode-${mode}`}
                                aria-checked={cliOutputMode === mode}
                                onClick={() => setCliOutputMode(mode)}
                                className={`h-8.5 rounded-lg text-xs font-semibold transition ${
                                  cliOutputMode === mode
                                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          {cliOutputMode === 'jsonl' && (
                            <div className="mt-2">
                              <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
                                {pick('文本字段路径（可选）', 'Text Field Path (Optional)')}
                              </label>
                              <input
                                data-testid="plugin-cli-jsonl-field-input"
                                value={cliJsonlTextField}
                                onChange={(e) => setCliJsonlTextField(e.target.value)}
                                maxLength={128}
                                spellCheck={false}
                                placeholder={pick(
                                  '留空自动识别 delta / text / content / result，或填如 message.content',
                                  'Auto-detects delta / text / content / result, or e.g. message.content',
                                )}
                                className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                              />
                            </div>
                          )}
                        </div>

                        {/* Plugin CLI Advanced Collapsible */}
                        <div ref={advancedSectionRef} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3.5 py-2.5">
                          <button
                            type="button"
                            data-testid="plugin-cli-advanced-toggle"
                            onClick={() => setAdvancedOpen((v) => !v)}
                            className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-2)]"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              {editingEngine?.envVarMissing && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                              )}
                              <span className="truncate">
                                {pick(
                                  `高级设置（超时 ${cliTimeoutSec || '300'}s · ${activeEnvCount} 个环境变量 · 续聊与版本参数）`,
                                  `Advanced (Timeout ${cliTimeoutSec || '300'}s · ${activeEnvCount} env vars · Resume & Version)`,
                                )}
                              </span>
                            </span>
                            <ChevronDown
                              size={14}
                              className={`shrink-0 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
                            />
                          </button>

                          {advancedOpen && (
                            <div className="mt-3 space-y-4 border-t border-[var(--sep)] pt-3">
                              {/* Private Env Vars (0600 local only; never returned in plaintext) */}
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-[var(--ink-2)]">
                                    {pick(
                                      '私有环境变量（仅存本机 0600，不回传明文值）',
                                      'Local Environment Variables (0600 local only; values never returned)',
                                    )}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    {savedEnvKeys.length >= 2 && (
                                      <button
                                        type="button"
                                        data-testid="plugin-cli-env-clear-all"
                                        onClick={() => {
                                          setClearEnv((v) => !v);
                                          setRemoveEnvKeys([]);
                                        }}
                                        className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
                                      >
                                        {clearEnv ? pick('撤销清空', 'Undo clear') : pick('清空全部', 'Clear all')}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      data-testid="plugin-cli-env-add-btn"
                                      onClick={() =>
                                        setEnvRows((prev) => [
                                          ...prev,
                                          { uid: makeRowUid(), key: '', value: '', showValue: false },
                                        ])
                                      }
                                      className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                                    >
                                      <Plus size={11} />
                                      <span>{pick('添加变量', 'Add Variable')}</span>
                                    </button>
                                  </div>
                                </div>

                                {editingEngine?.envVarMissing && (
                                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                                    {pick(
                                      '当前有引用的本机 $ENV_VAR 未在宿主环境中设置，请确认环境变量或在上方更新值。',
                                      'A referenced $ENV_VAR is not set in the host environment. Set it on the host or update the value below.',
                                    )}
                                  </div>
                                )}

                                {savedEnvKeys.length > 0 && (
                                  <div
                                    data-testid="plugin-cli-saved-env-list"
                                    className="space-y-1.5 rounded-xl bg-[var(--surface-solid)] p-2.5 ring-1 ring-black/6 dark:ring-white/10"
                                  >
                                    {savedEnvKeys.map((k) => {
                                      const markedRemoved = clearEnv || removeEnvKeys.includes(k);
                                      return (
                                        <div
                                          key={k}
                                          data-testid={`plugin-cli-saved-env-${k}`}
                                          className={`flex flex-wrap items-center justify-between gap-2 text-xs ${
                                            markedRemoved ? 'opacity-55' : ''
                                          }`}
                                        >
                                          <div className="flex min-w-0 items-center gap-2">
                                            <span className={`truncate font-mono font-semibold text-[var(--ink)] ${markedRemoved ? 'line-through' : ''}`}>
                                              {k}
                                            </span>
                                            <span className="text-[11px] text-[var(--ink-2)]">
                                              {markedRemoved
                                                ? pick('保存时移除', 'Will remove')
                                                : pick('已保存（留空不变）', 'Saved (kept)')}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-2">
                                            {!markedRemoved && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  const existingRow = envRows.find((r) => r.key.trim() === k);
                                                  if (existingRow) {
                                                    envValRefs.current[existingRow.uid]?.focus();
                                                    return;
                                                  }
                                                  const uid = makeRowUid();
                                                  setEnvRows((prev) => [
                                                    ...prev,
                                                    { uid, key: k, value: '', showValue: false },
                                                  ]);
                                                  requestAnimationFrame(() => {
                                                    envValRefs.current[uid]?.focus();
                                                  });
                                                }}
                                                className="text-[11px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                                              >
                                                {pick('更新值', 'Update')}
                                              </button>
                                            )}
                                            {!clearEnv && (
                                              <button
                                                type="button"
                                                data-testid={`plugin-cli-saved-env-remove-${k}`}
                                                onClick={() => {
                                                  setRemoveEnvKeys((prev) =>
                                                    prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k],
                                                  );
                                                }}
                                                className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
                                              >
                                                {markedRemoved ? pick('撤销', 'Undo') : pick('移除', 'Remove')}
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {envRows.length > 0 && (
                                  <div className="space-y-2">
                                    {envRows.map((row, idx) => (
                                      <div
                                        key={row.uid}
                                        className="flex flex-col gap-1.5 rounded-xl bg-[var(--surface-solid)] p-2 ring-1 ring-black/6 dark:ring-white/10 sm:flex-row sm:items-center"
                                      >
                                        <input
                                          data-testid={`plugin-cli-env-key-${idx}`}
                                          value={row.key}
                                          onChange={(e) => {
                                            const v = e.target.value;
                                            setEnvRows((prev) =>
                                              prev.map((r) => (r.uid === row.uid ? { ...r, key: v } : r)),
                                            );
                                          }}
                                          spellCheck={false}
                                          placeholder={pick('如 GEMINI_API_KEY', 'e.g. GEMINI_API_KEY')}
                                          className="h-9 min-w-0 w-full rounded-lg bg-[var(--fill-2)] px-2.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)] sm:w-[42%]"
                                        />
                                        <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
                                          <input
                                            ref={(el) => {
                                              envValRefs.current[row.uid] = el;
                                            }}
                                            data-testid={`plugin-cli-env-val-${idx}`}
                                            type={row.showValue ? 'text' : 'password'}
                                            autoComplete="off"
                                            spellCheck={false}
                                            value={row.value}
                                            onChange={(e) => {
                                              const v = e.target.value;
                                              setEnvRows((prev) =>
                                                prev.map((r) => (r.uid === row.uid ? { ...r, value: v } : r)),
                                              );
                                            }}
                                            placeholder={pick('输入值或 $HOST_VAR', 'Value or $HOST_VAR')}
                                            className="h-9 min-w-0 flex-1 rounded-lg bg-[var(--fill-2)] pr-9 pl-2.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                                          />
                                          <button
                                            type="button"
                                            aria-label={row.showValue ? pick('隐藏密钥', 'Hide value') : pick('显示密钥', 'Show value')}
                                            onClick={() =>
                                              setEnvRows((prev) =>
                                                prev.map((r) =>
                                                  r.uid === row.uid ? { ...r, showValue: !r.showValue } : r,
                                                ),
                                              )
                                            }
                                            className="absolute top-1/2 right-9 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--fill)]"
                                          >
                                            {row.showValue ? <EyeOff size={13} /> : <Eye size={13} />}
                                          </button>
                                          <button
                                            type="button"
                                            aria-label={pick('删除环境变量', 'Remove env var')}
                                            onClick={() =>
                                              setEnvRows((prev) => prev.filter((r) => r.uid !== row.uid))
                                            }
                                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                <p className="text-[11px] text-[var(--ink-2)]">
                                  {pick(
                                    '值支持 $HOST_VAR 格式，运行时自动读取本机宿主环境变量。',
                                    'Values support $HOST_VAR to read from your host environment at runtime.',
                                  )}
                                </p>
                              </div>

                              {/* Resume Args */}
                              <div>
                                <ArgsArrayEditor
                                  label={pick('续聊参数数组（可选）', 'Resume Args (Optional)')}
                                  items={cliResumeArgs}
                                  onChange={setCliResumeArgs}
                                  maxItems={32}
                                  placeholder={pick('例如：--resume 或 {{session_id}}', 'e.g. --resume or {{session_id}}')}
                                  listTestId="plugin-cli-resume-args"
                                  addLabel={pick('添加参数', 'Add Arg')}
                                  limitLabel={pick('最多 32 项参数', 'Up to 32 arguments')}
                                  removeAriaLabel={(idx) => pick(`删除续聊参数 ${idx + 1}`, `Remove resume arg ${idx + 1}`)}
                                />
                                <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                                  {pick(
                                    '捕获原生 session_id 后使用此参数续聊；留空则每轮携带最新三层记忆。',
                                    'Used when a native session_id is captured; leave blank to carry 3-layer memory each turn.',
                                  )}
                                </p>
                              </div>

                              {/* Version Probe Args */}
                              <div>
                                <ArgsArrayEditor
                                  label={pick('版本探活参数', 'Version Probe Args')}
                                  items={cliVersionArgs}
                                  onChange={setCliVersionArgs}
                                  maxItems={16}
                                  placeholder="--version"
                                  listTestId="plugin-cli-version-args"
                                  addLabel={pick('添加参数', 'Add Arg')}
                                  limitLabel={pick('最多 16 项参数', 'Up to 16 arguments')}
                                  removeAriaLabel={(idx) => pick(`删除探活参数 ${idx + 1}`, `Remove version arg ${idx + 1}`)}
                                />
                                <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                                  {pick(
                                    '用于检测命令和「测试探活」，默认 --version，不发起计费请求。',
                                    'Used for detection and Test Probe (default --version; never triggers billable model calls).',
                                  )}
                                </p>
                              </div>

                              {/* Timeout & Engine ID */}
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div>
                                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
                                    {pick('单轮超时（秒）', 'Turn Timeout (seconds)')}
                                  </label>
                                  <input
                                    data-testid="plugin-cli-timeout-input"
                                    type="number"
                                    min={15}
                                    max={1800}
                                    value={cliTimeoutSec}
                                    onChange={(e) => setCliTimeoutSec(e.target.value)}
                                    className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                                  />
                                  <p className="mt-1 text-[11px] text-[var(--ink-2)]">
                                    {pick(
                                      '超时后自动终止整个子进程树并结束本轮（15–1800 秒）。',
                                      'Terminates the entire child process tree on timeout (15–1800 s).',
                                    )}
                                  </p>
                                </div>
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
                                        ? 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)]'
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
                              </div>

                              {/* Context Window & Accent Color */}
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                                </div>
                                <div>
                                  <div className="mb-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
                                    {pick('主题色', 'Accent Color')}
                                  </div>
                                  <div className="flex items-center gap-2 pt-1">
                                    {ACCENT_SWATCHES.map((hex) => (
                                      <button
                                        key={hex}
                                        type="button"
                                        aria-label={hex}
                                        aria-pressed={accentColor === hex}
                                        onClick={() => setAccentColor(hex)}
                                        className={`h-6 w-6 rounded-full transition ${
                                          accentColor === hex
                                            ? 'scale-110 ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--surface-solid)]'
                                            : 'opacity-80 hover:opacity-100'
                                        }`}
                                        style={{ backgroundColor: hex }}
                                      />
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {/* Inline Form Validation or Test Result */}
                    {formError && (
                      <div
                        role="alert"
                        aria-live="polite"
                        className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
                      >
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <span className="break-words">{formError}</span>
                      </div>
                    )}
                    {formTestState.status === 'ok' && (
                      <div
                        role="status"
                        aria-live="polite"
                        data-testid="engine-form-test-result"
                        className="space-y-0.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]"
                      >
                        <div className="flex items-center gap-2">
                          <Check size={14} strokeWidth={2.8} className="shrink-0" />
                          <span>
                            {category === 'plugin_cli'
                              ? formTestState.version
                                ? pick(
                                    `探活成功 · ${formTestState.version} · 耗时 ${formTestState.latencyMs ?? 0} ms`,
                                    `Probe succeeded · ${formTestState.version} · ${formTestState.latencyMs ?? 0} ms`,
                                  )
                                : pick(
                                    `探活成功 · 已找到可执行命令 · 耗时 ${formTestState.latencyMs ?? 0} ms`,
                                    `Probe succeeded · Binary found · ${formTestState.latencyMs ?? 0} ms`,
                                  )
                              : pick(
                                  `连接成功 · 响应耗时 ${formTestState.latencyMs ?? 0} ms`,
                                  `Connected · ${formTestState.latencyMs ?? 0} ms`,
                                )}
                          </span>
                        </div>
                        {category === 'plugin_cli' && formTestState.resolvedPath && (
                          <div className="break-all pl-5 font-mono text-[11px] opacity-90">
                            {pick(`路径：${formTestState.resolvedPath}`, `Path: ${formTestState.resolvedPath}`)}
                          </div>
                        )}
                      </div>
                    )}
                    {formTestState.status === 'error' && (
                      <div
                        role="alert"
                        aria-live="polite"
                        data-testid="engine-form-test-result"
                        className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]"
                      >
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <span className="break-words">
                          {category === 'plugin_cli'
                            ? pick(`探活失败：${formTestState.error}`, `Probe failed: ${formTestState.error}`)
                            : pick(`连接失败：${formTestState.error}`, `Connection failed: ${formTestState.error}`)}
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
                    data-testid="engine-form-test-btn"
                    disabled={!hostOnline || formTestState.status === 'testing' || saving}
                    onClick={handleTestForm}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold whitespace-nowrap text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
                  >
                    {formTestState.status === 'testing' ? (
                      <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
                    ) : category === 'plugin_cli' ? (
                      <Terminal size={13} className="text-[#0f766e] dark:text-[#5eead4]" />
                    ) : (
                      <Plug size={13} className="text-[var(--accent)]" />
                    )}
                    <span>
                      {formTestState.status === 'testing'
                        ? category === 'plugin_cli'
                          ? pick('探活中…', 'Probing…')
                          : pick('测试中…', 'Testing…')
                        : category === 'plugin_cli'
                          ? pick('测试探活', 'Test Probe')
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
                      data-testid="engine-form-save-btn"
                      disabled={!hostOnline || saving}
                      onClick={handleSaveForm}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071e3] px-4 text-xs font-semibold whitespace-nowrap text-white shadow-[0_8px_18px_-8px_rgba(0,113,227,0.55)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0066cc]"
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
