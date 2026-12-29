import { useMemo, useState } from 'react';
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
import {
  GroupExpandToggleButton,
  SidebarFoldToggleButton,
  SidebarGroupMembersList,
  SidebarPinButton,
} from '@/features/sidebar/SidebarGroupMembers';
import { SidebarSimpleTeamTab } from '@/features/sidebar/SidebarSimpleTeamTab';
import { filterScopedPinnedIds, mergeDefaultSecretaryPin } from '@/features/sidebar/sidebarPins';
import { resolveDmPreviewText, resolveGroupLastText } from '@/features/sidebar/sidebarPreview';
import { DEFAULT_VISIBLE_DM_LIMIT, partitionFoldableDms } from '@/features/sidebar/workspaceScope';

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
  pinnedIds: string[];
  pinnedSet: ReadonlySet<string>;
  dismissedPinIds?: readonly string[];
  search: string;
  enabledSkillsCount: number;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  lastText: (t?: Thread) => string;
  dmPreviewText: (t?: Thread) => string;
  formatShortTime: (ts: number) => string;
  onSelectThread: (threadId: string) => void;
  onTogglePin: (threadId: string, currentlyPinned?: boolean) => void;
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
  pinnedIds,
  pinnedSet,
  dismissedPinIds,
  search,
  enabledSkillsCount,
  agentById,
  dmOf,
  lastText,
  dmPreviewText,
  formatShortTime,
  onSelectThread,
  onTogglePin,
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
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [dmsExpanded, setDmsExpanded] = useState(false);

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const { pinnedEntries, regularVisibleEntries, hiddenDmCount, unpinnedDmTotal, effectivePinnedSet } = useMemo(() => {
    const byId = new Map<string, SimpleMixedChatEntry>();
    let secretaryDmId: string | null = null;
    for (const entry of simpleMixedChats) {
      byId.set(entry.thread.id, entry);
      if (!secretaryDmId && entry.kind === 'dm' && entry.agent.isPlatformAdmin) secretaryDmId = entry.thread.id;
    }
    const mergedPinnedIds = mergeDefaultSecretaryPin(pinnedIds, secretaryDmId, dismissedPinIds);
    const validPinnedIds = filterScopedPinnedIds(mergedPinnedIds, new Set(byId.keys()));
    const validPinnedSet = new Set(validPinnedIds);
    const pinnedList = validPinnedIds.map((id) => byId.get(id)).filter((e): e is SimpleMixedChatEntry => Boolean(e));
    const regularAll = simpleMixedChats.filter((e) => !validPinnedSet.has(e.thread.id));
    const regularDms = regularAll.filter((e) => e.kind === 'dm');
    const fold = partitionFoldableDms(regularDms, {
      getCandidate: (entry) => ({
        threadId: entry.thread.id,
        hasAttention: Boolean(entry.info && (entry.info.kind !== 'none' || entry.info.unreadCount > 0)),
        isWorking: entry.busy,
      }),
      activeThreadId,
      search,
      expanded: dmsExpanded,
    });
    const hiddenSet = new Set(fold.hidden.map((e) => e.thread.id));
    return {
      pinnedEntries: pinnedList,
      regularVisibleEntries: regularAll.filter((e) => !hiddenSet.has(e.thread.id)),
      hiddenDmCount: fold.hidden.length,
      unpinnedDmTotal: regularDms.length,
      effectivePinnedSet: validPinnedSet,
    };
  }, [simpleMixedChats, pinnedIds, dismissedPinIds, activeThreadId, search, dmsExpanded]);

  const renderGroupPreview = (g: Thread) => {
    if (g.workflow) {
      const wf = g.workflow;
      const stepIdx = wf.currentStepIndex;
      const curStep = wf.steps[stepIdx];
      const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
      if (wf.status === 'waiting_approval') return pick(`第 ${stepIdx + 1} 步已完成`, `Step ${stepIdx + 1} done`);
      if (wf.status === 'blocked') return pick('质检超限，需要拍板', 'Review limit reached');
      if (wf.status === 'running') {
        return pick(
          `第 ${stepIdx + 1}/${wf.steps.length} 步 · ${ownerName}处理中`,
          `Step ${stepIdx + 1}/${wf.steps.length} · ${ownerName} working`,
        );
      }
      return (
        resolveGroupLastText(g, lastText, agentById, pick, true) ||
        pick(`自动化项目群 · ${wf.steps.length} 步流程`, `Automated Group · ${wf.steps.length} steps`)
      );
    }
    if (g.typing.length > 0) {
      return pick(
        `${agentById(g.typing[0])?.name || '成员'} 正在输入…`,
        `${agentById(g.typing[0])?.name || 'Member'} is typing…`,
      );
    }
    return resolveGroupLastText(g, lastText, agentById, pick, true);
  };

  const renderMixedRow = (entry: SimpleMixedChatEntry) => {
    const active = entry.thread.id === activeThreadId;
    const shortTime = formatShortTime(entry.lastTs || entry.thread.lastMessageAt || 0);
    const info = entry.info;
    const pinned = effectivePinnedSet.has(entry.thread.id) || pinnedSet.has(entry.thread.id);

    if (entry.kind === 'group') {
      const g = entry.thread;
      const expanded = Boolean(expandedGroups[g.id]);
      const memberAgents = g.members.map((id) => agentById(id)).filter((a): a is Agent => Boolean(a));
      return (
        <div key={g.id}>
          <div
            className={`group/row relative rounded-2xl transition ${
              active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
            }`}
          >
            {active && (
              <motion.span
                layoutId="sidebar-active"
                transition={APPLE_SPRING}
                className="pointer-events-none absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
              />
            )}
            <div className="relative z-10 flex items-center pr-1.5">
              <button
                type="button"
                data-thread-id={g.id}
                onClick={() => {
                  onSelectThread(g.id);
                  onCloseSidebar();
                }}
                className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
              >
                <span className="shrink-0">
                  <GroupAvatar threadId={g.rawId || g.id} members={memberAgents} fallbackName={g.name} size={42} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-[14px] font-semibold">{g.name}</span>
                    {shortTime && (
                      <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                        {shortTime}
                      </span>
                    )}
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
                        {renderGroupPreview(g)}
                      </span>
                    </span>
                    <UnreadBadge info={info} active={active} />
                  </span>
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-0.5 self-start pt-2">
                <GroupExpandToggleButton
                  groupId={g.id}
                  memberCount={g.members.length}
                  expanded={expanded}
                  active={active}
                  onToggle={() => toggleGroupExpand(g.id)}
                />
                <SidebarPinButton
                  threadId={g.id}
                  pinned={pinned}
                  active={active}
                  onTogglePin={(id) => onTogglePin(id, pinned)}
                />
              </div>
            </div>
            <QuickMarkReadButton threadId={g.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
          </div>
          {expanded && (
            <SidebarGroupMembersList
              groupId={g.id}
              members={memberAgents}
              activeThreadId={activeThreadId}
              dmOf={dmOf}
              onSelectDm={(dmId) => {
                onSelectThread(dmId);
                onCloseSidebar();
              }}
            />
          )}
        </div>
      );
    }

    const a = entry.agent;
    const dm = entry.thread;
    const previewLine = resolveDmPreviewText(dm, dmPreviewText, pick);
    const subLine = previewLine || a.profile?.summary || a.role;
    return (
      <div
        key={dm.id}
        className={`group/row relative rounded-2xl transition ${
          active ? 'text-white' : 'hover:bg-[var(--fill-2)]'
        }`}
      >
        {active && (
          <motion.span
            layoutId="sidebar-active"
            transition={APPLE_SPRING}
            className="pointer-events-none absolute inset-0 rounded-2xl bg-[var(--accent)] shadow-[0_8px_18px_-10px_var(--accent)]"
          />
        )}
        <div className="relative z-10 flex items-center pr-1.5">
          <button
            type="button"
            data-thread-id={dm.id}
            onClick={() => {
              onSelectThread(dm.id);
              onCloseSidebar();
            }}
            className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
          >
            <span className="shrink-0">
              <AgentAvatar name={a.name} rawId={a.rawId || a.id} grad={a.grad} size={42} status={a.status} />
            </span>
            <span className="min-w-0 flex-1">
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
          <div className="shrink-0 self-start pt-2">
            <SidebarPinButton
              threadId={dm.id}
              pinned={pinned}
              active={active}
              onTogglePin={(id) => onTogglePin(id, pinned)}
            />
          </div>
        </div>
        <QuickMarkReadButton threadId={dm.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
      </div>
    );
  };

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
          <>
            {pinnedEntries.length > 0 && (
              <div data-testid="sidebar-pinned-section" className="mb-1 space-y-0.5">
                <div className="px-3 pt-1.5 pb-1 text-xs font-semibold text-[var(--ink-2)]">
                  📌 {pick('常用', 'Pinned')}
                </div>
                {pinnedEntries.map(renderMixedRow)}
                {regularVisibleEntries.length > 0 && (
                  <div className="px-3 pt-2 pb-0.5 text-xs font-semibold text-[var(--ink-2)]">
                    {pick('全部消息', 'All Chats')}
                  </div>
                )}
              </div>
            )}
            {regularVisibleEntries.map(renderMixedRow)}
            {(hiddenDmCount > 0 || (dmsExpanded && unpinnedDmTotal > DEFAULT_VISIBLE_DM_LIMIT && !search.trim())) && (
              <SidebarFoldToggleButton
                hiddenCount={hiddenDmCount}
                expanded={dmsExpanded}
                onToggle={() => setDmsExpanded((v) => !v)}
              />
            )}
          </>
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
