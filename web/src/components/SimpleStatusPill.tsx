import { Check, Loader2 } from 'lucide-react';
import type { ThreadAttentionInfo } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { Agent, Host, Thread } from '@/types/musedesk';

export interface SimpleStatusPillProps {
  authenticated: boolean;
  host: Host | null;
  agents: Agent[];
  threads: Thread[];
  flashText: string | null;
  wsStatus?: WsConnectionStatus;
  tier1Items?: ThreadAttentionInfo[];
  onJumpToAttention?: (item: ThreadAttentionInfo) => void;
  onOpenAuth?: () => void;
  onOpenWizard?: () => void;
  onSelectThread?: (threadId: string) => void;
  onOfflineClick?: () => void;
  onSwitchToGeek?: () => void;
}

export function SimpleStatusPill({
  authenticated,
  host,
  agents,
  threads,
  flashText,
  wsStatus = 'connected',
  tier1Items,
  onJumpToAttention,
  onOpenAuth,
  onOpenWizard,
  onSelectThread,
  onOfflineClick,
  onSwitchToGeek,
}: SimpleStatusPillProps) {
  const { pick } = useT();

  // Priority 1: transient toast feedback
  if (flashText) {
    return (
      <div
        data-simple-status-pill="flash"
        className="inline-flex h-8 max-w-[168px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-2.5 text-xs font-medium text-[var(--ink)] shadow-xs ring-1 ring-[var(--sep)] sm:max-w-[260px]"
      >
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#30d158]/20 text-[#15803d] dark:text-[#4ade80]">
          <Check size={11} strokeWidth={3} />
        </span>
        <span className="min-w-0 truncate">{flashText}</span>
      </div>
    );
  }

  // Priority 2: not signed in
  if (!authenticated) {
    return (
      <button
        type="button"
        data-simple-status-pill="auth"
        onClick={() => onOpenAuth?.()}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold whitespace-nowrap text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)] dark:bg-[#60a5fa]" />
        <span>{pick('请先登录', 'Sign in')}</span>
      </button>
    );
  }

  // Priority 3: no paired computer
  if (!host) {
    return (
      <button
        type="button"
        data-simple-status-pill="no-host"
        onClick={() => onOpenWizard?.()}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold whitespace-nowrap text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)] dark:bg-[#60a5fa]" />
        <span>{pick('接入你的电脑', 'Connect computer')}</span>
      </button>
    );
  }

  // Priority 4: reconnecting or computer offline
  if (wsStatus === 'connecting' || wsStatus === 'reconnecting') {
    return (
      <div
        data-simple-status-pill="reconnecting"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-medium whitespace-nowrap text-[var(--ink-2)]"
      >
        <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)] dark:text-[#60a5fa]" />
        <span>{pick('正在连接…', 'Reconnecting…')}</span>
      </div>
    );
  }

  if (host.status !== 'online') {
    return (
      <button
        type="button"
        data-simple-status-pill="offline"
        onClick={() => {
          if (onOfflineClick) onOfflineClick();
          else onSwitchToGeek?.();
        }}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-amber-500/12 px-3 text-xs font-semibold whitespace-nowrap text-amber-800 ring-1 ring-amber-500/25 transition hover:bg-amber-500/18 dark:bg-amber-500/15 dark:text-amber-300"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
        <span>{pick('电脑离线', 'Offline')}</span>
      </button>
    );
  }

  // Priority 5: unified host-wide Tier 1 attention blockers (approval / workflow_gate / relay_paused)
  if (tier1Items !== undefined) {
    if (tier1Items.length === 0) {
      return null;
    }
    const top = tier1Items[0];
    const isRed = top.urgentRed;
    const count = tier1Items.length;
    const label =
      count === 1
        ? top.kind === 'workflow_gate'
          ? pick('1 项等你拍板', '1 sign-off needed')
          : top.kind === 'relay_paused'
            ? pick('1 处协作已暂停', '1 group paused')
            : pick('1 项等你确认', '1 approval needed')
        : pick(`有 ${count} 项待你处理`, `${count} items need you`);

    return (
      <button
        type="button"
        data-testid="simple-status-pill-attention"
        data-simple-status-pill="waiting"
        data-attention-kind={top.kind}
        onClick={() => {
          if (onJumpToAttention) {
            onJumpToAttention(top);
          } else {
            onSelectThread?.(top.threadId);
          }
        }}
        className={`inline-flex h-8 max-w-[144px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap transition hover:brightness-95 sm:max-w-[220px] sm:px-3 ${
          isRed
            ? 'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/35 dark:bg-[#3a1618] dark:text-[#fca5a5]'
            : 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full motion-safe:animate-pulse ${
            isRed ? 'bg-[#d92d20] dark:bg-[#fca5a5]' : 'bg-amber-600 dark:bg-[#fcd34d]'
          }`}
        />
        <span className="min-w-0 truncate">{label}</span>
      </button>
    );
  }

  // Legacy fallback if caller does not pass tier1Items
  const waitingThread = threads.find(
    (t) => t.hostId === host.id && t.messages.some((m) => Boolean(m.approval && !m.approval.done)),
  );
  if (waitingThread) {
    return (
      <button
        type="button"
        data-testid="simple-status-pill-attention"
        data-simple-status-pill="waiting"
        onClick={() => onSelectThread?.(waitingThread.id)}
        className="inline-flex h-8 max-w-[144px] shrink-0 items-center gap-1.5 rounded-full bg-[#fef3c7] px-2.5 text-xs font-semibold whitespace-nowrap text-[#92400e] ring-1 ring-amber-500/35 transition hover:brightness-95 sm:max-w-[220px] sm:px-3 dark:bg-[#2e2412] dark:text-[#fcd34d]"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600 motion-safe:animate-pulse dark:bg-[#fcd34d]" />
        <span className="min-w-0 truncate">{pick('1 项等你确认', '1 approval needed')}</span>
      </button>
    );
  }

  const waitingAgent = agents.find((a) => a.hostId === host.id && a.status === 'waiting');
  if (waitingAgent) {
    const targetThread =
      threads.find((t) => t.hostId === host.id && t.members.includes(waitingAgent.id) && t.messages.some((m) => m.approval && !m.approval.done)) ??
      threads.find((t) => t.type === 'dm' && t.agentId === waitingAgent.id);
    if (targetThread) {
      return (
        <button
          type="button"
          data-testid="simple-status-pill-attention"
          data-simple-status-pill="waiting"
          onClick={() => onSelectThread?.(targetThread.id)}
          className="inline-flex h-8 max-w-[144px] shrink-0 items-center gap-1.5 rounded-full bg-[#fef3c7] px-2.5 text-xs font-semibold whitespace-nowrap text-[#92400e] ring-1 ring-amber-500/35 transition hover:brightness-95 sm:max-w-[220px] sm:px-3 dark:bg-[#2e2412] dark:text-[#fcd34d]"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600 motion-safe:animate-pulse dark:bg-[#fcd34d]" />
          <span className="min-w-0 truncate">{pick('1 项等你确认', '1 approval needed')}</span>
        </button>
      );
    }
  }

  // Normal online state: zero visual clutter
  return null;
}
