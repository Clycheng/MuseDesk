import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { APPLE_SPRING, getEngineDisplayName } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { SidebarFilterMode, ThreadAttentionInfo } from '@musedesk/core';
import type { Agent, Host, Thread } from '@/types/musedesk';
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
import { filterScopedPinnedIds, mergeDefaultSecretaryPin } from '@/features/sidebar/sidebarPins';
import { resolveDmPreviewText, resolveGroupLastText } from '@/features/sidebar/sidebarPreview';
import { partitionFoldableDms } from '@/features/sidebar/workspaceScope';

export interface GeekAgentSidebarItem {
  a: Agent;
  dm: Thread | undefined;
  order: number;
  info: ThreadAttentionInfo | undefined;
}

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

export function SidebarGeekLists({
  activeHost,
  activeThreadId,
  sidebarFilter,
  scopedNeedsMeStats,
  sortedGeekGroups,
  sortedGeekAgents,
  attentionByThreadId,
  pinnedIds,
  pinnedSet,
  dismissedPinIds,
  search,
  agentById,
  dmOf,
  lastText,
  dmPreviewText,
  onSelectThread,
  onTogglePin,
  onCloseSidebar,
  onChangeFilter,
  onMarkThreadRead,
  onMarkThreadsRead,
  onFlash,
}: SidebarGeekListsProps) {
  const { t, pick } = useT();
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [dmsExpanded, setDmsExpanded] = useState(false);

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const { scopedPinnedEntries, regularGroups, regularAgents, effectivePinnedSet } = useMemo(() => {
    const groupMap = new Map<string, Thread>();
    const agentMap = new Map<string, GeekAgentSidebarItem>();
    const visibleIds = new Set<string>();
    let secretaryDmId: string | null = null;
    for (const g of sortedGeekGroups) {
      groupMap.set(g.id, g);
      visibleIds.add(g.id);
    }
    for (const item of sortedGeekAgents) {
      if (!item.dm) continue;
      agentMap.set(item.dm.id, item);
      visibleIds.add(item.dm.id);
      if (!secretaryDmId && item.a.isPlatformAdmin) secretaryDmId = item.dm.id;
    }
    const mergedPinnedIds = mergeDefaultSecretaryPin(pinnedIds, secretaryDmId, dismissedPinIds);
    const validPinnedIds = filterScopedPinnedIds(mergedPinnedIds, visibleIds);
    const validPinnedSet = new Set(validPinnedIds);
    const pinnedEntries: Array<{ kind: 'group'; g: Thread } | { kind: 'dm'; item: GeekAgentSidebarItem }> = [];
    for (const id of validPinnedIds) {
      const g = groupMap.get(id);
      if (g) {
        pinnedEntries.push({ kind: 'group', g });
        continue;
      }
      const item = agentMap.get(id);
      if (item) pinnedEntries.push({ kind: 'dm', item });
    }
    return {
      scopedPinnedEntries: pinnedEntries,
      regularGroups: sortedGeekGroups.filter((g) => !validPinnedSet.has(g.id)),
      regularAgents: sortedGeekAgents.filter((item) => Boolean(item.dm) && !validPinnedSet.has(item.dm!.id)),
      effectivePinnedSet: validPinnedSet,
    };
  }, [sortedGeekGroups, sortedGeekAgents, pinnedIds, dismissedPinIds]);

  const foldedRegularAgents = useMemo(
    () =>
      partitionFoldableDms(regularAgents, {
        getCandidate: ({ a, dm, info }) => ({
          threadId: dm?.id || '',
          hasAttention: Boolean(info && (info.kind !== 'none' || info.unreadCount > 0)),
          isWorking: a.status === 'working' || a.status === 'waiting' || Boolean(dm && dm.typing.length > 0),
        }),
        activeThreadId,
        search,
        expanded: dmsExpanded,
      }),
    [regularAgents, activeThreadId, search, dmsExpanded],
  );

  const renderGroupRow = (g: Thread) => {
    const active = g.id === activeThreadId;
    const info = attentionByThreadId[g.id];
    const expanded = Boolean(expandedGroups[g.id]);
    const pinned = effectivePinnedSet.has(g.id) || pinnedSet.has(g.id);
    const memberAgents = g.members.map((id) => agentById(id)).filter((a): a is Agent => Boolean(a));
    return (
      <div key={g.id} className="mb-0.5">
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
                <GroupAvatar
                  threadId={g.rawId || g.id}
                  members={memberAgents}
                  fallbackName={g.name}
                  size={42}
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold">{g.name}</span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <AttentionPrefix info={info} active={active} />
                    <span className={`min-w-0 flex-1 truncate text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                      {g.typing.length > 0
                        ? `${agentById(g.typing[0])?.name || 'Agent'} 正在输入…`
                        : resolveGroupLastText(g, lastText, agentById, pick, false)}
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
  };

  const renderAgentRow = ({ a, dm, info }: GeekAgentSidebarItem) => {
    if (!dm) return null;
    const active = dm.id === activeThreadId;
    const pinned = effectivePinnedSet.has(dm.id) || pinnedSet.has(dm.id);
    const roleLine = a.profile?.summary || a.role;
    const previewLine = resolveDmPreviewText(dm, dmPreviewText, pick);
    const hasAttention = Boolean(info && info.kind !== 'none');
    const showStatusOrPreview =
      hasAttention || (a.status === 'working' && dm.typing.length > 0) || Boolean(previewLine);
    return (
      <div
        key={a.id}
        className={`group/row relative mb-0.5 rounded-2xl transition ${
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
            className="flex min-w-0 flex-1 items-center gap-3 py-2 pr-1 pl-2.5 text-left"
          >
            <span className="shrink-0">
              <AgentAvatar name={a.name} rawId={a.rawId || a.id} grad={a.grad} size={42} status={a.status} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[14px] font-semibold">{a.name}</span>
                <span className={`max-w-[76px] shrink-0 truncate text-[11px] ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                  {getEngineDisplayName(activeHost, a.engine)}
                </span>
              </span>
              <span
                title={roleLine}
                className={`block truncate text-[11.5px] ${active ? 'text-white/90' : 'text-[var(--ink-2)]'}`}
              >
                {roleLine}
              </span>
              {showStatusOrPreview && (
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span
                    className={`flex min-w-0 flex-1 items-center gap-1.5 text-[11px] ${
                      active ? 'text-white/80' : 'text-[var(--ink-3)]'
                    }`}
                  >
                    <AttentionPrefix info={info} active={active} />
                    {info?.tier === 1 ? (
                      <span className="min-w-0 flex-1 truncate">{previewLine || roleLine}</span>
                    ) : a.status === 'working' && dm.typing.length > 0 ? (
                      <>
                        <span
                          className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${
                            active ? 'bg-white' : 'bg-[var(--accent)]'
                          }`}
                        />
                        <span className="min-w-0 flex-1 truncate">{pick('正在工作…', 'Working…')}</span>
                      </>
                    ) : (
                      <span className="min-w-0 flex-1 truncate">{previewLine}</span>
                    )}
                  </span>
                  <UnreadBadge info={info} active={active} />
                </span>
              )}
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

  return (
    <div className="pt-1">
      <SidebarAttentionFilter
        sidebarFilter={sidebarFilter}
        scopedNeedsMeStats={scopedNeedsMeStats}
        onChangeFilter={onChangeFilter}
        onMarkThreadsRead={onMarkThreadsRead}
        onFlash={onFlash}
      />
      {sidebarFilter === 'needs_me' && sortedGeekGroups.length === 0 && sortedGeekAgents.length === 0 ? (
        <SidebarNeedsMeEmpty unreadCount={scopedNeedsMeStats.unreadCount} onResetAll={() => onChangeFilter('all')} />
      ) : (
        <>
          {scopedPinnedEntries.length > 0 && (
            <div data-testid="sidebar-pinned-section" className="mb-1">
              <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">
                📌 {pick('常用', 'Pinned')}
              </div>
              {scopedPinnedEntries.map((entry) =>
                entry.kind === 'group' ? renderGroupRow(entry.g) : renderAgentRow(entry.item),
              )}
            </div>
          )}

          {(sidebarFilter === 'all' || regularGroups.length > 0) && (
            <>
              <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
              {regularGroups.length === 0 ? (
                <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
                  {sortedGeekGroups.length > 0 ? pick('群聊已全部置顶', 'All groups pinned') : t('wb.noGroups')}
                </div>
              ) : (
                regularGroups.map(renderGroupRow)
              )}
            </>
          )}

          {(sidebarFilter === 'all' || regularAgents.length > 0) && (
            <>
              <div className="px-3 pt-4 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.agents')}</div>
              {regularAgents.length === 0 ? (
                <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
                  {sortedGeekAgents.length > 0
                    ? pick('成员已全部置顶', 'All members pinned')
                    : search.trim()
                      ? '—'
                      : t('wb.noAgents')}
                </div>
              ) : (
                <>
                  {foldedRegularAgents.visible.map(renderAgentRow)}
                  {(foldedRegularAgents.isFolded || (dmsExpanded && regularAgents.length > 8 && !search.trim())) && (
                    <SidebarFoldToggleButton
                      hiddenCount={foldedRegularAgents.hidden.length}
                      expanded={dmsExpanded}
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
