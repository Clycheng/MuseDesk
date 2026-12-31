import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { SidebarFilterMode } from '@musedesk/core';
import type { Agent, Thread } from '@/types/musedesk';
import {
  SidebarAttentionFilter,
  SidebarNeedsMeEmpty,
  type ScopedNeedsMeStats,
} from '@/features/sidebar/SidebarAttentionControls';
import { SidebarFoldToggleButton } from '@/features/sidebar/SidebarGroupMembers';
import { SidebarSimpleChatRow, type SimpleMixedChatEntry } from '@/features/sidebar/SidebarSimpleChatRow';
import { SidebarSimpleTeamTab } from '@/features/sidebar/SidebarSimpleTeamTab';
import { filterScopedPinnedIds, mergeDefaultSecretaryPin } from '@/features/sidebar/sidebarPins';
import { DEFAULT_VISIBLE_DM_LIMIT, partitionFoldableDms } from '@/features/sidebar/workspaceScope';

export type { SimpleMixedChatEntry };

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

export function SidebarSimpleLists(props: SidebarSimpleListsProps) {
  const {
    simpleTab, sidebarFilter, scopedNeedsMeStats, simpleMixedChats, hostGroups, filteredAgents,
    activeThreadId, pinnedIds, pinnedSet, dismissedPinIds, search, enabledSkillsCount,
    agentById, dmOf, lastText, dmPreviewText, formatShortTime,
    onSelectThread, onTogglePin, onSetSimpleTab, onCloseSidebar, onChangeFilter,
    onMarkThreadRead, onMarkThreadsRead, onFlash,
    onOpenHireFlow, onOpenGroupModal, onOpenSkillsModal, onOpenAgentProfile,
  } = props;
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

  const renderRow = (entry: SimpleMixedChatEntry) => (
    <SidebarSimpleChatRow
      key={entry.thread.id}
      entry={entry}
      activeThreadId={activeThreadId}
      pinned={effectivePinnedSet.has(entry.thread.id) || pinnedSet.has(entry.thread.id)}
      expanded={Boolean(expandedGroups[entry.thread.id])}
      agentById={agentById}
      dmOf={dmOf}
      lastText={lastText}
      dmPreviewText={dmPreviewText}
      formatShortTime={formatShortTime}
      onSelectThread={onSelectThread}
      onCloseSidebar={onCloseSidebar}
      onToggleGroupExpand={toggleGroupExpand}
      onTogglePin={onTogglePin}
      onMarkThreadRead={onMarkThreadRead}
      pick={pick}
    />
  );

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
                {pinnedEntries.map(renderRow)}
                {regularVisibleEntries.length > 0 && (
                  <div className="px-3 pt-2 pb-0.5 text-xs font-semibold text-[var(--ink-2)]">
                    {pick('全部消息', 'All Chats')}
                  </div>
                )}
              </div>
            )}
            {regularVisibleEntries.map(renderRow)}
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
