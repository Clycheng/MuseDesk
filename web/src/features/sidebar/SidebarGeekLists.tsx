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
  search: string;
  agentById: (id: string) => Agent | undefined;
  lastText: (t?: Thread) => string;
  dmPreviewText: (t?: Thread) => string;
  onSelectThread: (threadId: string) => void;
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
  search,
  agentById,
  lastText,
  dmPreviewText,
  onSelectThread,
  onCloseSidebar,
  onChangeFilter,
  onMarkThreadRead,
  onMarkThreadsRead,
  onFlash,
}: SidebarGeekListsProps) {
  const { t, pick } = useT();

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
          {(sidebarFilter === 'all' || sortedGeekGroups.length > 0) && (
            <>
              <div className="px-3 pt-2 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.groups')}</div>
              {sortedGeekGroups.length === 0 ? (
                <div className="px-3 py-1 text-xs text-[var(--ink-3)]">{t('wb.noGroups')}</div>
              ) : (
                sortedGeekGroups.map((g) => {
                  const active = g.id === activeThreadId;
                  const info = attentionByThreadId[g.id];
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
                        <span className="relative z-10">
                          <GroupAvatar
                            threadId={g.rawId || g.id}
                            members={g.members.map((id) => agentById(id)).filter(Boolean) as Agent[]}
                            fallbackName={g.name}
                            size={42}
                          />
                        </span>
                        <span className="relative z-10 min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-[14.5px] font-semibold">{g.name}</span>
                            <span className={`shrink-0 text-xs ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                              {g.members.length} 人
                            </span>
                          </span>
                          <span className="mt-0.5 flex items-center justify-between gap-2">
                            <span className="flex min-w-0 flex-1 items-center gap-1.5">
                              <AttentionPrefix info={info} active={active} />
                              <span className={`min-w-0 flex-1 truncate text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                                {g.typing.length > 0 ? `${agentById(g.typing[0])?.name || 'Agent'} 正在输入…` : lastText(g)}
                              </span>
                            </span>
                            <UnreadBadge info={info} active={active} />
                          </span>
                        </span>
                      </button>
                      <QuickMarkReadButton threadId={g.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
                    </div>
                  );
                })
              )}
            </>
          )}

          {(sidebarFilter === 'all' || sortedGeekAgents.length > 0) && (
            <>
              <div className="px-3 pt-4 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{t('wb.agents')}</div>
              {sortedGeekAgents.length === 0 ? (
                <div className="px-3 py-1 text-xs text-[var(--ink-3)]">{search.trim() ? '—' : t('wb.noAgents')}</div>
              ) : (
                sortedGeekAgents.map(({ a, dm, info }) => {
                  if (!dm) return null;
                  const active = dm.id === activeThreadId;
                  const roleLine = a.profile?.summary || a.role;
                  const previewLine = dmPreviewText(dm);
                  const hasAttention = Boolean(info && info.kind !== 'none');
                  const showStatusOrPreview =
                    hasAttention || (a.status === 'working' && dm.typing.length > 0) || Boolean(previewLine);
                  return (
                    <div key={a.id} className="group/row relative">
                      <button
                        type="button"
                        data-thread-id={dm.id}
                        onClick={() => {
                          onSelectThread(dm.id);
                          onCloseSidebar();
                        }}
                        className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition ${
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
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-[14px] font-semibold">{a.name}</span>
                            <span className={`max-w-[84px] shrink-0 truncate text-[11px] ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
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
                      <QuickMarkReadButton threadId={dm.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
                    </div>
                  );
                })
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
