import { useEffect, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Loader2, Pencil, Plug, ShieldCheck, Sparkles, Terminal, Trash2 } from 'lucide-react';
import {
  CLAUDE_COMPAT_PRESETS,
  generateUniqueEngineSlug,
  getClaudeCompatPreset,
  isLocalEndpointUrl,
  validateEngineSlug,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { ClaudeCompatPreset, Host, PublicCustomEngineConfig, WsEnvelope } from '@/types/musedesk';
import { ClaudeInstallBanner } from './ClaudeInstallBanner';

export interface CompatTestState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  latencyMs?: number;
  version?: string;
  resolvedPath?: string;
  error?: string;
}

export interface ClaudeCompatPresetCardProps {
  host: Host | null;
  hostOnline: boolean;
  engines: PublicCustomEngineConfig[];
  allCustomIds: string[];
  togglingId: string | null;
  itemTestState: Record<string, CompatTestState>;
  onToggleEnabled: (eng: PublicCustomEngineConfig) => void;
  onTestItem: (eng: PublicCustomEngineConfig) => void;
  onRequestDelete: (eng: PublicCustomEngineConfig) => void;
  onRefreshStatus: () => void;
  onFlash?: (text: string) => void;
}

export function ClaudeCompatPresetCard(props: ClaudeCompatPresetCardProps) {
  const { host, hostOnline, engines, allCustomIds, togglingId, itemTestState, onToggleEnabled, onTestItem, onRequestDelete, onRefreshStatus, onFlash } = props;
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const claudeEntry = host?.engineCatalog?.find((e) => e.engine === 'claude');
  const claudeInstalled = Boolean(claudeEntry?.installed ?? host?.engines?.Claude?.installed);
  const claudeVersion = claudeEntry?.version || host?.engines?.Claude?.version || '';

  const [installOpen, setInstallOpen] = useState(!claudeInstalled);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PublicCustomEngineConfig | null>(null);
  const [provider, setProvider] = useState('deepseek_cc');
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [slug, setSlug] = useState('');
  const [contextWindow, setContextWindow] = useState('128000');
  const [accentColor, setAccentColor] = useState('#2563eb');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testState, setTestState] = useState<CompatTestState>({ status: 'idle' });
  const activePreset = getClaudeCompatPreset(provider);

  useEffect(() => {
    if (!formOpen) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env?.type) return;
      const b = (env.body || {}) as Record<string, unknown>;
      if (env.type === 'engines.test.result' && testState.status === 'testing') {
        setTestState(
          b.ok
            ? { status: 'ok', latencyMs: Number(b.latencyMs ?? 0), version: typeof b.version === 'string' ? b.version : undefined, resolvedPath: typeof b.resolvedPath === 'string' ? b.resolvedPath : undefined }
            : { status: 'error', error: String(b.error || pick('连通性探测失败', 'Connection failed')) },
        );
      } else if (env.type === 'engines.upsert.result' && saving) {
        setSaving(false);
        if (b.ok === false) return setFormError(String(b.error || pick('保存失败', 'Failed to save')));
        setFormOpen(false);
        setEditing(null);
        setApiKey('');
        setFormError(null);
        onFlash?.(pick('国产 CC 直连引擎已保存并热生效', 'Claude-compat engine saved and activated'));
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [formOpen, saving, testState.status, pick, onFlash]);

  const openEditor = (cfg: { edit: PublicCustomEngineConfig | null; prov: string; name: string; url: string; mdl: string; id: string; ctx: number; color: string }) => {
    setEditing(cfg.edit);
    setProvider(cfg.prov);
    setDisplayName(cfg.name);
    setBaseUrl(cfg.url);
    setModel(cfg.mdl);
    setApiKey('');
    setShowKey(false);
    setSlug(cfg.id);
    setContextWindow(String(cfg.ctx));
    setAccentColor(cfg.color);
    setAdvancedOpen(false);
    setFormError(null);
    setTestState({ status: 'idle' });
    setFormOpen(true);
  };

  const openPreset = (p: ClaudeCompatPreset) =>
    openEditor({ edit: null, prov: p.provider, name: `${isEn ? p.labelEn : p.labelZh} CC`, url: p.defaultBaseUrl, mdl: p.defaultModel, id: generateUniqueEngineSlug(p.defaultSlug, allCustomIds), ctx: p.defaultContextWindow, color: p.accentColor });

  const openEdit = (eng: PublicCustomEngineConfig) =>
    openEditor({ edit: eng, prov: eng.provider || 'custom_cc', name: eng.displayName, url: eng.baseUrl || '', mdl: eng.model || '', id: eng.id, ctx: eng.contextWindow || 200000, color: eng.accentColor || '#d97706' });

  const validateForm = (): string | null => {
    if (!displayName.trim()) return pick('请输入引擎名称', 'Display name is required');
    if (!baseUrl.trim()) return pick('请输入 Anthropic 兼容端点地址', 'Base URL is required');
    if (!model.trim()) return pick('请输入模型名称', 'Model name is required');
    if (!editing && !apiKey.trim() && !isLocalEndpointUrl(baseUrl)) return pick('请输入 API Key（支持 $ENV_VAR）', 'API Key is required (supports $ENV_VAR)');
    const cleanSlug = slug.trim().toLowerCase();
    if (cleanSlug && !validateEngineSlug(cleanSlug)) return pick('标识 slug 仅支持小写字母、数字和短横线', 'Invalid slug');
    return null;
  };

  const buildPayload = () => ({
    id: editing ? editing.id : slug.trim().toLowerCase(),
    displayName: displayName.trim(),
    kind: 'claude_compat' as const,
    provider,
    baseUrl: baseUrl.trim(),
    model: model.trim(),
    apiKey: apiKey.trim(),
  });

  const handleTestForm = () => {
    if (!hostOnline) return;
    const err = validateForm();
    if (err) return setFormError(err);
    setFormError(null);
    setTestState({ status: 'testing' });
    if (!hostWS.send('engines.test', '', '', buildPayload())) setTestState({ status: 'error', error: pick('主机未在线', 'Host offline') });
  };

  const handleSaveForm = () => {
    if (!hostOnline) return;
    const err = validateForm();
    if (err) return setFormError(err);
    setFormError(null);
    setSaving(true);
    const parsedCtx = Number.parseInt(contextWindow, 10);
    const sent = hostWS.send('engines.upsert', '', '', {
      ...buildPayload(),
      contextWindow: Number.isFinite(parsedCtx) && parsedCtx > 0 ? parsedCtx : 200000,
      accentColor,
      enabled: editing ? editing.enabled : true,
    });
    if (!sent) {
      setSaving(false);
      setFormError(pick('主机未在线，无法保存', 'Host offline'));
    }
  };

  return (
    <div data-testid="claude-compat-section" className="space-y-3 rounded-2xl border border-amber-500/25 bg-amber-500/[0.04] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles size={14} className="text-amber-500" />
          <span className="text-xs font-bold text-[var(--ink)]">{pick('国产 Key 直连 Claude Code', 'Direct Anthropic-Compatible Key via Claude Code')}</span>
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">CC 直连</span>
        </div>
        <button type="button" onClick={() => setInstallOpen((v) => !v)} className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]">
          <Terminal size={11} />
          <span>{claudeInstalled ? pick(`本机已装 ${claudeVersion || 'claude'}`, `Installed ${claudeVersion || 'claude'}`) : pick('未装 claude？国内一键装机', 'Install Claude CLI')}</span>
          <ChevronDown size={11} className={`transition-transform ${installOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {installOpen && <ClaudeInstallBanner hostOnline={hostOnline} onRefreshStatus={onRefreshStatus} />}

      <div className="flex flex-wrap gap-1.5" data-testid="claude-compat-presets">
        {CLAUDE_COMPAT_PRESETS.map((p) => (
          <button key={p.provider} type="button" data-testid={`cc-preset-${p.provider}`} disabled={!hostOnline} onClick={() => openPreset(p)} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/8 transition hover:ring-amber-500/50 disabled:opacity-45 dark:ring-white/10">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.accentColor }} />
            <span>{isEn ? p.labelEn : p.labelZh}</span>
          </button>
        ))}
      </div>

      {formOpen && (
        <div data-testid="claude-compat-form" className="space-y-2.5 rounded-xl bg-[var(--surface-solid)] p-3.5 ring-1 ring-amber-500/35">
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
            <ShieldCheck size={13} className="shrink-0" />
            <span>{pick('复用原生 Claude Code 全能力，隔离运行不污染本机 Claude 登录态与 ~/.claude', 'Runs native Claude Code in isolated env without touching ~/.claude or your native login.')}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={pick('名称（如 DeepSeek CC）', 'Display name')} className="h-9 rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={pick('模型名（如 deepseek-chat）', 'Model name')} className="h-9 rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
          </div>
          {activePreset && activePreset.suggestedModels.length > 1 && (
            <div className="flex flex-wrap gap-1">
              {activePreset.suggestedModels.map((m) => (
                <button key={m} type="button" onClick={() => setModel(m)} className="rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)] hover:text-[var(--ink)]">{m}</button>
              ))}
            </div>
          )}
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/anthropic" className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
          <div className="relative">
            <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={editing ? pick('留空保持原 Key（或输入新 Key / $ENV_VAR）', 'Leave blank to keep existing key') : pick('API Key（支持 $ENV_VAR 引用本机环境变量）', 'API Key or $ENV_VAR')} className="h-9 w-full rounded-xl bg-[var(--fill-2)] px-3 pr-9 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]" />
            <button type="button" onClick={() => setShowKey((v) => !v)} aria-label="toggle key" className="absolute top-1.5 right-2 inline-flex h-6 w-6 items-center justify-center text-[var(--ink-2)]">{showKey ? <EyeOff size={13} /> : <Eye size={13} />}</button>
          </div>
          <button type="button" onClick={() => setAdvancedOpen((v) => !v)} className="text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]">{advancedOpen ? pick('收起高级选项', 'Hide advanced') : pick('展开高级选项（slug / 上下文窗口）', 'Advanced (slug / context)')}</button>
          {advancedOpen && (
            <div className="grid gap-2 sm:grid-cols-2">
              <input disabled={Boolean(editing)} value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="cc-deepseek" className="h-8 rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none disabled:opacity-60" />
              <input value={contextWindow} onChange={(e) => setContextWindow(e.target.value)} placeholder="128000" className="h-8 rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none" />
            </div>
          )}
          {formError && <p className="text-[11.5px] font-medium text-red-500">{formError}</p>}
          {testState.status === 'ok' && <p className="text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400">{pick(`连通正常（${testState.latencyMs ?? 0}ms${testState.version ? ` · ${testState.version}` : ''}）`, `Connected (${testState.latencyMs ?? 0}ms)`)}</p>}
          {testState.status === 'error' && <p className="text-[11.5px] font-medium text-red-500">{testState.error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setFormOpen(false)} className="h-8 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)]">{pick('取消', 'Cancel')}</button>
            <button type="button" disabled={testState.status === 'testing' || !hostOnline} onClick={handleTestForm} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)]">
              {testState.status === 'testing' ? <Loader2 size={12} className="animate-spin" /> : <Plug size={12} />}
              <span>{pick('测试连通性', 'Test')}</span>
            </button>
            <button type="button" disabled={saving || !hostOnline} onClick={handleSaveForm} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#0071e3] px-3.5 text-xs font-semibold text-white disabled:opacity-50">
              {saving && <Loader2 size={12} className="animate-spin" />}
              <span>{pick('保存并热生效', 'Save & Activate')}</span>
            </button>
          </div>
        </div>
      )}

      {engines.length > 0 && (
        <div className="space-y-1.5" data-testid="claude-compat-list">
          {engines.map((eng) => {
            const ts = itemTestState[eng.id];
            return (
              <div key={eng.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-black/6 dark:ring-white/10">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-[var(--ink)]">{eng.displayName}</span>
                    <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">CC 直连</span>
                    {eng.apiKeyPreview && <span className="font-mono text-[10.5px] text-[var(--ink-2)]">{eng.apiKeyPreview}</span>}
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-[var(--ink-2)]">
                    {eng.model} · {eng.baseUrl}
                    {ts?.status === 'ok' ? ` · ✓ ${ts.latencyMs ?? 0}ms` : ts?.status === 'error' ? ` · ✕ ${ts.error}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" disabled={!hostOnline || togglingId === eng.id} onClick={() => onToggleEnabled(eng)} className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${eng.enabled ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>{eng.enabled ? pick('已启用', 'On') : pick('已停用', 'Off')}</button>
                  <button type="button" disabled={!hostOnline || ts?.status === 'testing'} onClick={() => onTestItem(eng)} className="inline-flex h-7 items-center rounded-full bg-[var(--fill)] px-2 text-[10.5px] font-semibold">{ts?.status === 'testing' ? <Loader2 size={11} className="animate-spin" /> : pick('测试', 'Test')}</button>
                  <button type="button" disabled={!hostOnline} onClick={() => openEdit(eng)} aria-label="edit" className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)]"><Pencil size={12} /></button>
                  <button type="button" disabled={!hostOnline} onClick={() => onRequestDelete(eng)} aria-label="delete" className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] hover:text-red-500"><Trash2 size={12} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
