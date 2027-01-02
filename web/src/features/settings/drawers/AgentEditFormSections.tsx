import type { ReactNode } from 'react';
import { Lock, Shield, Zap } from 'lucide-react';
import { resolveEngineModelOptions } from '@/features/engines/engineModelHelpers';
import { EngineModelPicker } from '@/features/engines/EngineModelPicker';
import { isGeneralWorkspacePath } from '@/features/settings/drawers/settingsDrawerHelpers';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import {
  getCustomApiEngines,
  getEngineInfo,
  getHostEngineList,
  isBuiltinEngine,
  isClaudeCompatEngine,
  isEngineReady,
  isPluginCliEngine,
  toBackendEngineId,
  toUIEngineKey,
} from '@/lib/constants';
import { fetchEngineModelsAction } from '@/stores/slices/engineModelsAction';
import type { EngineKey, Host, WorkspaceInfo } from '@/types/musedesk';

type PickFn = (zh: string, en: string) => string;

export interface AgentEditEngineSectionArgs {
  host: Host;
  engineInput: EngineKey;
  setEngineInput: (v: EngineKey) => void;
  modelInput?: string;
  setModelInput?: (v: string) => void;
  pick: PickFn;
}

export function renderAgentEditEngineSection({
  host,
  engineInput,
  setEngineInput,
  modelInput = '',
  setModelInput,
  pick,
}: AgentEditEngineSectionArgs): ReactNode {
  const isIsolatedTenant = isIsolatedTenantHost(host);
  const allEngines = isIsolatedTenant ? getCustomApiEngines(host) : getHostEngineList(host);
  const useTwoCol = allEngines.length >= 4;
  const selectedInfo = getEngineInfo(host, engineInput);

  return (
    <div>
      <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
        {isIsolatedTenant ? pick('主机代理 API 引擎', 'Host Proxy API Engine') : pick('AI 引擎', 'AI Engine')}
      </label>
      {allEngines.length === 0 && isIsolatedTenant ? (
        <div data-testid="agent-edit-no-api-engine-notice" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {pick('当前独立隔离区尚未分配可用的代理 API 引擎，请联系主机拥有者开启兼容 API 引擎。', 'No proxy API engine is enabled for this isolated workspace yet. Contact the host owner.')}
        </div>
      ) : (
        <div data-testid="agent-edit-engine-list" className={`grid ${useTwoCol ? 'grid-cols-2' : 'grid-cols-3'} gap-1 rounded-xl bg-[var(--surface-solid)] p-1`}>
          {allEngines.map((info) => {
            const uiKey = toUIEngineKey(info.engine);
            const ready = isEngineReady(host, info.engine);
            const isCustom = !isBuiltinEngine(info.engine);
            const selected = engineInput === uiKey;
            const badgeCls = selected
              ? 'bg-white/20 text-white'
              : isClaudeCompatEngine(info)
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : isPluginCliEngine(info)
                  ? 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]'
                  : 'bg-[var(--fill)] text-[var(--ink-2)]';
            return (
              <button
                key={info.engine}
                type="button"
                data-testid={`agent-edit-engine-${info.engine}`}
                onClick={() => setEngineInput(uiKey)}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
                  selected ? 'bg-[var(--accent)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? (selected ? 'bg-emerald-200' : 'bg-[#34c759]') : 'bg-[var(--ink-3)]'}`} />
                <span className="truncate">{info.displayName || uiKey}</span>
                {isCustom && (
                  <span className={`shrink-0 rounded px-1 text-[9.5px] font-bold ${badgeCls}`}>
                    {isClaudeCompatEngine(info) ? 'CC 直连' : isPluginCliEngine(info) ? 'CLI' : 'API'}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {setModelInput && !isPluginCliEngine(selectedInfo) && (
        <div className="mt-2">
          <EngineModelPicker
            value={modelInput}
            onChange={setModelInput}
            options={resolveEngineModelOptions(host, engineInput, undefined, modelInput)}
            defaultModelHint={selectedInfo?.model}
            allowEmptyDefault
            hostOnline={host.status === 'online'}
            compact
            testIdPrefix="agent-edit-model"
            onFetchModels={() => {
              const bid = toBackendEngineId(engineInput);
              return fetchEngineModelsAction({ id: bid, engine: bid });
            }}
          />
        </div>
      )}
      <p className="mt-1 text-[11px] text-[var(--ink-3)]">
        {pick('切换引擎或模型后，之前的上下文和当前代码目录都会完整保留。', 'Switching engines or models preserves all conversation context and workspace.')}
      </p>
    </div>
  );
}

export interface AgentEditPermissionSectionArgs {
  host: Host;
  engineInput: EngineKey;
  permInput: 'auto' | 'ask' | 'readonly';
  setPermInput: (v: 'auto' | 'ask' | 'readonly') => void;
  pick: PickFn;
}

export function renderAgentEditPermissionSection({
  host,
  engineInput,
  permInput,
  setPermInput,
  pick,
}: AgentEditPermissionSectionArgs): ReactNode {
  const engineInfo = getEngineInfo(host, engineInput);
  const btnCls = (active: boolean) =>
    `inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-semibold transition sm:text-xs ${
      active ? 'bg-[var(--accent)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
    }`;
  const hint = isPluginCliEngine(engineInfo)
    ? pick('本机插件 CLI 按所配命令参数在工作区运行，不经过 MuseDesk 工具审批弹窗；运行中可随时点击中断回收进程。', 'Plugin CLIs run in the workspace using their configured args without MuseDesk tool approval cards. Cancel anytime to stop the process tree.')
    : engineInfo?.capabilities?.supportsTools === false
      ? pick('当前引擎已关闭工作区工具，仅用于纯对话协作；重新开启工具后将按此处权限生效。', 'Workspace tools are turned off for this engine (chat only). This mode applies once tools are re-enabled.')
      : permInput === 'auto'
        ? pick('自动执行：在工作区安全范围内直接读写文件与运行命令（敏感路径始终拦截）。', 'Auto: reads/writes workspace files and runs commands automatically within safety guards.')
        : permInput === 'ask'
          ? pick('手动审批：查阅文件、Skill 与记忆自动执行，写入文件或运行命令前会弹出确认卡片。', 'Ask: read-only tools run automatically; file writes and commands prompt for your approval.')
          : pick('只读模式：仅允许查阅文件、检索记忆与加载 Skill，直接禁止写入文件与执行命令。', 'Read-only: allows reading files, memory, and skills only; blocks file writes and commands.');

  return (
    <div>
      <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('执行权限', 'Execution Mode')}</label>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-solid)] p-1">
        <button type="button" onClick={() => setPermInput('auto')} className={btnCls(permInput === 'auto')}>
          <Zap size={12} className={`shrink-0 ${permInput === 'auto' ? 'text-amber-200' : 'text-amber-500'}`} />
          <span className="truncate">{pick('自动执行', 'Auto')}</span>
        </button>
        <button type="button" onClick={() => setPermInput('ask')} className={btnCls(permInput === 'ask')}>
          <Shield size={12} className={`shrink-0 ${permInput === 'ask' ? 'text-white' : 'text-[var(--accent)]'}`} />
          <span className="truncate">{pick('手动审批', 'Ask')}</span>
        </button>
        <button type="button" onClick={() => setPermInput('readonly')} className={btnCls(permInput === 'readonly')}>
          <Lock size={12} className={`shrink-0 ${permInput === 'readonly' ? 'text-emerald-200' : 'text-emerald-600 dark:text-emerald-400'}`} />
          <span className="truncate">{pick('只读', 'Read-only')}</span>
        </button>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">{hint}</p>
    </div>
  );
}

export interface AgentEditWorkspaceSectionArgs {
  host: Host;
  wsInput: string;
  setWsInput: (v: string) => void;
  realWorkspaces: WorkspaceInfo[];
  pick: PickFn;
}

export function renderAgentEditWorkspaceSection({
  host,
  wsInput,
  setWsInput,
  realWorkspaces,
  pick,
}: AgentEditWorkspaceSectionArgs): ReactNode {
  const isIsolatedTenant = isIsolatedTenantHost(host);
  const chipCls = (active: boolean) =>
    `rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
      active ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
    }`;

  return (
    <div>
      <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</label>
      <div className="mb-1.5 flex flex-wrap gap-1">
        <button type="button" onClick={() => setWsInput('__general__')} className={chipCls(isGeneralWorkspacePath(wsInput))}>
          {pick('不绑定项目（通用）', 'General (Unbound)')}
        </button>
        {realWorkspaces.slice(0, 6).map((w) => (
          <button key={w.id} type="button" onClick={() => setWsInput(w.rootPath)} className={chipCls(wsInput === w.rootPath)}>
            {w.name}
          </button>
        ))}
      </div>
      {!isIsolatedTenant && (
        <input
          data-testid="agent-edit-ws-path-input"
          value={wsInput === '__general__' ? '' : wsInput}
          onChange={(e) => setWsInput(e.target.value)}
          placeholder={pick('留空为通用目录，或输入项目绝对路径…', 'Leave blank for general workspace, or enter folder path…')}
          className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] px-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
        />
      )}
    </div>
  );
}
