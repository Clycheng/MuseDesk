import { ChevronRight, Layers, UserPlus, Users } from 'lucide-react';
import { GroupAvatar } from '@/components/Avatar';
import { GroupExpandToggleButton, SidebarGroupMembersList } from '@/features/sidebar/SidebarGroupMembers';
import { resolveSimpleGroupMembers } from '@/features/sidebar/sidebarSimpleTeamHelpers';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

export function SimpleTeamQuickActions({
  enabledSkillsCount,
  onOpenHireFlow,
  onOpenGroupModal,
  onOpenSkillsModal,
  onCloseSidebar,
}: {
  enabledSkillsCount: number;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenSkillsModal: () => void;
  onCloseSidebar: () => void;
}) {
  const { pick } = useT();
  const rowClass = 'flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] font-medium transition hover:bg-[var(--fill)]';
  const iconWrapClass = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]';

  return (
    <div className="mx-1 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
      <button type="button" onClick={() => { onOpenHireFlow(); onCloseSidebar(); }} className={rowClass}>
        <span className={iconWrapClass}><UserPlus size={14} /></span>
        <span className="min-w-0 flex-1 truncate">{pick('雇佣 AI 员工', 'Hire AI Employee')}</span>
        <ChevronRight size={14} className="shrink-0 text-[var(--ink-3)]" />
      </button>
      <button type="button" onClick={() => { onOpenGroupModal(); onCloseSidebar(); }} className={rowClass}>
        <span className={iconWrapClass}><Users size={14} /></span>
        <span className="min-w-0 flex-1 truncate">{pick('发起群聊', 'New Group Chat')}</span>
        <ChevronRight size={14} className="shrink-0 text-[var(--ink-3)]" />
      </button>
      <button type="button" onClick={() => { onOpenSkillsModal(); onCloseSidebar(); }} className={rowClass}>
        <span className={iconWrapClass}><Layers size={14} /></span>
        <span className="min-w-0 flex-1 truncate">{pick('专业技能库', 'Skills Library')}</span>
        <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-2)]">{enabledSkillsCount}</span>
      </button>
    </div>
  );
}

export function SimpleTeamGroupsSection({
  hostGroups,
  activeThreadId,
  search,
  expandedGroups,
  agentById,
  dmOf,
  onToggleGroupExpand,
  onSelectThreadAndOpenChat,
}: {
  hostGroups: Thread[];
  activeThreadId: string | null;
  search: string;
  expandedGroups: Record<string, boolean>;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  onToggleGroupExpand: (groupId: string) => void;
  onSelectThreadAndOpenChat: (threadId: string) => void;
}) {
  const { pick } = useT();

  return (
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
            const memberAgents = resolveSimpleGroupMembers(g, agentById);
            return (
              <div key={g.id}>
                <div
                  className={`flex items-center gap-1 rounded-2xl pr-1.5 transition ${
                    active ? 'bg-[var(--accent)] text-white shadow-[0_8px_18px_-10px_var(--accent)]' : 'hover:bg-[var(--fill-2)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectThreadAndOpenChat(g.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left"
                  >
                    <GroupAvatar threadId={g.rawId || g.id} members={memberAgents} fallbackName={g.name} size={36} />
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
                    onToggle={() => onToggleGroupExpand(g.id)}
                  />
                </div>
                {expanded && (
                  <SidebarGroupMembersList
                    groupId={g.id}
                    members={memberAgents}
                    activeThreadId={activeThreadId}
                    dmOf={dmOf}
                    onSelectDm={onSelectThreadAndOpenChat}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
