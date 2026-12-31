import { motion } from 'framer-motion';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import {
  AttentionPrefix,
  QuickMarkReadButton,
  UnreadBadge,
} from '@/features/sidebar/SidebarAttentionControls';
import {
  GroupExpandToggleButton,
  SidebarGroupMembersList,
  SidebarPinButton,
} from '@/features/sidebar/SidebarGroupMembers';
import { resolveDmPreviewText, resolveGroupLastText } from '@/features/sidebar/sidebarPreview';
import { APPLE_SPRING } from '@/lib/constants';
import type { Agent, Thread } from '@/types/musedesk';
import type { ThreadAttentionInfo } from '@musedesk/core';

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

function renderGroupPreview(
  g: Thread,
  lastText: (t?: Thread) => string,
  agentById: (id: string) => Agent | undefined,
  pick: (zh: string, en: string) => string,
): string {
  if (g.workflow) {
    const wf = g.workflow;
    const stepIdx = wf.currentStepIndex;
    const curStep = wf.steps[stepIdx];
    const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
    if (wf.status === 'waiting_approval') return pick(`第 ${stepIdx + 1} 步已完成`, `Step ${stepIdx + 1} done`);
    if (wf.status === 'blocked') return pick('质检超限，需要拍板', 'Review limit reached');
    if (wf.status === 'running') {
      return pick(
        `第 ${stepIdx + 1}/${wf.steps.length} 步 · ${ownerName}处理中`,
        `Step ${stepIdx + 1}/${wf.steps.length} · ${ownerName} working`,
      );
    }
    return (
      resolveGroupLastText(g, lastText, agentById, pick, true) ||
      pick(`自动化项目群 · ${wf.steps.length} 步流程`, `Automated Group · ${wf.steps.length} steps`)
    );
  }
  if (g.typing.length > 0) {
    return pick(
      `${agentById(g.typing[0])?.name || '成员'} 正在输入…`,
      `${agentById(g.typing[0])?.name || 'Member'} is typing…`,
    );
  }
  return resolveGroupLastText(g, lastText, agentById, pick, true);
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

  if (entry.kind === 'group') {
    const g = entry.thread;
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
              onClick={() => {
                onSelectThread(g.id);
                onCloseSidebar();
              }}
              className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
            >
              <span className="shrink-0">
                <GroupAvatar threadId={g.rawId || g.id} members={memberAgents} fallbackName={g.name} size={42} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-[14px] font-semibold">{g.name}</span>
                  {shortTime && (
                    <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                      {shortTime}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <AttentionPrefix info={info} active={active} />
                    <span
                      className={`min-w-0 flex-1 truncate text-xs ${
                        active
                          ? 'text-white/85'
                          : g.workflow?.status === 'waiting_approval'
                            ? 'font-medium text-amber-700 dark:text-amber-300'
                            : g.workflow?.status === 'blocked'
                              ? 'font-medium text-red-700 dark:text-red-300'
                              : g.workflow?.status === 'running'
                                ? 'font-medium text-[var(--accent)] dark:text-[#60a5fa]'
                                : 'text-[var(--ink-2)]'
                      }`}
                    >
                      {renderGroupPreview(g, lastText, agentById, pick)}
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
                onToggle={() => onToggleGroupExpand(g.id)}
              />
              <SidebarPinButton threadId={g.id} pinned={pinned} active={active} onTogglePin={(id) => onTogglePin(id, pinned)} />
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
  }

  const a = entry.agent;
  const dm = entry.thread;
  const previewLine = resolveDmPreviewText(dm, dmPreviewText, pick);
  const subLine = previewLine || a.profile?.summary || a.role;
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
          onClick={() => {
            onSelectThread(dm.id);
            onCloseSidebar();
          }}
          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 pl-2.5 text-left"
        >
          <span className="shrink-0">
            <AgentAvatar name={a.name} rawId={a.rawId || a.id} grad={a.grad} size={42} status={a.status} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-1.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[14px] font-semibold">{a.name}</span>
                <AIBadge active={active} />
              </span>
              {shortTime && (
                <span className={`shrink-0 text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[var(--ink-3)]'}`}>
                  {shortTime}
                </span>
              )}
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2">
              <span className={`flex min-w-0 flex-1 items-center gap-1.5 text-xs ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                <AttentionPrefix info={info} active={active} />
                {info?.tier === 1 ? (
                  <span className="min-w-0 flex-1 truncate">{subLine}</span>
                ) : a.status === 'working' && dm.typing.length > 0 ? (
                  <>
                    <span className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${active ? 'bg-white' : 'bg-[var(--accent)]'}`} />
                    <span className="min-w-0 flex-1 truncate">{pick('正在处理…', 'Working…')}</span>
                  </>
                ) : (
                  <span className="min-w-0 flex-1 truncate">{subLine}</span>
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
