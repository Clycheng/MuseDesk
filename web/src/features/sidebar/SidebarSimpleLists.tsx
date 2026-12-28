import { motion } from 'framer-motion';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { SidebarFilterMode, ThreadAttentionInfo } from '@musedesk/core';
import type { Agent, Thread } from '@/types/musedesk';
import {
  AttentionPrefix,
  QuickMarkReadButton,
  SidebarAttentionFilter,
  SidebarNeedsMeEmpty,
  UnreadBadge,
  type ScopedNeedsMeStats,
} from '@/features/sidebar/SidebarAttentionControls';
import { SidebarSimpleTeamTab } from '@/features/sidebar/SidebarSimpleTeamTab';

export type SimpleMixedChatEntry =
  | { kind: 'group'; thread: Thread; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number }
  | { kind: 'dm'; thread: Thread; agent: Agent; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number };

export interface SidebarSimpleListsProps {
  simpleTab: 'chats' | 'team';
  sidebarFilter: SidebarFilterMode;
  scopedNeedsMeStats: ScopedNeedsMeStats;
  simpleMixedChats: SimpleMixedChatEntry[];
  hostGroups: Thread[];
  filteredAgents: Agent[];
  activeThreadId: string | null;
  search: string;
  enabledSkillsCount: number;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  lastText: (t?: Thread) => string;
  dmPreviewText: (t?: Thread) => string;
  formatShortTime: (ts: number) => string;
  onSelectThread: (threadId: string) => void;
  onSetSimpleTab: (tab: 'chats' | 'team') => void;
  onCloseSidebar: () => void;
  onChangeFilter: (mode: SidebarFilterMode) => void;
  onMarkThreadRead: (threadId: string) => void;
  onMarkThreadsRead: (threadIds: string[]) => number;
  onFlash: (msg: string) => void;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenSkillsModal: () => void;
  onOpenAgentProfile: (dmThreadId: string) => void;
}

export function SidebarSimpleLists({
  simpleTab,
  sidebarFilter,
  scopedNeedsMeStats,
  simpleMixedChats,
  hostGroups,
  filteredAgents,
  activeThreadId,
  search,
  enabledSkillsCount,
  agentById,
  dmOf,
  lastText,
  dmPreviewText,
  formatShortTime,
  onSelectThread,
  onSetSimpleTab,
  onCloseSidebar,
  onChangeFilter,
  onMarkThreadRead,
  onMarkThreadsRead,
  onFlash,
  onOpenHireFlow,
  onOpenGroupModal,
  onOpenSkillsModal,
  onOpenAgentProfile,
}: SidebarSimpleListsProps) {
  const { pick } = useT();

  if (simpleTab === 'chats') {
    return (
      <div data-testid="simple-chats-list" className="space-y-0.5 pt-1">
        <SidebarAttentionFilter
          sidebarFilter={sidebarFilter}
          scopedNeedsMeStats={scopedNeedsMeStats}
          onChangeFilter={onChangeFilter}
          onMarkThreadsRead={onMarkThreadsRead}
          onFlash={onFlash}
        />
        {simpleMixedChats.length === 0 ? (
          sidebarFilter === 'needs_me' ? (
            <SidebarNeedsMeEmpty unreadCount={scopedNeedsMeStats.unreadCount} onResetAll={() => onChangeFilter('all')} />
          ) : (
            <div className="px-3 py-6 text-center text-xs leading-relaxed text-[var(--ink-3)]">
              {search.trim()
                ? pick('没有找到匹配的消息或成员', 'No matching chats or team members')
                : pick(
                    '还没有消息，点右上角 + 雇佣首位 AI 员工。',
                    'No chats yet. Click + above to hire your first AI employee.',
                  )}
            </div>
          )
        ) : (
          simpleMixedChats.map((entry) => {
            const active = entry.thread.id === activeThreadId;
            const shortTime = formatShortTime(entry.lastTs);
            const info = entry.info;
            if (entry.kind === 'group') {
              const g = entry.thread;
              return (
                <div key={g.id} className="group/row relative">
                  <button
                    type="button"
                    data-thread-id={g.id}
                    onClick={() => {
                      onSelectThread(g.id);
                      onCloseSidebar();
                    }}
                    className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition ${
                      active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="sidebar-active"
                        transition={APPLE_SPRING}
                        className="absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
                      />
                    )}
                    <span className="relative z-10 shrink-0">
                      <GroupAvatar
                        threadId={g.rawId || g.id}
                        members={g.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                        fallbackName={g.name}
                        size={42}
                      />
                    </span>
                    <span className="relative z-10 min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[14px] font-semibold">{g.name}</span>
                        <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                          {shortTime || pick(`${g.members.length} 人`, `${g.members.length}`)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <AttentionPrefix info={info} active={active} />
                          <span
                            className={`min-w-0 flex-1 truncate text-xs ${
                              active
                                ? 'text-white/85'
                                : g.workflow?.status === 'waiting_approval'
                                  ? 'font-medium text-amber-700 dark:text-amber-300'
                                  : g.workflow?.status === 'blocked'
                                    ? 'font-medium text-red-700 dark:text-red-300'
                                    : g.workflow?.status === 'running'
                                      ? 'font-medium text-[var(--accent)] dark:text-[#60a5fa]'
                                      : 'text-[var(--ink-2)]'
                            }`}
                          >
                            {g.workflow
                              ? (() => {
                                  const wf = g.workflow;
                                  const stepIdx = wf.currentStepIndex;
                                  const curStep = wf.steps[stepIdx];
                                  const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
                                  if (wf.status === 'waiting_approval') {
                                    return pick(`第 ${stepIdx + 1} 步已完成`, `Step ${stepIdx + 1} done`);
                                  }
                                  if (wf.status === 'blocked') {
                                    return pick('质检超限，需要拍板', 'Review limit reached');
                                  }
                                  if (wf.status === 'running') {
                                    return pick(
                                      `第 ${stepIdx + 1}/${wf.steps.length} 步 · ${ownerName}处理中`,
                                      `Step ${stepIdx + 1}/${wf.steps.length} · ${ownerName} working`,
                                    );
                                  }
                                  return (
                                    lastText(g) ||
                                    pick(`自动化项目群 · ${wf.steps.length} 步流程`, `Automated Group · ${wf.steps.length} steps`)
                                  );
                                })()
                              : g.typing.length > 0
                                ? pick(
                                    `${agentById(g.typing[0])?.name || '成员'} 正在输入…`,
                                    `${agentById(g.typing[0])?.name || 'Member'} is typing…`,
                                  )
                                : lastText(g)}
                          </span>
                        </span>
                        <UnreadBadge info={info} active={active} />
                      </span>
                    </span>
                  </button>
                  <QuickMarkReadButton threadId={g.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
                </div>
              );
            }

            const a = entry.agent;
            const dm = entry.thread;
            const previewLine = dmPreviewText(dm);
            const subLine = previewLine || a.profile?.summary || a.role;
            return (
              <div key={dm.id} className="group/row relative">
                <button
                  type="button"
                  data-thread-id={dm.id}
                  onClick={() => {
                    onSelectThread(dm.id);
                    onCloseSidebar();
                  }}
                  className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition ${
                    active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active"
                      transition={APPLE_SPRING}
                      className="absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
                    />
                  )}
                  <span className="relative z-10 shrink-0">
                    <AgentAvatar name={a.name} grad={a.grad} size={42} status={a.status} />
                  </span>
                  <span className="relative z-10 min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1.5">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold">{a.name}</span>
                        <AIBadge active={active} />
                      </span>
                      {shortTime && (
                        <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                          {shortTime}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                        <AttentionPrefix info={info} active={active} />
                        {info?.tier === 1 ? (
                          <span className="min-w-0 flex-1 truncate">{subLine}</span>
                        ) : a.status === 'working' && dm.typing.length > 0 ? (
                          <>
                            <span
                              className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${
                                active ? 'bg-white' : 'bg-[var(--accent)]'
                              }`}
                            />
                            <span className="min-w-0 flex-1 truncate">{pick('正在处理…', 'Working…')}</span>
                          </>
                        ) : (
                          <span className="min-w-0 flex-1 truncate">{subLine}</span>
                        )}
                      </span>
                      <UnreadBadge info={info} active={active} />
                    </span>
                  </span>
                </button>
                <QuickMarkReadButton threadId={dm.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
              </div>
            );
          })
        )}
      </div>
    );
  }

  return (
    <SidebarSimpleTeamTab
      hostGroups={hostGroups}
      filteredAgents={filteredAgents}
      activeThreadId={activeThreadId}
      search={search}
      enabledSkillsCount={enabledSkillsCount}
      agentById={agentById}
      dmOf={dmOf}
      onSelectThread={onSelectThread}
      onSetSimpleTab={onSetSimpleTab}
      onCloseSidebar={onCloseSidebar}
      onOpenHireFlow={onOpenHireFlow}
      onOpenGroupModal={onOpenGroupModal}
      onOpenSkillsModal={onOpenSkillsModal}
      onOpenAgentProfile={onOpenAgentProfile}
    />
  );
}
