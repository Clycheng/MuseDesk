import { motion } from 'framer-motion';
import type { ThreadAttentionInfo } from '@musedesk/core';
import { GroupAvatar } from '@/components/Avatar';
import { AttentionPrefix, QuickMarkReadButton, UnreadBadge } from '@/features/sidebar/SidebarAttentionControls';
import { SidebarDraftBadge } from '@/features/sidebar/SidebarDraftBadge';
import { GroupExpandToggleButton, SidebarGroupMembersList, SidebarPinButton } from '@/features/sidebar/SidebarGroupMembers';
import { formatSidebarDraftPreview } from '@/features/sidebar/sidebarPreview';
import { SidebarSimpleDmRow } from '@/features/sidebar/SidebarSimpleDmRow';
import { resolveSimpleGroupPreview, resolveSimpleGroupPreviewClass } from '@/features/sidebar/sidebarSimpleChatRowHelpers';
import { APPLE_SPRING } from '@/lib/constants';
import { useThreadDraft } from '@/lib/threadDrafts';
import type { Agent, Thread } from '@/types/musedesk';

export type SimpleMixedChatEntry =
  | { kind: 'group'; thread: Thread; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number }
  | { kind: 'dm'; thread: Thread; agent: Agent; info?: ThreadAttentionInfo; lastTs: number; busy: boolean; order: number };

export interface SidebarSimpleChatRowProps {
  entry: SimpleMixedChatEntry;
  activeThreadId: string | null;
  pinned: boolean;
  expanded: boolean;
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  lastText: (t?: Thread) => string;
  dmPreviewText: (t?: Thread) => string;
  formatShortTime: (ts: number) => string;
  onSelectThread: (threadId: string) => void;
  onCloseSidebar: () => void;
  onToggleGroupExpand: (groupId: string) => void;
  onTogglePin: (threadId: string, currentlyPinned?: boolean) => void;
  onMarkThreadRead: (threadId: string) => void;
  pick: (zh: string, en: string) => string;
}

export function SidebarSimpleChatRow(props: SidebarSimpleChatRowProps) {
  const {
    entry, activeThreadId, pinned, expanded, agentById, dmOf,
    lastText, dmPreviewText, formatShortTime,
    onSelectThread, onCloseSidebar, onToggleGroupExpand, onTogglePin, onMarkThreadRead, pick,
  } = props;
  const active = entry.thread.id === activeThreadId;
  const shortTime = formatShortTime(entry.lastTs || entry.thread.lastMessageAt || 0);
  const info = entry.info;
  const draft = useThreadDraft(entry.thread.hostId, entry.thread.id);

  if (entry.kind === 'dm') {
    return (
      <SidebarSimpleDmRow
        agent={entry.agent} dm={entry.thread} info={info} active={active} pinned={pinned}
        shortTime={shortTime} dmPreviewText={dmPreviewText} onSelectThread={onSelectThread}
        onCloseSidebar={onCloseSidebar} onTogglePin={onTogglePin} onMarkThreadRead={onMarkThreadRead} pick={pick}
      />
    );
  }

  const g = entry.thread;
  const showDraft = !active && info?.tier !== 1 && Boolean(draft.trim());
  const memberAgents = g.members.map((id) => agentById(id)).filter((a): a is Agent => Boolean(a));
  return (
    <div>
      <div className={`group/row relative rounded-2xl transition ${active ? 'text-white' : 'hover:bg-[var(--fill-2)]'}`}>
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
            onClick={() => { onSelectThread(g.id); onCloseSidebar(); }}
            className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
          >
            <span className="shrink-0">
              <GroupAvatar threadId={g.rawId || g.id} members={memberAgents} fallbackName={g.name} size={42} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-[14px] font-semibold">{g.name}</span>
                {shortTime && (
                  <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>{shortTime}</span>
                )}
              </span>
              <span className="mt-0.5 flex items-center justify-between gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <AttentionPrefix info={info} active={active} />
                  {showDraft && <SidebarDraftBadge active={active} draft={draft} pick={pick} />}
                  <span className={`min-w-0 flex-1 truncate text-xs ${showDraft ? 'text-[var(--ink-2)]' : resolveSimpleGroupPreviewClass(active, g.workflow?.status)}`}>
                    {showDraft ? formatSidebarDraftPreview(draft) : resolveSimpleGroupPreview(g, lastText, agentById, pick)}
                  </span>
                </span>
                <UnreadBadge info={info} active={active} />
              </span>
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-0.5 self-start pt-2">
            <GroupExpandToggleButton groupId={g.id} memberCount={g.members.length} expanded={expanded} active={active} onToggle={() => onToggleGroupExpand(g.id)} />
            <SidebarPinButton threadId={g.id} pinned={pinned} active={active} onTogglePin={(id) => onTogglePin(id, pinned)} />
          </div>
        </div>
        <QuickMarkReadButton threadId={g.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
      </div>
      {expanded && (
        <SidebarGroupMembersList
          groupId={g.id} members={memberAgents} activeThreadId={activeThreadId} dmOf={dmOf}
          onSelectDm={(dmId) => { onSelectThread(dmId); onCloseSidebar(); }}
        />
      )}
    </div>
  );
}
