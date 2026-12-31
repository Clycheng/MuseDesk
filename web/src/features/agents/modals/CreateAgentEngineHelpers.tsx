import { AlertCircle, Check, Copy, Loader2, Plug, RefreshCw, Terminal } from 'lucide-react';
import { ENGINE_FULL, isClaudeCompatEngine, isEngineReady, isPluginCliEngine, toUIEngineKey } from '@/lib/constants';
import type { EngineInfo, EngineKey, Host } from '@/types/musedesk';

export type EnginePickFn = (zh: string, en: string) => string;

export function renderSimpleEngineAlert(args: {
  host: Host | null; hostOnline: boolean; isIsolatedTenant: boolean; pick: EnginePickFn; onSwitchToGeek?: () => void;
}) {
  const { host, hostOnline, isIsolatedTenant, pick, onSwitchToGeek } = args;
  return (
    <div className="space-y-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-3.5 text-left">
      <div className="flex items-start gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
        <AlertCircle size={14} className="mt-0.5 shrink-0" />
        <span>
          {!host
            ? pick('请先接入你的电脑后再雇佣 AI 员工。', 'Connect your computer before hiring an AI employee.')
            : !hostOnline
              ? pick('你的电脑当前未在线，请先在电脑端启动连接后再雇佣 AI 员工。', 'Your computer is offline. Start MuseDesk on that machine before hiring an AI employee.')
              : isIsolatedTenant
                ? pick('当前独立隔离区尚未分配可用的代理 API 引擎，请联系主机拥有者开启兼容 API 引擎。', 'No proxy API engine is available in this isolated workspace yet. Contact the host owner.')
                : pick('这台电脑尚未就绪可用的 AI 服务，请先完成本机登录或配置可用引擎。', 'No AI service is ready on this computer yet. Sign in locally or configure an engine first.')}
        </span>
      </div>
      {onSwitchToGeek && !isIsolatedTenant && (
        <button
          type="button" onClick={onSwitchToGeek}
          className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--accent)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] dark:text-[#60a5fa] dark:ring-white/10"
        >
          <Terminal size={12} />
          <span>{pick('切换到极客模式查看配置指引', 'Switch to Geek mode for setup guide')}</span>
        </button>
      )}
    </div>
  );
}

export function renderCustomEngineGroup(args: {
  host: Host | null; engine: EngineKey; title: string; list: EngineInfo[]; kind: 'cc' | 'api' | 'cli';
  testId?: string; pick: EnginePickFn; onSelectEngine: (e: EngineKey) => void;
}) {
  const { host, engine, title, list, kind, testId, pick, onSelectEngine } = args;
  if (list.length === 0) return false;
  return (
    <div data-testid={testId} className="mt-2.5">
      <div className="mb-1 text-[11px] font-medium text-[var(--ink-3)]">{title}</div>
      <div className="grid grid-cols-2 gap-1.5">
        {list.map((ce) => {
          const uiKey = toUIEngineKey(ce.engine);
          const ready = isEngineReady(host, ce.engine);
          const active = engine === uiKey;
          return (
            <button
              key={ce.engine} type="button" onClick={() => onSelectEngine(uiKey)}
              className={`flex flex-col items-start rounded-xl px-3 py-2 text-left transition ${active ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]' : 'bg-[var(--fill-2)] hover:bg-[var(--fill)]'}`}
            >
              <div className="flex w-full items-center gap-1.5">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">{ce.displayName || uiKey}</span>
                {kind === 'cc' && <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-700 dark:text-amber-300">CC 直连</span>}
                {kind === 'cli' && (
                  <span className="shrink-0 rounded-full bg-teal-500/14 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]">{pick('本机 CLI', 'CLI')}</span>
                )}
              </div>
              <span className="mt-0.5 w-full truncate font-mono text-[10.5px] text-[var(--ink-2)]">
                {(kind === 'cli' ? ce.command : ce.model) || ce.accountLabel || ce.engine}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function renderIsolatedTenantEngines(args: {
  host: Host | null; engine: EngineKey; apiEngines: EngineInfo[]; isConnecting: boolean;
  probingEngines: boolean; pick: EnginePickFn; onSelectEngine: (e: EngineKey) => void;
}) {
  const { host, engine, apiEngines, isConnecting, probingEngines, pick, onSelectEngine } = args;
  const readyApiEngines = apiEngines.filter((ce) => isEngineReady(host, ce.engine));
  return (
    <div data-testid="create-agent-isolated-engine-section">
      <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
        <span>{pick('主机代理 API 引擎（隔离区专用）', 'Host Proxy API Engines')}</span>
        {(isConnecting || probingEngines) && (
          <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
            <Loader2 size={12} className="animate-spin" />
            {pick('正在同步可用引擎…', 'Syncing engines…')}
          </span>
        )}
      </div>
      {renderCustomEngineGroup({ host, engine, title: pick('可用代理 API', 'Available Proxy APIs'), list: apiEngines, kind: 'api', testId: 'create-agent-tenant-api-group', pick, onSelectEngine })}
      {readyApiEngines.length === 0 ? (
        <div data-testid="tenant-no-api-engine-notice" className="mt-2 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-3 text-xs text-amber-800 dark:text-amber-300">
          {pick('当前主机尚未开放可用的代理 API 引擎，请联系主机拥有者在主机端配置并启用兼容 API 引擎（如 DeepSeek / Kimi / 通义千问 / OpenAI 兼容）。', 'No proxy API engine is enabled on this host yet. Ask the host owner to enable a compatible API engine.')}
        </div>
      ) : (
        <p className="mt-2 text-[11.5px] text-[var(--ink-2)]">
          {pick('独立隔离区仅通过主机代理 API 安全调用，不触碰主机本机 CLI 与个人数据。', 'Isolated workspace uses host proxy APIs only — zero access to host CLIs or data.')}
        </p>
      )}
    </div>
  );
}

export function resolveSelectedEngineDescription(args: {
  hostName: string; selectedIsBuiltin: boolean; selectedDisplayName: string;
  selectedEngineInfo: EngineInfo | undefined; pick: EnginePickFn;
}): string {
  const { hostName, selectedIsBuiltin, selectedDisplayName, selectedEngineInfo, pick } = args;
  const modelZh = selectedEngineInfo?.model ? `（${selectedEngineInfo.model}）` : '';
  const modelEn = selectedEngineInfo?.model ? ` (${selectedEngineInfo.model})` : '';
  if (selectedIsBuiltin) {
    return pick(`运行在 ${hostName}，使用本机已登录的 ${selectedDisplayName}。`, `Runs on ${hostName} using your local ${selectedDisplayName} login.`);
  }
  if (isClaudeCompatEngine(selectedEngineInfo)) {
    return pick(
      `运行在 ${hostName}，以国产 Key 直连原生 Claude Code（${selectedEngineInfo?.model || selectedDisplayName}），完全隔离不污染本机 ~/.claude，享有完整工具/记忆/群聊能力。`,
      `Runs native Claude Code on ${hostName} via ${selectedDisplayName}${modelEn} in an isolated env without touching ~/.claude.`,
    );
  }
  if (isPluginCliEngine(selectedEngineInfo)) {
    return pick(
      `运行在 ${hostName}，调用本机命令行「${selectedEngineInfo?.command || selectedDisplayName}」在工作区执行，自动共享三层记忆、能力名片与群聊接力。`,
      `Runs "${selectedEngineInfo?.command || selectedDisplayName}" locally in the workspace on ${hostName}, sharing 3-layer memory, ability profiles, and group handoff.`,
    );
  }
  if (selectedEngineInfo?.capabilities?.supportsTools === false) {
    return pick(
      `运行在 ${hostName}，使用本机配置的 ${selectedDisplayName}${modelZh}，当前已关闭工作区工具，仅用于流式对话与三层记忆。`,
      `Runs on ${hostName} via local ${selectedDisplayName}${modelEn}. Workspace tools are turned off for this engine (chat and 3-layer memory only).`,
    );
  }
  return pick(
    `运行在 ${hostName}，使用本机配置的 ${selectedDisplayName}${modelZh}，支持工作区文件读写、Skill 按需加载、三层记忆与受控命令执行。`,
    `Runs on ${hostName} via local ${selectedDisplayName}${modelEn}, supporting workspace file tools, on-demand skills, 3-layer memory, and controlled commands.`,
  );
}

export function renderCliLoginGuideCard(args: {
  hostName: string; engine: EngineKey; noneLogged: boolean; useClaudeMirror: boolean;
  setUseClaudeMirror: (v: boolean) => void; installCmd: string; loginCmd: string; copiedCmd: string;
  onCopyCmd: (cmd: string) => void; probingEngines: boolean; pick: EnginePickFn;
  onRefreshEngines?: () => void; onOpenEngines?: () => void;
}) {
  const { hostName, engine, noneLogged, useClaudeMirror, setUseClaudeMirror, installCmd, loginCmd, copiedCmd, onCopyCmd, probingEngines, pick, onRefreshEngines, onOpenEngines } = args;
  return (
    <div className="mt-2.5 space-y-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-3.5 text-left">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
          <Terminal size={13} className="shrink-0" />
          <span>{noneLogged ? pick(`${hostName} 尚未登录任何 AI 终端`, `No AI CLI logged in on ${hostName} yet`) : pick(`${ENGINE_FULL[engine]} 尚未在 ${hostName} 登录`, `${ENGINE_FULL[engine]} is not logged in on ${hostName}`)}</span>
        </div>
      </div>
      <p className="text-[11.5px] leading-relaxed text-[var(--ink-2)]">
        {noneLogged
          ? pick('MuseDesk 直接复用你本机的 AI 终端登录态（绝不代存 API Key）。请在目标电脑终端完成任一引擎登录，再点下方重新检测：', 'MuseDesk reuses your local CLI login (never stores your keys). Sign in to any CLI on that machine, then click Re-check below:')
          : pick('你可以直接切到上方带绿点的已登录引擎，或在目标电脑终端执行下方命令登录：', 'Switch to a green-dot engine above, or sign in on that machine with:')}
      </p>
      <div className="space-y-1.5">
        {engine === 'Claude' && (
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-[var(--ink-2)]">{pick('安装源', 'Registry')}</span>
            <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5 font-semibold">
              <button type="button" onClick={() => setUseClaudeMirror(true)} className={`rounded-full px-2 py-0.5 ${useClaudeMirror ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}>{pick('国内镜像加速', 'China Mirror')}</button>
              <button type="button" onClick={() => setUseClaudeMirror(false)} className={`rounded-full px-2 py-0.5 ${!useClaudeMirror ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'}`}>{pick('官方源', 'Official')}</button>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#12141c] px-3 py-2 text-[11.5px] text-zinc-100">
          <div className="min-w-0 flex-1 truncate font-mono"><span className="mr-1.5 text-zinc-400">1. {pick('如未安装', 'Install')}:</span>{installCmd}</div>
          <button type="button" onClick={() => onCopyCmd(installCmd)} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-semibold text-zinc-200 hover:bg-white/20">
            {copiedCmd === installCmd ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
            {copiedCmd === installCmd ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#12141c] px-3 py-2 text-[11.5px] text-zinc-100">
          <div className="min-w-0 flex-1 truncate font-mono"><span className="mr-1.5 text-emerald-400">2. {pick('登录授权', 'Login')}:</span>{loginCmd}</div>
          <button type="button" onClick={() => onCopyCmd(loginCmd)} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300 hover:bg-emerald-500/30">
            {copiedCmd === loginCmd ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
            {copiedCmd === loginCmd ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        {onRefreshEngines && (
          <button type="button" onClick={() => onRefreshEngines()} className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--surface-solid)] text-xs font-semibold text-[var(--accent)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] dark:text-[#60a5fa] dark:ring-white/10">
            <RefreshCw size={12} className={probingEngines ? 'animate-spin' : ''} />
            {pick('我已登录，立即重新检测状态', 'I’ve logged in — Re-check now')}
          </button>
        )}
        {onOpenEngines && (
          <button type="button" onClick={onOpenEngines} className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]">
            <Plug size={12} />
            <span>{pick('或添加兼容 API / 本机插件 CLI', 'Or add a compatible API or local plugin CLI')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
