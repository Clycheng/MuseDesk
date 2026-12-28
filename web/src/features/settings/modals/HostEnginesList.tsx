import { Check, Plug } from 'lucide-react';
import {
  BUILTIN_ENGINES,
  ENGINE_FULL,
  getCustomHostEngines,
  isClaudeCompatEngine,
  isEngineReady,
  isPluginCliEngine,
  toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { EngineLogo } from '@/components/Avatar';
import type { Host } from '@/types/musedesk';

export function HostEnginesList({
  host,
  onClose,
  onOpenEngines,
}: {
  host: Host;
  onClose: () => void;
  onOpenEngines?: () => void;
}) {
  const { pick } = useT();
  const customEngines = getCustomHostEngines(host);

  return (
    <div className="mt-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engines')}</span>
        {onOpenEngines && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenEngines();
            }}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]"
          >
            <Plug size={12} />
            <span>{pick('管理引擎', 'Manage Engines')}</span>
          </button>
        )}
      </div>
      <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
        {BUILTIN_ENGINES.map((e) => {
          const en = host.engines[e];
          const hint =
            e === 'Claude'
              ? pick('在本机终端执行 claude auth login 登录', 'Run `claude auth login` on this host')
              : e === 'Codex'
                ? pick('在本机终端执行 codex login 登录', 'Run `codex login` on this host')
                : pick('在 Antigravity 应用中登录账号', 'Sign in inside the Antigravity app');
          return (
            <div key={e} className="flex items-center gap-3 px-4 py-3">
              <EngineLogo engine={e} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{ENGINE_FULL[e]}</div>
                <div className="truncate text-xs text-[var(--ink-2)]">
                  {en?.logged ? en.account || pick('已登录', 'Signed in') : hint}
                </div>
              </div>
              {en?.logged ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                  <Check size={14} strokeWidth={2.8} /> {pick('已登录', 'Signed in')}
                </span>
              ) : (
                <span className="text-xs text-[var(--ink-3)]">{pick('未登录', 'Signed out')}</span>
              )}
            </div>
          );
        })}
        {customEngines.map((ce) => {
          const ready = isEngineReady(host, ce.engine);
          const uiKey = toUIEngineKey(ce.engine);
          const isCli = isPluginCliEngine(ce);
          const isCc = isClaudeCompatEngine(ce);
          const subtitle = isCli
            ? `${ce.command || ce.accountLabel || ce.engine}${ce.version ? ` · ${ce.version}` : ''}`
            : isCc
              ? `${ce.model || ce.accountLabel || ce.engine}${ce.version ? ` · ${ce.version}` : ''}`
              : ce.model || ce.accountLabel || ce.engine;
          return (
            <div key={ce.engine} className="flex items-center gap-3 px-4 py-3">
              <EngineLogo engine={uiKey} provider={ce.provider} kind={ce.kind} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-semibold">{ce.displayName || uiKey}</span>
                  {isCc ? (
                    <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                      CC 直连
                    </span>
                  ) : isCli ? (
                    <span className="rounded-full bg-teal-500/14 px-1.5 py-0.5 text-[10px] font-semibold text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]">
                      {pick('本机 CLI', 'CLI')}
                    </span>
                  ) : (
                    <span className="rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
                      API
                    </span>
                  )}
                </div>
                <div className="truncate font-mono text-xs text-[var(--ink-2)]">{subtitle}</div>
              </div>
              {ready ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                  <Check size={14} strokeWidth={2.8} /> {pick('就绪', 'Ready')}
                </span>
              ) : (
                <span className="text-xs text-[var(--ink-2)]">
                  {ce.enabled === false
                    ? pick('已停用', 'Disabled')
                    : isCc && ce.installed === false
                      ? pick('未安装 claude', 'claude not installed')
                      : isCli && ce.installed === false
                        ? pick('未找到命令', 'Command not found')
                        : pick('未就绪', 'Unavailable')}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-[var(--ink-2)]">
        {pick(
          '登录态、API Key、环境变量与源码仅保存在本机，服务端拿不到你的任何账号凭证。',
          'Logins, API keys, env vars, and source code stay strictly on your local computer.',
        )}
      </p>
    </div>
  );
}
