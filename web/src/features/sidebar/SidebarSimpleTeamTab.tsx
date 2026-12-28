import { useMemo, useState } from 'react';
import { ChevronRight, Info, Layers, UserPlus, Users } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import {
  GroupExpandToggleButton,
  SidebarFoldToggleButton,
  SidebarGroupMembersList,
} from '@/features/sidebar/SidebarGroupMembers';
import { DEFAULT_VISIBLE_DM_LIMIT, partitionFoldableDms } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

export interface SidebarSimpleTeamTabProps {
  hostGroups: Thread[];
  filteredAgents: Agent[];
  activeThreadId: string | null;
  search: string;
  enabledSkillsCount: number;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  onSelectThread: (threadId: string) => void;
  onSetSimpleTab: (tab: 'chats' | 'team') => void;
  onCloseSidebar: () => void;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenSkillsModal: () => void;
  onOpenAgentProfile: (dmThreadId: string) => void;
}

export function SidebarSimpleTeamTab({
  hostGroups,
  filteredAgents,
  activeThreadId,
  search,
  enabledSkillsCount,
  agentById,
  dmOf,
  onSelectThread,
  onSetSimpleTab,
  onCloseSidebar,
  onOpenHireFlow,
  onOpenGroupModal,
  onOpenSkillsModal,
  onOpenAgentProfile,
}: SidebarSimpleTeamTabProps) {
  const { pick } = useT();
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [membersExpanded, setMembersExpanded] = useState(false);

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const agentEntries = useMemo(
    () =>
      filteredAgents
        .map((a) => ({ a, dm: dmOf(a.id) }))
        .filter((item): item is { a: Agent; dm: Thread } => Boolean(item.dm)),
    [filteredAgents, dmOf],
  );

  const foldedMembers = useMemo(
    () =>
      partitionFoldableDms(agentEntries, {
        getCandidate: ({ a, dm }) => ({
          threadId: dm.id,
          hasAttention: false,
          isWorking: a.status === 'working' || a.status === 'waiting' || dm.typing.length > 0,
        }),
        activeThreadId,
        search,
        expanded: membersExpanded,
      }),
    [agentEntries, activeThreadId, search, membersExpanded],
  );

  return (
    <div data-testid="simple-team-directory" className="space-y-3 pt-1">
      <div className="mx-1 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
        <button
          type="button"
          onClick={() => {
            onOpenHireFlow();
            onCloseSidebar();
          }}
          className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <UserPlus size={14} />
          </span>
          <span className="min-w-0 flex-1 truncate">{pick('雇佣 AI 员工', 'Hire AI Employee')}</span>
          <ChevronRight size={14} className="shrink-0 text-[var(--ink-3)]" />
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenGroupModal();
            onCloseSidebar();
          }}
          className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Users size={14} />
          </span>
          <span className="min-w-0 flex-1 truncate">{pick('发起群聊', 'New Group Chat')}</span>
          <ChevronRight size={14} className="shrink-0 text-[var(--ink-3)]" />
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenSkillsModal();
            onCloseSidebar();
          }}
          className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Layers size={14} />
          </span>
          <span className="min-w-0 flex-1 truncate">{pick('专业技能库', 'Skills Library')}</span>
          <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-2)]">
            {enabledSkillsCount}
          </span>
        </button>
      </div>

      <div>
        <div className="px-3 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('我的群聊', 'My Groups')}</div>
        {hostGroups.length === 0 ? (
          <div className="px-3 py-1 text-xs text-[var(--ink-3)]">
            {search.trim() ? pick('没有找到匹配的群聊', 'No matching groups') : pick('还没有群聊', 'No groups yet')}
          </div>
        ) : (
          <div className="space-y-0.5">
            {hostGroups.map((g) => {
              const active = g.id === activeThreadId;
              const expanded = Boolean(expandedGroups[g.id]);
              const memberAgents = g.members.map((id) => agentById(id)).filter((a): a is Agent => Boolean(a));
              return (
                <div key={g.id}>
                  <div
                    className={`flex items-center gap-1 rounded-2xl pr-1.5 transition ${
                      active
                        ? 'bg-[var(--accent)] text-white shadow-[0_8px_18px_-10px_var(--accent)]'
                        : 'hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectThread(g.id);
                        onSetSimpleTab('chats');
                        onCloseSidebar();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left"
                    >
                      <GroupAvatar
                        threadId={g.rawId || g.id}
                        members={memberAgents}
                        fallbackName={g.name}
                        size={36}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold">{g.name}</span>
                        <span className={`block truncate text-[11.5px] ${active ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                          {pick(`${g.members.length} 位成员`, `${g.members.length} members`)}
                        </span>
                      </span>
                    </button>
                    <GroupExpandToggleButton
                      groupId={g.id}
                      memberCount={g.members.length}
                      expanded={expanded}
                      active={active}
                      onToggle={() => toggleGroupExpand(g.id)}
                    />
                  </div>
                  {expanded && (
                    <SidebarGroupMembersList
                      groupId={g.id}
                      members={memberAgents}
                      activeThreadId={activeThreadId}
                      dmOf={dmOf}
                      onSelectDm={(dmId) => {
                        onSelectThread(dmId);
                        onSetSimpleTab('chats');
                        onCloseSidebar();
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <div className="px-3 pb-1.5 text-xs font-semibold text-[var(--ink-2)]">
          {pick('团队成员', 'Team Members')} ({filteredAgents.length})
        </div>
        {agentEntries.length === 0 ? (
          <div className="px-3 py-2 text-xs text-[var(--ink-3)]">
            {search.trim()
              ? pick('没有找到匹配的消息或成员', 'No matching chats or team members')
              : pick('还没有团队成员，点右上角 + 雇佣一位。', 'No team members yet. Click + above to hire one.')}
          </div>
        ) : (
          <div className="space-y-0.5">
            {foldedMembers.visible.map(({ a, dm }) => {
              const active = dm.id === activeThreadId;
              const roleLine = a.profile?.summary || a.role;
              return (
                <div
                  key={a.id}
                  className={`flex items-center gap-1 rounded-2xl pr-1.5 transition ${
                    active
                      ? 'bg-[var(--accent)] text-white shadow-[0_8px_18px_-10px_var(--accent)]'
                      : 'hover:bg-[var(--fill-2)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectThread(dm.id);
                      onSetSimpleTab('chats');
                      onCloseSidebar();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
                  >
                    <span className="shrink-0">
                      <AgentAvatar name={a.name} rawId={a.rawId || a.id} grad={a.grad} size={36} status={a.status} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-semibold">{a.name}</span>
                        <AIBadge active={active} />
                      </span>
                      <span
                        title={roleLine}
                        className={`block truncate text-[11.5px] ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}
                      >
                        {roleLine}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={pick(`查看 ${a.name} 的简历`, `View ${a.name}'s profile`)}
                    title={pick('员工简历', 'Employee Profile')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenAgentProfile(dm.id);
                    }}
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                      active
                        ? 'text-white/85 hover:bg-white/15 hover:text-white'
                        : 'text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Info size={14} />
                  </button>
                </div>
              );
            })}
            {(foldedMembers.isFolded || (membersExpanded && agentEntries.length > DEFAULT_VISIBLE_DM_LIMIT && !search.trim())) && (
              <SidebarFoldToggleButton
                hiddenCount={foldedMembers.hidden.length}
                expanded={membersExpanded}
                onToggle={() => setMembersExpanded((v) => !v)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
