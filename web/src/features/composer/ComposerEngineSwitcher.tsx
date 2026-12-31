import type { RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronUp, Settings } from 'lucide-react';
import {
  APPLE_SPRING,
  ENGINE_FULL,
  ENGINES,
  getCustomHostEngines,
  getEngineDisplayName,
  getEngineInfo,
  getHostEngineList,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Agent, EngineKey, Host } from '@/types/musedesk';
import { ComposerEngineOptionButton } from './ComposerEngineOptionButton';
import { buildEngineMenuGroups, resolveEngineSwitcherDotColor } from './composerEngineSwitcherHelpers';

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
  const dotColor = resolveEngineSwitcherDotColor(curInfo, a.engine);
  const menuGroups = buildEngineMenuGroups(activeHost, a.engine, customList);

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
              {menuGroups.map((group, idx) => {
                const body = (
                  <>
                    <div className={`${idx > 0 ? 'mt-1.5 ' : ''}px-2 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]`}>
                      {pick(group.titleZh, group.titleEn)}
                    </div>
                    {group.items.map((item) => (
                      <ComposerEngineOptionButton
                        key={item.key}
                        item={item}
                        onSelect={() => {
                          onSwitchEngine(threadId, a.id, item.uiKey);
                          onCloseMenu();
                        }}
                      />
                    ))}
                  </>
                );
                return group.testId ? (
                  <div key={group.id} data-testid={group.testId}>
                    {body}
                  </div>
                ) : (
                  <div key={group.id}>{body}</div>
                );
              })}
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
