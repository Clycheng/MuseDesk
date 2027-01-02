import { useEffect, useState } from 'react';
import { ChevronDown, Loader2, Pencil, Sparkles, Terminal, Trash2 } from 'lucide-react';
import { CLAUDE_COMPAT_PRESETS, getClaudeCompatPreset } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { ClaudeCompatPreset, Host, PublicCustomEngineConfig, WsEnvelope } from '@/types/musedesk';
import { ClaudeCompatFormPanel } from './ClaudeCompatFormPanel';
import { EngineCardModelsStrip } from './EngineCardModelsStrip';
import {
  buildClaudeCompatTestPayload, buildClaudeCompatUpsertPayload, type ClaudeCompatFormState,
  type CompatTestState, createEditCompatFormState, createPresetCompatFormState,
  INITIAL_CLAUDE_COMPAT_FORM, parseClaudeCompatTestResult, resolveClaudeCliInstallInfo, validateClaudeCompatForm,
} from './claudeCompatHelpers';
import { ClaudeInstallBanner } from './ClaudeInstallBanner';
import { resolveCustomEngineModelOptions } from './engineModelHelpers';

export type { CompatTestState } from './claudeCompatHelpers';

export interface ClaudeCompatPresetCardProps {
  host: Host | null; hostOnline: boolean; engines: PublicCustomEngineConfig[]; allCustomIds: string[];
  togglingId: string | null; switchingModelId?: string | null; itemTestState: Record<string, CompatTestState>;
  onToggleEnabled: (eng: PublicCustomEngineConfig) => void;
  onQuickSwitchModel?: (eng: PublicCustomEngineConfig, nextModel: string) => void;
  onTestItem: (eng: PublicCustomEngineConfig) => void;
  onRequestDelete: (eng: PublicCustomEngineConfig) => void;
  onRefreshStatus: () => void; onFlash?: (text: string) => void;
}

export function ClaudeCompatPresetCard(props: ClaudeCompatPresetCardProps) {
  const { host, hostOnline, engines, allCustomIds, togglingId, switchingModelId = null, itemTestState, onToggleEnabled, onQuickSwitchModel, onTestItem, onRequestDelete, onRefreshStatus, onFlash } = props;
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const { installed: claudeInstalled, version: claudeVersion } = resolveClaudeCliInstallInfo(host);

  const [installOpen, setInstallOpen] = useState(!claudeInstalled);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ClaudeCompatFormState>(INITIAL_CLAUDE_COMPAT_FORM);
  const [showKey, setShowKey] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testState, setTestState] = useState<CompatTestState>({ status: 'idle' });
  const activePreset = getClaudeCompatPreset(form.provider);

  useEffect(() => {
    if (!formOpen) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (!env?.type) return;
      const b = (env.body || {}) as Record<string, unknown>;
      if (env.type === 'engines.test.result' && testState.status === 'testing') {
        setTestState(parseClaudeCompatTestResult(b, pick));
      } else if (env.type === 'engines.upsert.result' && saving) {
        setSaving(false);
        if (b.ok === false) return setFormError(String(b.error || pick('保存失败', 'Failed to save')));
        setFormOpen(false); setForm((prev) => ({ ...prev, editing: null, apiKey: '' })); setFormError(null);
        onFlash?.(pick('国产 CC 直连引擎已保存并热生效', 'Claude-compat engine saved and activated'));
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [formOpen, saving, testState.status, pick, onFlash]);

  const openEditor = (nextForm: ClaudeCompatFormState) => {
    setForm(nextForm); setShowKey(false); setAdvancedOpen(false); setFormError(null); setTestState({ status: 'idle' }); setFormOpen(true);
  };
  const openPreset = (p: ClaudeCompatPreset) => openEditor(createPresetCompatFormState(p, isEn, allCustomIds));
  const openEdit = (eng: PublicCustomEngineConfig) => openEditor(createEditCompatFormState(eng));

  const handleTestForm = () => {
    if (!hostOnline) return;
    const err = validateClaudeCompatForm(form, pick);
    if (err) return setFormError(err);
    setFormError(null); setTestState({ status: 'testing' });
    if (!hostWS.send('engines.test', '', '', buildClaudeCompatTestPayload(form))) setTestState({ status: 'error', error: pick('主机未在线', 'Host offline') });
  };
  const handleSaveForm = () => {
    if (!hostOnline) return;
    const err = validateClaudeCompatForm(form, pick);
    if (err) return setFormError(err);
    setFormError(null); setSaving(true);
    if (!hostWS.send('engines.upsert', '', '', buildClaudeCompatUpsertPayload(form))) { setSaving(false); setFormError(pick('主机未在线，无法保存', 'Host offline')); }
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
        <ClaudeCompatFormPanel
          form={form} activePreset={activePreset} showKey={showKey} advancedOpen={advancedOpen}
          saving={saving} formError={formError} testState={testState} hostOnline={hostOnline}
          onPatchForm={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
          onToggleShowKey={() => setShowKey((v) => !v)} onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
          onCancel={() => setFormOpen(false)} onTest={handleTestForm} onSave={handleSaveForm}
        />
      )}

      {engines.length > 0 && (
        <div className="space-y-1.5" data-testid="claude-compat-list">
          {engines.map((eng) => {
            const ts = itemTestState[eng.id];
            const modelOptions = resolveCustomEngineModelOptions(host, eng, ts?.models);
            return (
              <div key={eng.id} className="space-y-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2.5 ring-1 ring-black/6 dark:ring-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                <EngineCardModelsStrip
                  engineId={eng.id} models={modelOptions} currentModel={eng.model} selectable hostOnline={hostOnline}
                  switching={switchingModelId === eng.id}
                  fetchRequest={{ id: eng.id, kind: 'claude_compat', provider: eng.provider, baseUrl: eng.baseUrl, model: eng.model }}
                  onSelectModel={(m) => onQuickSwitchModel?.(eng, m)} onFlash={onFlash}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
