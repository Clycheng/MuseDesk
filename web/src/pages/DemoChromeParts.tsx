import { ArrowUp, FileDiff, MoreHorizontal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { DynamicIsland } from '@/components/DynamicIsland';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import type { ShowcaseTabId } from '@/components/landing/showcaseData';
import type { DemoScenarioId } from './demo/demoTypes';
import type { ImeGuardHandle } from '@/lib/imeGuard';
import type { Agent, EngineKey, Host, Thread } from '@/types/musedesk';

type PickFn = (zh: string, en: string) => string;

export interface DemoHeaderBarProps {
  host: Host;
  agents: Agent[];
  activeThread: Thread;
  scenario: ShowcaseTabId | DemoScenarioId;
  flashText: string | null;
  hideLegacyScenarioTabs?: boolean;
  agentById: (id: string) => Agent | undefined;
  onSelectScenario: (next: ShowcaseTabId) => void;
  onSwapEngine: (from: EngineKey, to: EngineKey) => void;
  onOpenDiff: () => void;
  onOpenSettings: () => void;
  t: (key: string) => string;
  pick: PickFn;
}

export function DemoHeaderBar({
  host,
  agents,
  activeThread,
  scenario,
  flashText,
  hideLegacyScenarioTabs = false,
  agentById,
  onSelectScenario,
  onSwapEngine,
  onOpenDiff,
  onOpenSettings,
  t,
  pick,
}: DemoHeaderBarProps) {
  const dmAgent = activeThread.type === 'dm' ? agentById(activeThread.agentId) : undefined;
  const tabCls = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-semibold transition ${
      active ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
    }`;
  const mobTabCls = (active: boolean) =>
    `min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold sm:min-h-0 sm:py-1 ${
      active ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
    }`;

  return (
    <>
      <header className="relative z-30 flex h-16 shrink-0 items-center gap-2 border-b border-[var(--sep)] bg-[var(--surface)] px-3 backdrop-blur-2xl sm:gap-3 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="shrink-0">
            {activeThread.type === 'group' ? (
              <GroupAvatar
                threadId={activeThread.id}
                members={activeThread.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                fallbackName={activeThread.name}
                size={34}
              />
            ) : (
              <AgentAvatar name={dmAgent?.name || 'A'} grad={dmAgent?.grad || 0} size={34} />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold">
              {activeThread.type === 'group' ? activeThread.name : dmAgent?.name}
            </div>
            <div className="hidden truncate text-xs text-[var(--ink-2)] sm:block">
              {activeThread.type === 'group'
                ? pick(`${activeThread.members.length} 位成员 · 独立空间协作`, `${activeThread.members.length} members · isolated workspace`)
                : `${dmAgent?.role} · ${dmAgent?.engine}`}
            </div>
          </div>
        </div>

        {!hideLegacyScenarioTabs && (
          <div role="tablist" aria-label={pick('切换体验场景', 'Switch demo scenario')} className="hidden items-center gap-1 rounded-full bg-[var(--fill-2)] p-0.5 lg:inline-flex">
            <button type="button" role="tab" aria-selected={scenario === 'business'} data-track="cta_showcase_tab_a" onClick={() => onSelectScenario('business')} className={tabCls(scenario === 'business')}>
              {pick('商业决策与内容组', 'Business & Content')}
            </button>
            <button type="button" role="tab" aria-selected={scenario === 'engineering'} data-track="cta_showcase_tab_b" onClick={() => onSelectScenario('engineering')} className={tabCls(scenario === 'engineering')}>
              {pick('研发交付示例', 'Engineering Example')}
            </button>
          </div>
        )}

        <div className="hidden shrink-0 md:block">
          <DynamicIsland authenticated host={host} agents={agents} flashText={flashText} onSwapEngine={onSwapEngine} />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden shrink-0 sm:block">
            <LanguageSwitcher iconOnly />
          </div>
          <Link to="/app" className="inline-flex h-11 shrink-0 items-center rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold whitespace-nowrap text-white shadow-sm sm:h-8 sm:px-3">
            {t('nav.openApp')}
          </Link>
          <button type="button" onClick={onOpenDiff} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold whitespace-nowrap sm:h-8 sm:px-2 xl:px-2.5" aria-label={pick('产出文件', 'Files')}>
            <FileDiff size={14} className="shrink-0 text-[#34c759]" />
            <span className="hidden xl:inline">{pick('产出文件', 'Files')}</span>
            <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold text-white">
              {activeThread.changes}
            </span>
          </button>
          <button type="button" onClick={onOpenSettings} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap sm:h-8 sm:w-8" aria-label={pick('详情', 'Details')}>
            <MoreHorizontal size={16} />
          </button>
        </div>
      </header>

      {!hideLegacyScenarioTabs && (
        <div className="flex items-center justify-center gap-1.5 border-b border-[var(--sep)] bg-[var(--surface)] px-3 py-2 lg:hidden">
          <button type="button" onClick={() => onSelectScenario('business')} className={mobTabCls(scenario === 'business')}>
            {pick('商业决策与内容组', 'Business & Content')}
          </button>
          <button type="button" onClick={() => onSelectScenario('engineering')} className={mobTabCls(scenario === 'engineering')}>
            {pick('研发交付示例', 'Engineering Example')}
          </button>
        </div>
      )}
    </>
  );
}

export interface DemoComposerBarProps {
  input: string;
  onChangeInput: (val: string) => void;
  onSend: () => void;
  keyboardOpen: boolean;
  ime: ImeGuardHandle;
  pick: PickFn;
}

export function DemoComposerBar({
  input,
  onChangeInput,
  onSend,
  keyboardOpen,
  ime,
  pick,
}: DemoComposerBarProps) {
  return (
    <div className={`shrink-0 border-t border-[var(--sep)] bg-[var(--bg)]/95 px-3 pt-2 pb-3 backdrop-blur-xl sm:px-4 ${keyboardOpen ? '' : 'safe-pb'}`}>
      <div className="mx-auto flex w-full max-w-[780px] items-end gap-2 rounded-[26px] border border-[var(--sep)] bg-[var(--elevated)] p-2 shadow-xl backdrop-blur-2xl">
        <textarea
          rows={1}
          value={input}
          onChange={(e) => onChangeInput(e.target.value)}
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              if (ime.shouldSuppressConfirmKey(e)) return;
              e.preventDefault();
              onSend();
            }
          }}
          placeholder={pick('发一条派活消息试试效果…', 'Send a demo task to try it out…')}
          className="max-h-36 min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-[16px] outline-none sm:py-1.5 sm:text-[15px]"
        />
        <button
          type="button"
          onClick={onSend}
          className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full sm:h-8.5 sm:w-8.5 ${
            input.trim() ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-3)]'
          }`}
          aria-label={pick('发送', 'Send')}
        >
          <ArrowUp size={17} />
        </button>
      </div>
    </div>
  );
}
