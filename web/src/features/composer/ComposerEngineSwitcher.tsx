import type { RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronUp, Settings } from 'lucide-react';
import {
  APPLE_SPRING,
  BUILTIN_ENGINES,
  ENGINE_FULL,
  ENGINE_HEX,
  ENGINES,
  getCustomHostEngines,
  getEngineDisplayName,
  getEngineInfo,
  getHostEngineList,
  isApiEngine,
  isClaudeCompatEngine,
  isEngineReady,
  isPluginCliEngine,
  toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Agent, EngineKey, Host } from '@/types/musedesk';

export interface ComposerEngineSwitcherProps {
  activeHost: Host;
  agent: Agent;
  threadId: string;
  menuOpen: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onSwitchEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  onOpenEnginesModal: () => void;
}

export function ComposerEngineSwitcher({
  activeHost,
  agent: a,
  threadId,
  menuOpen,
  menuRef,
  onToggleMenu,
  onCloseMenu,
  onSwitchEngine,
  onOpenEnginesModal,
}: ComposerEngineSwitcherProps) {
  const { pick } = useT();
  const hostEngineList = getHostEngineList(activeHost);
  const customList = getCustomHostEngines(activeHost);

  if (hostEngineList.length <= 3) {
    return (
      <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5">
        {ENGINES.map((eng) => {
          const active = a.engine === eng;
          const logged = Boolean(activeHost.engines[eng]?.logged);
          return (
            <button
              key={eng}
              type="button"
              disabled={!logged && !active}
              onClick={() => onSwitchEngine(threadId, a.id, eng)}
              title={logged ? `切换到 ${ENGINE_FULL[eng]} 接力续聊` : `${ENGINE_FULL[eng]} 尚未登录`}
              className={`relative rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                active
                  ? 'text-[var(--ink)]'
                  : logged
                    ? 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    : 'cursor-not-allowed text-[var(--ink-3)] opacity-50'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="composer-engine-pill"
                  transition={APPLE_SPRING}
                  className="absolute inset-0 rounded-full bg-[var(--surface-solid)] shadow-xs"
                />
              )}
              <span className="relative z-10">{eng}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const curInfo = getEngineInfo(activeHost, a.engine);
  const curLabel = getEngineDisplayName(activeHost, a.engine);
  const dotColor = curInfo?.accentColor || ENGINE_HEX[curInfo?.provider || ''] || ENGINE_HEX[a.engine] || '#0284c7';
  const claudeCompatList = customList.filter((ce) => isClaudeCompatEngine(ce));
  const apiList = customList.filter((ce) => isApiEngine(ce));
  const pluginCliList = customList.filter((ce) => isPluginCliEngine(ce));

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        data-testid="composer-engine-trigger"
        aria-expanded={menuOpen}
        onClick={onToggleMenu}
        className="inline-flex h-8 max-w-[128px] items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] sm:max-w-[144px]"
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
        <span className="truncate">{curLabel}</span>
        <ChevronUp size={13} className={`shrink-0 text-[var(--ink-3)] transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
      </button>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            data-testid="composer-engine-popover"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="absolute right-0 bottom-full z-50 mb-2 w-[248px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl sm:right-auto sm:left-0"
          >
            <div className="border-b border-[var(--sep)] px-3 py-2 text-[11px] font-semibold text-[var(--ink-2)]">
              {pick('切换当前助手引擎（保留全部上下文）', 'Switch assistant engine (keeps full context)')}
            </div>
            <div className="max-h-[280px] overflow-y-auto p-1.5">
              <div className="px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">{pick('本地终端', 'Local CLIs')}</div>
              {BUILTIN_ENGINES.map((eng) => {
                const active = a.engine === eng;
                const ready = isEngineReady(activeHost, eng);
                return (
                  <button
                    key={eng}
                    type="button"
                    disabled={!ready && !active}
                    onClick={() => {
                      onSwitchEngine(threadId, a.id, eng);
                      onCloseMenu();
                    }}
                    className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                      active
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                        : ready
                          ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                          : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                    <span className="min-w-0 flex-1 truncate">
                      {eng}
                      {!ready && <span className="ml-1 text-[10.5px] font-normal">（{pick('未登录', 'Signed out')}）</span>}
                    </span>
                    {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                  </button>
                );
              })}

              {claudeCompatList.length > 0 && (
                <div data-testid="composer-engine-claude-compat-group">
                  <div className="mt-1.5 px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                    {pick('国产 Key · CC 直连', 'Direct Key · CC')}
                  </div>
                  {claudeCompatList.map((ce) => {
                    const uiKey = toUIEngineKey(ce.engine);
                    const active = a.engine === uiKey;
                    const ready = isEngineReady(activeHost, ce.engine);
                    return (
                      <button
                        key={ce.engine}
                        type="button"
                        disabled={!ready && !active}
                        onClick={() => {
                          onSwitchEngine(threadId, a.id, uiKey);
                          onCloseMenu();
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                          active
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                            : ready
                              ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                              : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                        <span className="truncate font-medium">{ce.displayName || uiKey}</span>
                        <span className="ml-auto shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-700 dark:text-amber-300">
                          CC 直连
                        </span>
                        {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {apiList.length > 0 && (
                <>
                  <div className="mt-1.5 px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                    {pick('兼容 API', 'Compatible APIs')}
                  </div>
                  {apiList.map((ce) => {
                    const uiKey = toUIEngineKey(ce.engine);
                    const active = a.engine === uiKey;
                    const ready = isEngineReady(activeHost, ce.engine);
                    return (
                      <button
                        key={ce.engine}
                        type="button"
                        disabled={!ready && !active}
                        onClick={() => {
                          onSwitchEngine(threadId, a.id, uiKey);
                          onCloseMenu();
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                          active
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                            : ready
                              ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                              : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                        <span className="truncate font-medium">{ce.displayName || uiKey}</span>
                        {ce.model && (
                          <span className="ml-auto max-w-[96px] truncate font-mono text-[10px] text-[var(--ink-2)]">{ce.model}</span>
                        )}
                        {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}

              {pluginCliList.length > 0 && (
                <div data-testid="composer-engine-plugin-cli-group">
                  <div className="mt-1.5 px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
                    {pick('本机插件 CLI', 'Plugin CLIs')}
                  </div>
                  {pluginCliList.map((ce) => {
                    const uiKey = toUIEngineKey(ce.engine);
                    const active = a.engine === uiKey;
                    const ready = isEngineReady(activeHost, ce.engine);
                    return (
                      <button
                        key={ce.engine}
                        type="button"
                        disabled={!ready && !active}
                        onClick={() => {
                          onSwitchEngine(threadId, a.id, uiKey);
                          onCloseMenu();
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                          active
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
                            : ready
                              ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
                              : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                        <span className="truncate font-medium">{ce.displayName || uiKey}</span>
                        <span className="ml-auto max-w-[96px] truncate font-mono text-[10px] text-[#0f766e] dark:text-[#5eead4]">
                          {ce.command || 'CLI'}
                        </span>
                        {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="border-t border-[var(--sep)] p-1.5">
              <button
                type="button"
                onClick={() => {
                  onCloseMenu();
                  onOpenEnginesModal();
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--fill)] dark:text-[#60a5fa]"
              >
                <Settings size={13} />
                <span>{pick('管理模型与引擎…', 'Manage models & engines…')}</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
