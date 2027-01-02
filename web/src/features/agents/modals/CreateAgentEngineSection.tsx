import { useState } from 'react';
import { Loader2, Plug } from 'lucide-react';
import {
  BUILTIN_ENGINES,
  getCustomApiEngines,
  getCustomClaudeCompatEngines,
  getCustomHostEngines,
  getCustomPluginCliEngines,
  getEngineDisplayName,
  getEngineInfo,
  getFirstReadyEngine,
  isBuiltinEngine,
  isEngineReady,
  isPluginCliEngine,
  toBackendEngineId,
} from '@/lib/constants';
import { buildClaudeInstallCommand } from '@/features/engines/claudeInstallCmd';
import { resolveEngineModelOptions } from '@/features/engines/engineModelHelpers';
import { EngineModelPicker } from '@/features/engines/EngineModelPicker';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import { fetchEngineModelsAction } from '@/stores/slices/engineModelsAction';
import type { EngineKey, Host } from '@/types/musedesk';
import {
  renderCliLoginGuideCard,
  renderCustomEngineGroup,
  renderIsolatedTenantEngines,
  renderSimpleEngineAlert,
  resolveSelectedEngineDescription,
} from './CreateAgentEngineHelpers';

export function CreateAgentEngineSection({
  host,
  isSimple,
  engine,
  resolvedEngine,
  logged,
  isConnecting,
  hostOnline,
  probingEngines,
  model = '',
  onChangeModel,
  onSelectEngine,
  onSwitchToGeek,
  onOpenEngines,
  onRefreshEngines,
}: {
  host: Host | null;
  isSimple: boolean;
  engine: EngineKey;
  resolvedEngine: EngineKey;
  logged: boolean;
  isConnecting: boolean;
  hostOnline: boolean;
  probingEngines: boolean;
  wsStatus?: WsConnectionStatus;
  model?: string;
  onChangeModel?: (m: string) => void;
  onSelectEngine: (e: EngineKey) => void;
  onSwitchToGeek?: () => void;
  onOpenEngines?: () => void;
  onRefreshEngines?: () => void;
}) {
  const { pick } = useT();
  const [copiedCmd, setCopiedCmd] = useState('');
  const [useClaudeMirror, setUseClaudeMirror] = useState(true);
  const isIsolatedTenant = isIsolatedTenantHost(host);

  if (isSimple) {
    if (host && (isConnecting || probingEngines || (hostOnline && logged))) return null;
    return renderSimpleEngineAlert({ host, hostOnline, isIsolatedTenant, pick, onSwitchToGeek });
  }

  const customEngines = getCustomHostEngines(host);
  const claudeCompatEngines = getCustomClaudeCompatEngines(host);
  const apiEngines = getCustomApiEngines(host);
  const pluginCliEngines = getCustomPluginCliEngines(host);
  const selectedEngineInfo = getEngineInfo(host, resolvedEngine);
  const selectedIsBuiltin = isBuiltinEngine(resolvedEngine);
  const selectedDisplayName = getEngineDisplayName(host, resolvedEngine, selectedIsBuiltin);

  if (isIsolatedTenant) {
    return renderIsolatedTenantEngines({
      host, engine, apiEngines, isConnecting, probingEngines, pick, onSelectEngine,
    });
  }

  const noneLogged = host ? getFirstReadyEngine(host) === null : true;
  const installCmd =
    engine === 'Claude'
      ? buildClaudeInstallCommand(useClaudeMirror)
      : engine === 'Codex'
        ? 'npm install -g @openai/codex'
        : 'brew install --cask antigravity';
  const loginCmd = engine === 'Claude' ? 'claude login' : engine === 'Codex' ? 'codex login' : 'agy auth login';
  const copyCmd = (cmd: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedCmd(cmd);
    window.setTimeout(() => setCopiedCmd(''), 1600);
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
        <span>{pick('AI 引擎', 'AI Engine')}</span>
        <div className="flex items-center gap-2">
          {(isConnecting || probingEngines) && (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
              <Loader2 size={12} className="animate-spin" />
              {isConnecting ? pick('正在连接主机…', 'Connecting to host…') : pick('正在检测可用引擎…', 'Probing local engines…')}
            </span>
          )}
          {onOpenEngines && customEngines.length > 0 && (
            <button
              type="button" onClick={onOpenEngines}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] transition hover:bg-[var(--fill-strong)] dark:text-[#60a5fa]"
            >
              <Plug size={11} />
              <span>{pick('管理引擎', 'Manage Engines')}</span>
            </button>
          )}
        </div>
      </div>

      {customEngines.length > 0 && (
        <div className="mb-1 text-[11px] font-medium text-[var(--ink-3)]">{pick('内置终端', 'Built-in CLIs')}</div>
      )}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--fill)] p-1">
        {BUILTIN_ENGINES.map((e) => {
          const eLogged = isEngineReady(host, e);
          return (
            <button
              key={e} type="button" onClick={() => onSelectEngine(e)}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition ${
                engine === e ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${eLogged ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
              {e}
            </button>
          );
        })}
      </div>

      {renderCustomEngineGroup({ host, engine, title: pick('国产 Key · CC 直连', 'Direct Key · CC'), list: claudeCompatEngines, kind: 'cc', testId: 'create-agent-claude-compat-group', pick, onSelectEngine })}
      {renderCustomEngineGroup({ host, engine, title: pick('兼容 API', 'Compatible APIs'), list: apiEngines, kind: 'api', pick, onSelectEngine })}
      {renderCustomEngineGroup({ host, engine, title: pick('本机插件 CLI', 'Plugin CLIs'), list: pluginCliEngines, kind: 'cli', testId: 'create-agent-plugin-cli-group', pick, onSelectEngine })}

      {!host ? (
        <p className="mt-2 text-xs text-red-500">{pick('请先接入主机。', 'Please connect a host first.')}</p>
      ) : isConnecting ? (
        <p className="mt-2 text-xs text-[var(--ink-2)]">{pick(`正在建立与 ${host.name} 的加密通道，请稍候…`, `Connecting securely to ${host.name}…`)}</p>
      ) : probingEngines ? (
        <p className="mt-2 text-xs text-[var(--ink-2)]">{pick(`正在实时检测 ${host.name} 上三个终端的登录状态…`, `Detecting local CLI logins on ${host.name}…`)}</p>
      ) : !hostOnline ? (
        <p className="mt-2 text-xs text-red-500">{pick(`${host.name} 当前离线，请先在本机启动 musedesk-node start。`, `${host.name} is offline. Run musedesk-node start on that machine.`)}</p>
      ) : logged ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-[var(--ink-2)]">
            {resolveSelectedEngineDescription({ hostName: host.name, selectedIsBuiltin, selectedDisplayName, selectedEngineInfo, pick })}
          </p>
          {onChangeModel && !isPluginCliEngine(selectedEngineInfo) && (
            <EngineModelPicker
              value={model}
              onChange={onChangeModel}
              options={resolveEngineModelOptions(host, resolvedEngine, undefined, model)}
              defaultModelHint={selectedEngineInfo?.model}
              allowEmptyDefault
              hostOnline={hostOnline}
              compact
              testIdPrefix="create-agent-model"
              onFetchModels={() => {
                const bid = toBackendEngineId(resolvedEngine);
                return fetchEngineModelsAction({ id: bid, engine: bid });
              }}
            />
          )}
        </div>
      ) : !selectedIsBuiltin ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-3 text-left text-xs text-amber-800 dark:text-amber-300">
          <span>
            {pick(`「${selectedDisplayName}」当前已停用、未找到本机命令或缺少环境变量，请先在引擎管理中检查。`, `"${selectedDisplayName}" is disabled, missing its command, or missing an env var. Check engine settings first.`)}
          </span>
          {onOpenEngines && (
            <button type="button" onClick={onOpenEngines} className="shrink-0 rounded-full bg-[var(--surface-solid)] px-3 py-1 font-semibold text-[var(--accent)] ring-1 ring-black/6 dark:text-[#60a5fa] dark:ring-white/10">
              {pick('管理引擎', 'Manage')}
            </button>
          )}
        </div>
      ) : renderCliLoginGuideCard({
        hostName: host.name, engine, noneLogged, useClaudeMirror, setUseClaudeMirror,
        installCmd, loginCmd, copiedCmd, onCopyCmd: copyCmd, probingEngines, pick,
        onRefreshEngines, onOpenEngines,
      })}
    </div>
  );
}
