import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { SidebarFoldToggleButton } from '@/features/sidebar/SidebarGroupMembers';
import {
  buildSimpleTeamAgentEntries,
  partitionSimpleTeamMembers,
  shouldShowSimpleTeamFoldToggle,
} from '@/features/sidebar/sidebarSimpleTeamHelpers';
import { SimpleTeamGroupsSection, SimpleTeamQuickActions } from '@/features/sidebar/SidebarSimpleTeamSections';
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

  const openChatThread = (threadId: string) => {
    onSelectThread(threadId);
    onSetSimpleTab('chats');
    onCloseSidebar();
  };

  const agentEntries = useMemo(() => buildSimpleTeamAgentEntries(filteredAgents, dmOf), [filteredAgents, dmOf]);

  const foldedMembers = useMemo(
    () => partitionSimpleTeamMembers(agentEntries, { activeThreadId, search, expanded: membersExpanded }),
    [agentEntries, activeThreadId, search, membersExpanded],
  );

  const showFoldToggle = shouldShowSimpleTeamFoldToggle({
    isFolded: foldedMembers.isFolded,
    expanded: membersExpanded,
    totalEntries: agentEntries.length,
    search,
  });

  return (
    <div data-testid="simple-team-directory" className="space-y-3 pt-1">
      <SimpleTeamQuickActions
        enabledSkillsCount={enabledSkillsCount}
        onOpenHireFlow={onOpenHireFlow}
        onOpenGroupModal={onOpenGroupModal}
        onOpenSkillsModal={onOpenSkillsModal}
        onCloseSidebar={onCloseSidebar}
      />

      <SimpleTeamGroupsSection
        hostGroups={hostGroups}
        activeThreadId={activeThreadId}
        search={search}
        expandedGroups={expandedGroups}
        agentById={agentById}
        dmOf={dmOf}
        onToggleGroupExpand={toggleGroupExpand}
        onSelectThreadAndOpenChat={openChatThread}
      />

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
                    active ? 'bg-[var(--accent)] text-white shadow-[0_8px_18px_-10px_var(--accent)]' : 'hover:bg-[var(--fill-2)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openChatThread(dm.id)}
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
                      <span title={roleLine} className={`block truncate text-[11.5px] ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                        {roleLine}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={pick(`查看 ${a.name} 的简历`, `View ${a.name}'s profile`)}
                    title={pick('员工简历', 'Employee Profile')}
                    onClick={(e) => { e.stopPropagation(); onOpenAgentProfile(dm.id); }}
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                      active ? 'text-white/85 hover:bg-white/15 hover:text-white' : 'text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Info size={14} />
                  </button>
                </div>
              );
            })}
            {showFoldToggle && (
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
