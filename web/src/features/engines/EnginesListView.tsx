import {
  AlertCircle, Check, Info, Loader2, MessageSquare, Pencil, Plug, Plus, ShieldCheck, Terminal, Trash2, Wrench,
} from 'lucide-react';
import { EngineLogo } from '@/components/Avatar';
import { ClaudeCompatPresetCard } from '@/features/engines/ClaudeCompatPresetCard';
import { formatArgsPreview, type TestResultState } from '@/features/engines/engineFormHelpers';
import {
  API_ENGINE_PRESETS, BUILTIN_ENGINES, ENGINE_FULL, PLUGIN_CLI_PRESETS, toBackendEngineId, toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Agent, ApiEnginePreset, Host, PluginCliPreset, PublicCustomEngineConfig } from '@/types/musedesk';

export interface EnginesListViewProps {
  host: Host | null;
  hostOnline: boolean;
  hostAgents: Agent[];
  loading: boolean;
  listError: string | null;
  customEngines: PublicCustomEngineConfig[];
  claudeCompatList: PublicCustomEngineConfig[];
  apiEngineList: PublicCustomEngineConfig[];
  pluginCliList: PublicCustomEngineConfig[];
  togglingId: string | null;
  itemTestState: Record<string, TestResultState>;
  onOpenAddApi: (preset?: ApiEnginePreset) => void;
  onOpenAddPluginCli: (preset?: PluginCliPreset) => void;
  onOpenEdit: (eng: PublicCustomEngineConfig) => void;
  onToggleEnabled: (eng: PublicCustomEngineConfig) => void;
  onTestItem: (eng: PublicCustomEngineConfig) => void;
  onRequestDelete: (eng: PublicCustomEngineConfig) => void;
  onRefreshStatus: () => void;
  onFlash?: (text: string) => void;
}

export function EnginesListView({
  host, hostOnline, hostAgents, loading, listError, customEngines, claudeCompatList,
  apiEngineList, pluginCliList, togglingId, itemTestState, onOpenAddApi, onOpenAddPluginCli,
  onOpenEdit, onToggleEnabled, onTestItem, onRequestDelete, onRefreshStatus, onFlash,
}: EnginesListViewProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';

  return (
    <div className="space-y-5">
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
          <span>{pick('主机当前离线，请先在电脑端启动 musedesk-node', 'Host is offline. Start musedesk-node on your computer first.')}</span>
        </div>
      )}

      {listError && (
        <div role="alert" aria-live="polite" className="flex items-start gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-[#b91c1c] dark:bg-red-500/16 dark:text-[#fca5a5]">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span className="break-words">{listError}</span>
        </div>
      )}

      <ClaudeCompatPresetCard
        host={host} hostOnline={hostOnline} engines={claudeCompatList}
        allCustomIds={customEngines.map((e) => e.id)} togglingId={togglingId}
        itemTestState={itemTestState} onToggleEnabled={onToggleEnabled} onTestItem={onTestItem}
        onRequestDelete={onRequestDelete} onRefreshStatus={onRefreshStatus} onFlash={onFlash}
      />

      {/* Section 1: Compatible API Engines */}
      <div data-testid="engines-api-section">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('兼容 API 引擎', 'Compatible API Engines')} ({apiEngineList.length})</span>
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                <Loader2 size={11} className="animate-spin" />{pick('读取中…', 'Loading…')}
              </span>
            )}
          </div>
          <button
            type="button" data-testid="engines-add-api-btn" disabled={!hostOnline} onClick={() => onOpenAddApi()}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus size={11} /><span>{pick('添加 API', 'Add API')}</span>
          </button>
        </div>

        {apiEngineList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4">
            <p className="text-xs leading-relaxed text-[var(--ink-2)]">
              {pick('还没有配置自定义 API 引擎，选一个常用预设即可快速接入：', 'No custom API engines yet. Pick a preset to get started:')}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {API_ENGINE_PRESETS.map((p) => (
                <button
                  key={p.provider} type="button" disabled={!hostOnline} onClick={() => onOpenAddApi(p)}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 py-1 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/10"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.accentColor }} />
                  <span>{isEn ? p.labelEn : p.labelZh}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 dark:ring-white/8">
            {apiEngineList.map((eng) => {
              const boundCount = hostAgents.filter((a) => toBackendEngineId(a.engine) === eng.id).length;
              const testSt = itemTestState[eng.id];
              const protoLabel = eng.kind === 'api_anthropic' ? 'Anthropic API' : 'OpenAI API';
              const keyLabel = eng.hasApiKey ? eng.apiKeyPreview || '****' : pick('无需密钥', 'No key required');
              return (
                <div key={eng.id} data-testid={`engine-card-${eng.id}`} className="space-y-2.5 p-3.5 sm:p-4">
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
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button" data-testid={`engine-item-test-btn-${eng.id}`} disabled={!hostOnline || testSt?.status === 'testing'} onClick={() => onTestItem(eng)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:opacity-45 dark:ring-white/10"
                    >
                      {testSt?.status === 'testing' ? <Loader2 size={12} className="animate-spin text-[var(--accent)]" /> : <Plug size={12} className="text-[var(--accent)]" />}
                      <span>{testSt?.status === 'testing' ? pick('测试中…', 'Testing…') : pick('测试连接', 'Test Connection')}</span>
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
                  {testSt?.status === 'ok' && (
                    <div role="status" aria-live="polite" data-testid={`engine-item-test-result-${eng.id}`} className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-[#065f46] dark:bg-emerald-500/16 dark:text-[#6ee7b7]">
                      <Check size={13} strokeWidth={2.8} className="shrink-0" />
                      <span>{pick(`连接成功 · 响应耗时 ${testSt.latencyMs ?? 0} ms`, `Connected · ${testSt.latencyMs ?? 0} ms`)}</span>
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
          <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('本机插件 CLI', 'Local Plugin CLIs')} ({pluginCliList.length})</span>
          <button
            type="button" data-testid="engines-add-cli-btn" disabled={!hostOnline} onClick={() => onOpenAddPluginCli()}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus size={11} /><span>{pick('添加插件 CLI', 'Add Plugin CLI')}</span>
          </button>
        </div>

        {pluginCliList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4">
            <p className="text-xs leading-relaxed text-[var(--ink-2)]">
              {pick('还没有接入本机插件 CLI，选一个预设即可快速配置：', 'No local plugin CLIs yet. Pick a preset to configure one:')}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {PLUGIN_CLI_PRESETS.map((p) => (
                <button
                  key={p.provider} type="button" data-testid={`plugin-cli-preset-${p.provider}`} disabled={!hostOnline} onClick={() => onOpenAddPluginCli(p)}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 py-1 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/10"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.accentColor }} />
                  <span>{isEn ? p.labelEn : p.labelZh}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 dark:ring-white/8">
            {pluginCliList.map((eng) => {
              const boundCount = hostAgents.filter((a) => toBackendEngineId(a.engine) === eng.id).length;
              const testSt = itemTestState[eng.id];
              const notFound = eng.enabled && eng.installed === false;
              const envMissing = eng.enabled && !notFound && Boolean(eng.envVarMissing);
              const isReadyState = eng.enabled && !notFound && !envMissing;
              const statusBadgeCls = !eng.enabled ? 'bg-[var(--fill)] text-[var(--ink-2)]' : isReadyState ? 'bg-emerald-500/14 text-[#065f46] dark:bg-emerald-500/20 dark:text-[#6ee7b7]' : 'bg-amber-500/14 text-[#92400e] dark:bg-amber-500/18 dark:text-[#fcd34d]';
              const statusDotCls = !eng.enabled ? 'bg-[var(--ink-3)]' : isReadyState ? 'bg-[#34c759]' : 'bg-[#f59e0b]';
              const statusText = !eng.enabled ? pick('已停用', 'Disabled') : notFound ? pick('未找到', 'Not found') : envMissing ? pick('缺少变量', 'Missing env') : pick('就绪', 'Ready');
              const envKeys = eng.envKeys ?? [];
              const envSummary = envKeys.length === 0 ? '' : envKeys.length <= 2 ? pick(`环境变量：${envKeys.join(', ')}`, `Env: ${envKeys.join(', ')}`) : pick(`${envKeys.length} 个环境变量`, `${envKeys.length} env var(s)`);
              return (
                <div key={eng.id} data-testid={`engine-card-${eng.id}`} className="space-y-2.5 p-3.5 sm:p-4">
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
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button" data-testid={`engine-item-test-btn-${eng.id}`} disabled={!hostOnline || testSt?.status === 'testing'} onClick={() => onTestItem(eng)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:opacity-45 dark:ring-white/10"
                    >
                      {testSt?.status === 'testing' ? <Loader2 size={12} className="animate-spin text-[#0f766e] dark:text-[#5eead4]" /> : <Terminal size={12} className="text-[#0f766e] dark:text-[#5eead4]" />}
                      <span>{testSt?.status === 'testing' ? pick('探活中…', 'Probing…') : pick('测试探活', 'Test Probe')}</span>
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
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('内置本地终端（只读）', 'Built-in Local CLIs (Read-only)')}</div>
        <div className="grid grid-cols-1 gap-2 rounded-2xl bg-[var(--fill-2)] p-3 sm:grid-cols-3">
          {BUILTIN_ENGINES.map((e) => {
            const logged = Boolean(host?.engines[e]?.logged);
            return (
              <div key={e} className="flex items-center gap-2 rounded-xl bg-[var(--surface-solid)] px-2.5 py-2 ring-1 ring-black/5 dark:ring-white/8">
                <EngineLogo engine={e} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[var(--ink)]">{ENGINE_FULL[e]}</div>
                  <div className="flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                    <span className={`h-1.5 w-1.5 rounded-full ${logged ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                    <span>{logged ? pick('已登录', 'Signed in') : pick('未登录', 'Signed out')}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
