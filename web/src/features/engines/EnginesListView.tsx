import { AlertCircle, Info, Loader2, Plus, ShieldCheck } from 'lucide-react';
import { EngineLogo } from '@/components/Avatar';
import { ClaudeCompatPresetCard } from '@/features/engines/ClaudeCompatPresetCard';
import { EngineCardModelsStrip } from '@/features/engines/EngineCardModelsStrip';
import { ApiEngineCard, PluginCliEngineCard } from '@/features/engines/EngineListCards';
import { resolveEngineModelOptions } from '@/features/engines/engineModelHelpers';
import type { TestResultState } from '@/features/engines/engineFormHelpers';
import { API_ENGINE_PRESETS, BUILTIN_ENGINES, ENGINE_FULL, getEngineInfo, PLUGIN_CLI_PRESETS, toBackendEngineId } from '@/lib/constants';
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
  switchingModelId?: string | null;
  itemTestState: Record<string, TestResultState>;
  onOpenAddApi: (preset?: ApiEnginePreset) => void;
  onOpenAddPluginCli: (preset?: PluginCliPreset) => void;
  onOpenEdit: (eng: PublicCustomEngineConfig) => void;
  onToggleEnabled: (eng: PublicCustomEngineConfig) => void;
  onQuickSwitchModel?: (eng: PublicCustomEngineConfig, nextModel: string) => void;
  onTestItem: (eng: PublicCustomEngineConfig) => void;
  onRequestDelete: (eng: PublicCustomEngineConfig) => void;
  onRefreshStatus: () => void;
  onFlash?: (text: string) => void;
}

export function EnginesListView({
  host, hostOnline, hostAgents, loading, listError, customEngines, claudeCompatList,
  apiEngineList, pluginCliList, togglingId, switchingModelId = null, itemTestState, onOpenAddApi, onOpenAddPluginCli,
  onOpenEdit, onToggleEnabled, onQuickSwitchModel, onTestItem, onRequestDelete, onRefreshStatus, onFlash,
}: EnginesListViewProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const countBound = (id: string) => hostAgents.filter((a) => toBackendEngineId(a.engine) === id).length;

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
        host={host} hostOnline={hostOnline} engines={claudeCompatList} allCustomIds={customEngines.map((e) => e.id)}
        togglingId={togglingId} switchingModelId={switchingModelId} itemTestState={itemTestState} onToggleEnabled={onToggleEnabled}
        onQuickSwitchModel={onQuickSwitchModel} onTestItem={onTestItem} onRequestDelete={onRequestDelete} onRefreshStatus={onRefreshStatus} onFlash={onFlash}
      />

      <div data-testid="engines-api-section">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('兼容 API 引擎', 'Compatible API Engines')} ({apiEngineList.length})</span>
            {loading && <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]"><Loader2 size={11} className="animate-spin" />{pick('读取中…', 'Loading…')}</span>}
          </div>
          <button type="button" data-testid="engines-add-api-btn" disabled={!hostOnline} onClick={() => onOpenAddApi()} className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45">
            <Plus size={11} /><span>{pick('添加 API', 'Add API')}</span>
          </button>
        </div>

        {apiEngineList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4">
            <p className="text-xs leading-relaxed text-[var(--ink-2)]">{pick('还没有配置自定义 API 引擎，选一个常用预设即可快速接入：', 'No custom API engines yet. Pick a preset to get started:')}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {API_ENGINE_PRESETS.map((p) => (
                <button key={p.provider} type="button" disabled={!hostOnline} onClick={() => onOpenAddApi(p)} className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 py-1 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/10">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.accentColor }} />
                  <span>{isEn ? p.labelEn : p.labelZh}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 dark:ring-white/8">
            {apiEngineList.map((eng) => (
              <ApiEngineCard key={eng.id} eng={eng} host={host} boundCount={countBound(eng.id)} hostOnline={hostOnline} togglingId={togglingId} switchingModelId={switchingModelId} testSt={itemTestState[eng.id]} onToggleEnabled={onToggleEnabled} onQuickSwitchModel={onQuickSwitchModel} onTestItem={onTestItem} onOpenEdit={onOpenEdit} onRequestDelete={onRequestDelete} onFlash={onFlash} />
            ))}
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

      <div data-testid="engines-plugin-cli-section">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('本机插件 CLI', 'Local Plugin CLIs')} ({pluginCliList.length})</span>
          <button type="button" data-testid="engines-add-cli-btn" disabled={!hostOnline} onClick={() => onOpenAddPluginCli()} className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45">
            <Plus size={11} /><span>{pick('添加插件 CLI', 'Add Plugin CLI')}</span>
          </button>
        </div>

        {pluginCliList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4">
            <p className="text-xs leading-relaxed text-[var(--ink-2)]">{pick('还没有接入本机插件 CLI，选一个预设即可快速配置：', 'No local plugin CLIs yet. Pick a preset to configure one:')}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {PLUGIN_CLI_PRESETS.map((p) => (
                <button key={p.provider} type="button" data-testid={`plugin-cli-preset-${p.provider}`} disabled={!hostOnline} onClick={() => onOpenAddPluginCli(p)} className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3 py-1 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/10">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.accentColor }} />
                  <span>{isEn ? p.labelEn : p.labelZh}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 dark:ring-white/8">
            {pluginCliList.map((eng) => (
              <PluginCliEngineCard key={eng.id} eng={eng} boundCount={countBound(eng.id)} hostOnline={hostOnline} togglingId={togglingId} testSt={itemTestState[eng.id]} onToggleEnabled={onToggleEnabled} onTestItem={onTestItem} onOpenEdit={onOpenEdit} onRequestDelete={onRequestDelete} />
            ))}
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

      <div data-testid="engines-builtin-section">
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('内置本地终端（只读）', 'Built-in Local CLIs (Read-only)')}</div>
        <div className="space-y-2 rounded-2xl bg-[var(--fill-2)] p-3">
          {BUILTIN_ENGINES.map((e) => {
            const backendId = toBackendEngineId(e);
            const info = getEngineInfo(host, e);
            const logged = Boolean(host?.engines[e]?.logged ?? info?.loggedIn);
            const currentModel = host?.engines[e]?.model || info?.model;
            const models = resolveEngineModelOptions(host, e, undefined, currentModel);
            return (
              <div key={e} data-testid={`builtin-engine-card-${backendId}`} className="space-y-1.5 rounded-xl bg-[var(--surface-solid)] px-3 py-2.5 ring-1 ring-black/5 dark:ring-white/8">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <EngineLogo engine={e} size="sm" />
                    <div className="truncate text-xs font-semibold text-[var(--ink)]">{ENGINE_FULL[e]}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
                    <span className={`h-1.5 w-1.5 rounded-full ${logged ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                    <span>{logged ? pick('已登录', 'Signed in') : pick('未登录', 'Signed out')}</span>
                  </div>
                </div>
                <EngineCardModelsStrip
                  engineId={backendId} models={models} currentModel={currentModel} selectable={false} hostOnline={hostOnline}
                  fetchRequest={{ id: backendId, engine: backendId, kind: 'builtin_cli' }} onFlash={onFlash}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
