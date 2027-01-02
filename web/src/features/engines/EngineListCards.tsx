import { AlertCircle, Check, Loader2, MessageSquare, Pencil, Plug, Terminal, Trash2, Wrench } from 'lucide-react';
import { EngineLogo } from '@/components/Avatar';
import { EngineCardModelsStrip } from '@/features/engines/EngineCardModelsStrip';
import { formatArgsPreview, type TestResultState } from '@/features/engines/engineFormHelpers';
import { resolveCustomEngineModelOptions } from '@/features/engines/engineModelHelpers';
import { toUIEngineKey } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Host, PublicCustomEngineConfig } from '@/types/musedesk';

export function EngineCardActionBar({
  eng,
  hostOnline,
  testSt,
  mode,
  onTestItem,
  onOpenEdit,
  onRequestDelete,
}: {
  eng: PublicCustomEngineConfig;
  hostOnline: boolean;
  testSt?: TestResultState;
  mode: 'api' | 'cli';
  onTestItem: (eng: PublicCustomEngineConfig) => void;
  onOpenEdit: (eng: PublicCustomEngineConfig) => void;
  onRequestDelete: (eng: PublicCustomEngineConfig) => void;
}) {
  const { pick } = useT();
  const isTesting = testSt?.status === 'testing';
  const isCli = mode === 'cli';
  const iconColor = isCli ? 'text-[#0f766e] dark:text-[#5eead4]' : 'text-[var(--accent)]';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button" data-testid={`engine-item-test-btn-${eng.id}`} disabled={!hostOnline || isTesting} onClick={() => onTestItem(eng)}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:opacity-45 dark:ring-white/10"
      >
        {isTesting ? <Loader2 size={12} className={`animate-spin ${iconColor}`} /> : isCli ? <Terminal size={12} className={iconColor} /> : <Plug size={12} className={iconColor} />}
        <span>{isTesting ? (isCli ? pick('探活中…', 'Probing…') : pick('测试中…', 'Testing…')) : isCli ? pick('测试探活', 'Test Probe') : pick('测试连接', 'Test Connection')}</span>
      </button>
      <button
        type="button" data-testid={`engine-item-edit-btn-${eng.id}`} disabled={!hostOnline} onClick={() => onOpenEdit(eng)}
        className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink-2)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] hover:text-[var(--ink)] disabled:opacity-45 dark:ring-white/10"
      >
        <Pencil size={12} /><span>{pick('编辑', 'Edit')}</span>
      </button>
      <button
        type="button" data-testid={`engine-item-delete-btn-${eng.id}`} disabled={!hostOnline} onClick={() => onRequestDelete(eng)}
        className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-red-600 ring-1 ring-black/6 transition hover:bg-red-500/10 disabled:opacity-45 dark:text-red-400 dark:ring-white/10"
      >
        <Trash2 size={12} /><span>{pick('删除', 'Delete')}</span>
      </button>
    </div>
  );
}

export interface EngineListCardProps {
  eng: PublicCustomEngineConfig;
  host?: Host | null;
  boundCount: number;
  hostOnline: boolean;
  togglingId: string | null;
  switchingModelId?: string | null;
  testSt?: TestResultState;
  onToggleEnabled: (eng: PublicCustomEngineConfig) => void;
  onQuickSwitchModel?: (eng: PublicCustomEngineConfig, nextModel: string) => void;
  onTestItem: (eng: PublicCustomEngineConfig) => void;
  onOpenEdit: (eng: PublicCustomEngineConfig) => void;
  onRequestDelete: (eng: PublicCustomEngineConfig) => void;
  onFlash?: (text: string) => void;
}

export function ApiEngineCard({
  eng, host = null, boundCount, hostOnline, togglingId, switchingModelId = null, testSt,
  onToggleEnabled, onQuickSwitchModel, onTestItem, onOpenEdit, onRequestDelete, onFlash,
}: EngineListCardProps) {
  const { pick } = useT();
  const protoLabel = eng.kind === 'api_anthropic' ? 'Anthropic API' : 'OpenAI API';
  const keyLabel = eng.hasApiKey ? eng.apiKeyPreview || '****' : pick('无需密钥', 'No key required');
  const modelOptions = resolveCustomEngineModelOptions(host, eng, testSt?.models);
  return (
    <div data-testid={`engine-card-${eng.id}`} className="space-y-2.5 p-3.5 sm:p-4">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <EngineLogo engine={toUIEngineKey(eng.id)} provider={eng.provider} kind={eng.kind} size="md" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-bold text-[var(--ink)]">{eng.displayName}</span>
              <span data-testid={`engine-kind-badge-${eng.id}`} className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">{protoLabel}</span>
              {eng.enableTools !== false ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                  <Wrench size={10} className="shrink-0" /><span>{pick('工作区工具', 'Workspace Tools')}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)]">
                  <MessageSquare size={10} className="shrink-0" /><span>{pick('仅对话', 'Chat Only')}</span>
                </span>
              )}
              {eng.envVarMissing && (
                <span className="rounded-full bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">
                  {pick('环境变量未设置', 'Env var missing')}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-2)]">
              <span className="truncate font-mono">{eng.model}</span><span>·</span>
              <span className="font-mono text-[11px]">{keyLabel}</span>
              {boundCount > 0 && <><span>·</span><span>{pick(`${boundCount} 位 Agent 使用中`, `Used by ${boundCount} agent(s)`)}</span></>}
            </div>
          </div>
        </div>
        <button
          type="button" role="switch" aria-checked={eng.enabled}
          aria-label={pick(`${eng.enabled ? '停用' : '启用'} ${eng.displayName}`, `${eng.enabled ? 'Disable' : 'Enable'} ${eng.displayName}`)}
          disabled={!hostOnline || togglingId === eng.id} onClick={() => onToggleEnabled(eng)}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition disabled:opacity-45 ${eng.enabled ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${eng.enabled ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
          <span>{eng.enabled ? pick('就绪', 'Ready') : pick('已停用', 'Disabled')}</span>
        </button>
      </div>
      <EngineCardModelsStrip
        engineId={eng.id} models={modelOptions} currentModel={eng.model} selectable hostOnline={hostOnline}
        switching={switchingModelId === eng.id}
        fetchRequest={{ id: eng.id, kind: eng.kind, provider: eng.provider, baseUrl: eng.baseUrl, model: eng.model }}
        onSelectModel={(m) => onQuickSwitchModel?.(eng, m)} onFlash={onFlash}
      />
      <EngineCardActionBar eng={eng} hostOnline={hostOnline} testSt={testSt} mode="api" onTestItem={onTestItem} onOpenEdit={onOpenEdit} onRequestDelete={onRequestDelete} />
      {testSt?.status === 'ok' && (
        <div role="status" aria-live="polite" data-testid={`engine-item-test-result-${eng.id}`} className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]">
          <Check size={13} strokeWidth={2.8} className="shrink-0" />
          <span>
            {pick(`连接成功 · 响应耗时 ${testSt.latencyMs ?? 0} ms`, `Connected · ${testSt.latencyMs ?? 0} ms`)}
            {testSt.models && testSt.models.length > 0 ? pick(` · 发现 ${testSt.models.length} 个模型`, ` · ${testSt.models.length} models`) : ''}
          </span>
        </div>
      )}
      {testSt?.status === 'error' && (
        <div role="alert" aria-live="polite" data-testid={`engine-item-test-result-${eng.id}`} className="flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span className="break-words">{pick(`连接失败：${testSt.error}`, `Connection failed: ${testSt.error}`)}</span>
        </div>
      )}
    </div>
  );
}

export function PluginCliEngineCard({ eng, boundCount, hostOnline, togglingId, testSt, onToggleEnabled, onTestItem, onOpenEdit, onRequestDelete }: EngineListCardProps) {
  const { pick } = useT();
  const notFound = eng.enabled && eng.installed === false;
  const envMissing = eng.enabled && !notFound && Boolean(eng.envVarMissing);
  const isReadyState = eng.enabled && !notFound && !envMissing;
  const statusBadgeCls = !eng.enabled ? 'bg-[var(--fill)] text-[var(--ink-2)]' : isReadyState ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]' : 'bg-amber-500/14 text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]';
  const statusDotCls = !eng.enabled ? 'bg-[var(--ink-3)]' : isReadyState ? 'bg-[#34c759]' : 'bg-[#f59e0b]';
  const statusText = !eng.enabled ? pick('已停用', 'Disabled') : notFound ? pick('未找到', 'Not found') : envMissing ? pick('缺少变量', 'Missing env') : pick('就绪', 'Ready');
  const envKeys = eng.envKeys ?? [];
  const envSummary = envKeys.length === 0 ? '' : envKeys.length <= 2 ? pick(`环境变量：${envKeys.join(', ')}`, `Env: ${envKeys.join(', ')}`) : pick(`${envKeys.length} 个环境变量`, `${envKeys.length} env var(s)`);
  return (
    <div data-testid={`engine-card-${eng.id}`} className="space-y-2.5 p-3.5 sm:p-4">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <EngineLogo engine={toUIEngineKey(eng.id)} provider={eng.provider} kind="plugin_cli" size="md" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-bold text-[var(--ink)]">{eng.displayName}</span>
              <span data-testid={`engine-kind-badge-${eng.id}`} className="inline-flex items-center gap-1 rounded-full bg-teal-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]">
                <Terminal size={10} className="shrink-0" /><span>{pick('本机 CLI', 'Plugin CLI')}</span>
              </span>
              <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">{eng.promptMode || 'stdin'}</span>
              {notFound && <span className="rounded-full bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">{pick('未找到命令', 'Command not found')}</span>}
              {envMissing && <span className="rounded-full bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]">{pick('环境变量未设置', 'Env var missing')}</span>}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-2)]">
              <span className="break-all font-mono">{formatArgsPreview(eng.command, eng.args)}</span>
              {eng.version && <><span>·</span><span className="font-mono text-[11px]">{eng.version}</span></>}
              {envSummary && <><span>·</span><span className="font-mono text-[11px]">{envSummary}</span></>}
              {boundCount > 0 && <><span>·</span><span>{pick(`${boundCount} 位 Agent 使用中`, `Used by ${boundCount} agent(s)`)}</span></>}
            </div>
          </div>
        </div>
        <button
          type="button" role="switch" aria-checked={eng.enabled}
          aria-label={pick(`${eng.enabled ? '停用' : '启用'} ${eng.displayName}`, `${eng.enabled ? 'Disable' : 'Enable'} ${eng.displayName}`)}
          disabled={!hostOnline || togglingId === eng.id} onClick={() => onToggleEnabled(eng)}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition disabled:opacity-45 ${statusBadgeCls}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${statusDotCls}`} /><span>{statusText}</span>
        </button>
      </div>
      <EngineCardActionBar eng={eng} hostOnline={hostOnline} testSt={testSt} mode="cli" onTestItem={onTestItem} onOpenEdit={onOpenEdit} onRequestDelete={onRequestDelete} />
      {testSt?.status === 'ok' && (
        <div role="status" aria-live="polite" data-testid={`engine-item-test-result-${eng.id}`} className="space-y-0.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]">
          <div className="flex items-center gap-1.5">
            <Check size={13} strokeWidth={2.8} className="shrink-0" />
            <span>
              {testSt.version
                ? pick(`探活成功 · ${testSt.version} · 耗时 ${testSt.latencyMs ?? 0} ms`, `Probe succeeded · ${testSt.version} · ${testSt.latencyMs ?? 0} ms`)
                : pick(`探活成功 · 已找到可执行命令 · 耗时 ${testSt.latencyMs ?? 0} ms`, `Probe succeeded · Binary found · ${testSt.latencyMs ?? 0} ms`)}
            </span>
          </div>
          {testSt.resolvedPath && <div className="break-all pl-5 font-mono text-[11px] opacity-90">{pick(`路径：${testSt.resolvedPath}`, `Path: ${testSt.resolvedPath}`)}</div>}
        </div>
      )}
      {testSt?.status === 'error' && (
        <div role="alert" aria-live="polite" data-testid={`engine-item-test-result-${eng.id}`} className="flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span className="break-words">{pick(`探活失败：${testSt.error}`, `Probe failed: ${testSt.error}`)}</span>
        </div>
      )}
    </div>
  );
}
