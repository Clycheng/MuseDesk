import { motion } from 'framer-motion';
import type { ThreadAttentionInfo } from '@musedesk/core';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { AttentionPrefix, QuickMarkReadButton, UnreadBadge } from '@/features/sidebar/SidebarAttentionControls';
import { SidebarDraftBadge } from '@/features/sidebar/SidebarDraftBadge';
import { SidebarPinButton } from '@/features/sidebar/SidebarGroupMembers';
import { formatSidebarDraftPreview } from '@/features/sidebar/sidebarPreview';
import { resolveSimpleDmSubtitle, type SimpleChatRowPickFn } from '@/features/sidebar/sidebarSimpleChatRowHelpers';
import { APPLE_SPRING } from '@/lib/constants';
import { useThreadDraft } from '@/lib/threadDrafts';
import type { Agent, Thread } from '@/types/musedesk';

export interface SidebarSimpleDmRowProps {
  agent: Agent;
  dm: Thread;
  info?: ThreadAttentionInfo;
  active: boolean;
  pinned: boolean;
  shortTime: string;
  dmPreviewText: (t?: Thread) => string;
  onSelectThread: (threadId: string) => void;
  onCloseSidebar: () => void;
  onTogglePin: (threadId: string, currentlyPinned?: boolean) => void;
  onMarkThreadRead: (threadId: string) => void;
  pick: SimpleChatRowPickFn;
}

export function SidebarSimpleDmRow({
  agent, dm, info, active, pinned, shortTime, dmPreviewText,
  onSelectThread, onCloseSidebar, onTogglePin, onMarkThreadRead, pick,
}: SidebarSimpleDmRowProps) {
  const subtitle = resolveSimpleDmSubtitle(agent, dm, info, dmPreviewText, pick);
  const draft = useThreadDraft(dm.hostId, dm.id);
  const showDraft = !active && info?.tier !== 1 && Boolean(draft.trim());

  return (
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
          data-thread-id={dm.id}
          onClick={() => { onSelectThread(dm.id); onCloseSidebar(); }}
          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
        >
          <span className="shrink-0">
            <AgentAvatar name={agent.name} rawId={agent.rawId || agent.id} grad={agent.grad} size={42} status={agent.status} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-1.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[14px] font-semibold">{agent.name}</span>
                <AIBadge active={active} />
              </span>
              {shortTime && (
                <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>{shortTime}</span>
              )}
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2">
              <span className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                <AttentionPrefix info={info} active={active} />
                {showDraft ? (
                  <>
                    <SidebarDraftBadge active={active} draft={draft} pick={pick} />
                    <span className="min-w-0 flex-1 truncate">{formatSidebarDraftPreview(draft)}</span>
                  </>
                ) : (
                  <>
                    {subtitle.kind === 'working' && (
                      <span className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${active ? 'bg-white' : 'bg-[var(--accent)]'}`} />
                    )}
                    <span className="min-w-0 flex-1 truncate">{subtitle.text}</span>
                  </>
                )}
              </span>
              <UnreadBadge info={info} active={active} />
            </span>
          </span>
        </button>
        <div className="shrink-0 self-start pt-2">
          <SidebarPinButton threadId={dm.id} pinned={pinned} active={active} onTogglePin={(id) => onTogglePin(id, pinned)} />
        </div>
      </div>
      <QuickMarkReadButton threadId={dm.id} info={info} active={active} onMarkThreadRead={onMarkThreadRead} />
    </div>
  );
}
