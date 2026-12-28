import { ChevronDown, ChevronUp, Pin } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

export function GroupExpandToggleButton({
  groupId,
  memberCount,
  expanded,
  active,
  onToggle,
}: {
  groupId: string;
  memberCount: number;
  expanded: boolean;
  active: boolean;
  onToggle: () => void;
}) {
  const { pick } = useT();
  return (
    <button
      type="button"
      data-testid="group-expand-members-btn"
      data-group-id={groupId}
      aria-expanded={expanded}
      aria-label={expanded ? pick('收起群成员', 'Collapse group members') : pick('展开群成员', 'Expand group members')}
      title={expanded ? pick('收起成员列表', 'Collapse members') : pick('展开成员列表', 'Expand members')}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[11px] font-medium tabular-nums transition ${
        active
          ? 'bg-white/15 text-white/95 hover:bg-white/25'
          : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
      }`}
    >
      <span>{memberCount}</span>
      <ChevronDown
        size={11}
        aria-hidden="true"
        className={`transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
      />
    </button>
  );
}

export function SidebarPinButton({
  threadId,
  pinned,
  active,
  onTogglePin,
}: {
  threadId: string;
  pinned: boolean;
  active: boolean;
  onTogglePin: (threadId: string) => void;
}) {
  const { pick } = useT();
  const visibilityCls = pinned
    ? 'opacity-90 hover:opacity-100'
    : 'opacity-80 md:opacity-0 md:group-hover/row:opacity-100 md:group-focus-within/row:opacity-100 focus-visible:opacity-100';
  return (
    <button
      type="button"
      data-testid="sidebar-pin-btn"
      data-thread-id-target={threadId}
      data-pinned={pinned ? 'true' : 'false'}
      aria-pressed={pinned}
      aria-label={pinned ? pick('取消置顶', 'Unpin chat') : pick('置顶到常用', 'Pin to favorites')}
      title={pinned ? pick('取消置顶', 'Unpin') : pick('置顶到常用', 'Pin')}
      onClick={(e) => {
        e.stopPropagation();
        onTogglePin(threadId);
      }}
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${visibilityCls} ${
        active
          ? pinned
            ? 'bg-white/20 text-white hover:bg-white/30'
            : 'text-white/80 hover:bg-white/20 hover:text-white'
          : pinned
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)]/20'
            : 'text-[var(--ink-3)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
      }`}
    >
      <Pin size={12} className={pinned ? 'fill-current' : ''} aria-hidden="true" />
    </button>
  );
}

export function SidebarGroupMembersList({
  groupId,
  members,
  activeThreadId,
  dmOf,
  onSelectDm,
}: {
  groupId: string;
  members: Agent[];
  activeThreadId: string | null;
  dmOf: (agentId: string) => Thread | undefined;
  onSelectDm: (dmThreadId: string) => void;
}) {
  const { pick } = useT();
  if (members.length === 0) {
    return (
      <div
        data-testid="group-members-inline"
        data-group-id={groupId}
        className="mt-1 mb-1.5 ml-5 border-l border-[var(--sep)] pl-3 text-[11px] text-[var(--ink-3)]"
      >
        {pick('暂无成员', 'No members')}
      </div>
    );
  }
  return (
    <div
      data-testid="group-members-inline"
      data-group-id={groupId}
      className="mt-1 mb-1.5 ml-5 space-y-0.5 border-l border-[var(--sep)] pl-2.5"
    >
      {members.map((member) => {
        const dm = dmOf(member.id);
        const isActiveDm = Boolean(dm && dm.id === activeThreadId);
        const isWorking = member.status === 'working' || Boolean(dm && dm.typing.length > 0);
        const isWaiting = !isWorking && member.status === 'waiting';
        const roleText = member.profile?.summary || member.role;
        return (
          <button
            key={member.id}
            type="button"
            data-group-member-row="true"
            data-member-agent-id={member.id}
            data-member-dm-id={dm?.id || ''}
            disabled={!dm}
            onClick={(e) => {
              e.stopPropagation();
              if (dm) onSelectDm(dm.id);
            }}
            className={`flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition ${
              isActiveDm
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/25'
                : dm
                  ? 'text-[var(--ink)] hover:bg-[var(--fill-2)]'
                  : 'cursor-default opacity-60'
            }`}
          >
            <AgentAvatar
              name={member.name}
              rawId={member.rawId || member.id}
              grad={member.grad}
              size={24}
              status={member.status}
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[12.5px] font-medium">{member.name}</span>
                {isWorking && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--accent)]"
                    title={pick('工作中', 'Working')}
                  />
                )}
                {isWaiting && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff9500]"
                    title={pick('等待中', 'Waiting')}
                  />
                )}
              </span>
              {roleText && (
                <span className="block truncate text-[10.5px] text-[var(--ink-3)]">{roleText}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SidebarFoldToggleButton({
  hiddenCount,
  expanded,
  onToggle,
}: {
  hiddenCount: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { pick } = useT();
  return (
    <button
      type="button"
      data-testid="sidebar-dm-fold-toggle"
      aria-expanded={expanded}
      onClick={onToggle}
      className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--fill)]/70 px-3 py-1.5 text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
    >
      {expanded ? (
        <>
          <ChevronUp size={13} aria-hidden="true" />
          <span>{pick('收起低频成员', 'Collapse low-frequency members')}</span>
        </>
      ) : (
        <>
          <ChevronDown size={13} aria-hidden="true" />
          <span>{pick(`展开其余 ${hiddenCount} 位成员`, `Show ${hiddenCount} more members`)}</span>
        </>
      )}
    </button>
  );
}
