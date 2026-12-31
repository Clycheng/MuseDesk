import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { SidebarFilterMode, ThreadAttentionInfo } from '@musedesk/core';
import type { Agent, Host, Thread } from '@/types/musedesk';
import { SidebarAttentionFilter, SidebarNeedsMeEmpty, type ScopedNeedsMeStats } from '@/features/sidebar/SidebarAttentionControls';
import { SidebarFoldToggleButton } from '@/features/sidebar/SidebarGroupMembers';
import { filterScopedPinnedIds, mergeDefaultSecretaryPin } from '@/features/sidebar/sidebarPins';
import { partitionFoldableDms } from '@/features/sidebar/workspaceScope';
import { SidebarGeekAgentRow, SidebarGeekGroupRow, type GeekAgentSidebarItem } from '@/features/sidebar/SidebarGeekRows';

export type { GeekAgentSidebarItem };

export interface SidebarGeekListsProps {
  activeHost: Host | null;
  activeThreadId: string | null;
  sidebarFilter: SidebarFilterMode;
  scopedNeedsMeStats: ScopedNeedsMeStats;
  sortedGeekGroups: Thread[];
  sortedGeekAgents: GeekAgentSidebarItem[];
  attentionByThreadId: Record<string, ThreadAttentionInfo | undefined>;
  pinnedIds: string[];
  pinnedSet: ReadonlySet<string>;
  dismissedPinIds?: readonly string[];
  search: string;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  lastText: (t?: Thread) => string;
  dmPreviewText: (t?: Thread) => string;
  onSelectThread: (threadId: string) => void;
  onTogglePin: (threadId: string, currentlyPinned?: boolean) => void;
  onCloseSidebar: () => void;
  onChangeFilter: (mode: SidebarFilterMode) => void;
  onMarkThreadRead: (threadId: string) => void;
  onMarkThreadsRead: (threadIds: string[]) => number;
  onFlash: (msg: string) => void;
}

export function SidebarGeekLists(props: SidebarGeekListsProps) {
  const { t, pick } = useT();
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [dmsExpanded, setDmsExpanded] = useState(false);

  const toggleGroupExpand = (groupId: string) =>
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));

  const { scopedPinnedEntries, regularGroups, regularAgents, effectivePinnedSet } = useMemo(() => {
    const groupMap = new Map<string, Thread>();
    const agentMap = new Map<string, GeekAgentSidebarItem>();
    const visibleIds = new Set<string>();
    let secretaryDmId: string | null = null;
    for (const g of props.sortedGeekGroups) { groupMap.set(g.id, g); visibleIds.add(g.id); }
    for (const item of props.sortedGeekAgents) {
      if (!item.dm) continue;
      agentMap.set(item.dm.id, item); visibleIds.add(item.dm.id);
      if (!secretaryDmId && item.a.isPlatformAdmin) secretaryDmId = item.dm.id;
    }
    const mergedPinnedIds = mergeDefaultSecretaryPin(props.pinnedIds, secretaryDmId, props.dismissedPinIds);
    const validPinnedIds = filterScopedPinnedIds(mergedPinnedIds, visibleIds);
    const validPinnedSet = new Set(validPinnedIds);
    const pinnedEntries: Array<{ kind: 'group'; g: Thread } | { kind: 'dm'; item: GeekAgentSidebarItem }> = [];
    for (const id of validPinnedIds) {
      const g = groupMap.get(id);
      if (g) { pinnedEntries.push({ kind: 'group', g }); continue; }
      const item = agentMap.get(id);
      if (item) pinnedEntries.push({ kind: 'dm', item });
    }
    return {
      scopedPinnedEntries: pinnedEntries,
      regularGroups: props.sortedGeekGroups.filter((g) => !validPinnedSet.has(g.id)),
      regularAgents: props.sortedGeekAgents.filter((item) => Boolean(item.dm) && !validPinnedSet.has(item.dm!.id)),
      effectivePinnedSet: validPinnedSet,
    };
  }, [props.sortedGeekGroups, props.sortedGeekAgents, props.pinnedIds, props.dismissedPinIds]);

  const foldedRegularAgents = useMemo(
    () =>
      partitionFoldableDms(regularAgents, {
        getCandidate: ({ a, dm, info }) => ({
          threadId: dm?.id || '',
          hasAttention: Boolean(info && (info.kind !== 'none' || info.unreadCount > 0)),
          isWorking: a.status === 'working' || a.status === 'waiting' || Boolean(dm && dm.typing.length > 0),
        }),
        activeThreadId: props.activeThreadId,
        search: props.search,
        expanded: dmsExpanded,
      }),
    [regularAgents, props.activeThreadId, props.search, dmsExpanded],
  );

  const renderGroupRow = (g: Thread) => (
    <SidebarGeekGroupRow
      key={g.id} g={g} active={g.id === props.activeThreadId} activeThreadId={props.activeThreadId}
      info={props.attentionByThreadId[g.id]} expanded={Boolean(expandedGroups[g.id])}
      pinned={effectivePinnedSet.has(g.id) || props.pinnedSet.has(g.id)}
      memberAgents={g.members.map((id) => props.agentById(id)).filter((a): a is Agent => Boolean(a))}
      agentById={props.agentById} dmOf={props.dmOf} lastText={props.lastText}
      onSelectThread={props.onSelectThread} onCloseSidebar={props.onCloseSidebar}
      onToggleExpand={toggleGroupExpand} onTogglePin={props.onTogglePin} onMarkThreadRead={props.onMarkThreadRead}
    />
  );

  const renderAgentRow = (item: GeekAgentSidebarItem) =>
    item.dm ? (
      <SidebarGeekAgentRow
        key={item.a.id} item={item} activeHost={props.activeHost} activeThreadId={props.activeThreadId}
        pinned={effectivePinnedSet.has(item.dm.id) || props.pinnedSet.has(item.dm.id)}
        dmPreviewText={props.dmPreviewText} onSelectThread={props.onSelectThread}
        onCloseSidebar={props.onCloseSidebar} onTogglePin={props.onTogglePin} onMarkThreadRead={props.onMarkThreadRead}
      />
    ) : null;

  const isEmptyNeedsMe =
    props.sidebarFilter === 'needs_me' && props.sortedGeekGroups.length === 0 && props.sortedGeekAgents.length === 0;

  return (
    <div className="pt-1">
      <SidebarAttentionFilter
        sidebarFilter={props.sidebarFilter} scopedNeedsMeStats={props.scopedNeedsMeStats}
        onChangeFilter={props.onChangeFilter} onMarkThreadsRead={props.onMarkThreadsRead} onFlash={props.onFlash}
      />
      {isEmptyNeedsMe ? (
        <SidebarNeedsMeEmpty unreadCount={props.scopedNeedsMeStats.unreadCount} onResetAll={() => props.onChangeFilter('all')} />
      ) : (
        <>
          {scopedPinnedEntries.length > 0 && (
            <div data-testid="sidebar-pinned-section" className="mb-1">
              <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">📌 {pick('常用', 'Pinned')}</div>
              {scopedPinnedEntries.map((entry) =>
                entry.kind === 'group' ? renderGroupRow(entry.g) : renderAgentRow(entry.item),
              )}
            </div>
          )}
          {(props.sidebarFilter === 'all' || regularGroups.length > 0) && (
            <>
              <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
              {regularGroups.length === 0 ? (
                <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
                  {props.sortedGeekGroups.length > 0 ? pick('群聊已全部置顶', 'All groups pinned') : t('wb.noGroups')}
                </div>
              ) : regularGroups.map(renderGroupRow)}
            </>
          )}
          {(props.sidebarFilter === 'all' || regularAgents.length > 0) && (
            <>
              <div className="px-3 pt-4 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.agents')}</div>
              {regularAgents.length === 0 ? (
                <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
                  {props.sortedGeekAgents.length > 0
                    ? pick('成员已全部置顶', 'All members pinned')
                    : props.search.trim() ? '—' : t('wb.noAgents')}
                </div>
              ) : (
                <>
                  {foldedRegularAgents.visible.map(renderAgentRow)}
                  {(foldedRegularAgents.isFolded || (dmsExpanded && regularAgents.length > 8 && !props.search.trim())) && (
                    <SidebarFoldToggleButton
                      hiddenCount={foldedRegularAgents.hidden.length} expanded={dmsExpanded}
                      onToggle={() => setDmsExpanded((v) => !v)}
                    />
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
