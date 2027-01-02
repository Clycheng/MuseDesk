import { motion } from 'framer-motion';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { APPLE_SPRING, getEngineDisplayName } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { useThreadDraft } from '@/lib/threadDrafts';
import type { ThreadAttentionInfo } from '@musedesk/core';
import type { Agent, Host, Thread } from '@/types/musedesk';
import { AttentionPrefix, QuickMarkReadButton, UnreadBadge } from '@/features/sidebar/SidebarAttentionControls';
import { SidebarDraftBadge } from '@/features/sidebar/SidebarDraftBadge';
import { GroupExpandToggleButton, SidebarGroupMembersList, SidebarPinButton } from '@/features/sidebar/SidebarGroupMembers';
import { formatSidebarDraftPreview, resolveDmPreviewText, resolveGroupLastText } from '@/features/sidebar/sidebarPreview';

export interface GeekAgentSidebarItem {
  a: Agent;
  dm: Thread | undefined;
  order: number;
  info: ThreadAttentionInfo | undefined;
}

export interface SidebarGeekGroupRowProps {
  g: Thread;
  active: boolean;
  activeThreadId: string | null;
  info: ThreadAttentionInfo | undefined;
  expanded: boolean;
  pinned: boolean;
  memberAgents: Agent[];
  agentById: (id: string) => Agent | undefined;
  dmOf: (agentId: string) => Thread | undefined;
  lastText: (t?: Thread) => string;
  onSelectThread: (threadId: string) => void;
  onCloseSidebar: () => void;
  onToggleExpand: (groupId: string) => void;
  onTogglePin: (threadId: string, currentlyPinned?: boolean) => void;
  onMarkThreadRead: (threadId: string) => void;
}

export function SidebarGeekGroupRow(props: SidebarGeekGroupRowProps) {
  const { pick } = useT();
  const { g, active, activeThreadId, info, expanded, pinned, memberAgents } = props;
  const draft = useThreadDraft(g.hostId, g.id);
  const showDraft = !active && info?.tier !== 1 && Boolean(draft.trim());
  const selectAndClose = (threadId: string) => {
    props.onSelectThread(threadId);
    props.onCloseSidebar();
  };
  return (
    <div className="mb-0.5">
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
            onClick={() => selectAndClose(g.id)}
            className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
          >
            <span className="shrink-0">
              <GroupAvatar threadId={g.rawId || g.id} members={memberAgents} fallbackName={g.name} size={42} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14.5px] font-semibold">{g.name}</span>
              <span className="mt-0.5 flex items-center justify-between gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <AttentionPrefix info={info} active={active} />
                  {showDraft && <SidebarDraftBadge active={active} draft={draft} pick={pick} />}
                  <span className={`min-w-0 flex-1 truncate text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                    {showDraft ? formatSidebarDraftPreview(draft) : g.typing.length > 0 ? `${props.agentById(g.typing[0])?.name || 'Agent'} 正在输入…` : resolveGroupLastText(g, props.lastText, props.agentById, pick, false)}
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
              onToggle={() => props.onToggleExpand(g.id)}
            />
            <SidebarPinButton
              threadId={g.id}
              pinned={pinned}
              active={active}
              onTogglePin={(id) => props.onTogglePin(id, pinned)}
            />
          </div>
        </div>
        <QuickMarkReadButton threadId={g.id} info={info} active={active} onMarkThreadRead={props.onMarkThreadRead} />
      </div>
      {expanded && (
        <SidebarGroupMembersList
          groupId={g.id}
          members={memberAgents}
          activeThreadId={activeThreadId}
          dmOf={props.dmOf}
          onSelectDm={selectAndClose}
        />
      )}
    </div>
  );
}

export interface SidebarGeekAgentRowProps {
  item: GeekAgentSidebarItem;
  activeHost: Host | null;
  activeThreadId: string | null;
  pinned: boolean;
  dmPreviewText: (t?: Thread) => string;
  onSelectThread: (threadId: string) => void;
  onCloseSidebar: () => void;
  onTogglePin: (threadId: string, currentlyPinned?: boolean) => void;
  onMarkThreadRead: (threadId: string) => void;
}

export function SidebarGeekAgentRow(props: SidebarGeekAgentRowProps) {
  const { pick } = useT();
  const { a, dm, info } = props.item;
  const draft = useThreadDraft(dm?.hostId, dm?.id);
  if (!dm) return null;
  const active = dm.id === props.activeThreadId;
  const showDraft = !active && info?.tier !== 1 && Boolean(draft.trim());
  const roleLine = a.profile?.summary || a.role;
  const previewLine = resolveDmPreviewText(dm, props.dmPreviewText, pick);
  const hasAttention = Boolean(info && info.kind !== 'none');
  const showStatusOrPreview = hasAttention || showDraft || (a.status === 'working' && dm.typing.length > 0) || Boolean(previewLine);

  return (
    <div className={`group/row relative mb-0.5 rounded-2xl transition ${active ? 'text-white' : 'hover:bg-[var(--fill-2)]'}`}>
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
            props.onSelectThread(dm.id);
            props.onCloseSidebar();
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
                {getEngineDisplayName(props.activeHost, a.engine)}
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
                  ) : showDraft ? (
                    <><SidebarDraftBadge active={active} draft={draft} pick={pick} /><span className="min-w-0 flex-1 truncate">{formatSidebarDraftPreview(draft)}</span></>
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
            pinned={props.pinned}
            active={active}
            onTogglePin={(id) => props.onTogglePin(id, props.pinned)}
          />
        </div>
      </div>
      <QuickMarkReadButton threadId={dm.id} info={info} active={active} onMarkThreadRead={props.onMarkThreadRead} />
    </div>
  );
}
