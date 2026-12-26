import { Check, Loader2 } from 'lucide-react';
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

  // Priority 5: pending approval on any agent of active host
  const waitingAgent = agents.find((a) => a.hostId === host.id && a.status === 'waiting');
  if (waitingAgent) {
    const targetThread = threads.find((t) => t.type === 'dm' && t.agentId === waitingAgent.id);
    return (
      <button
        type="button"
        data-simple-status-pill="waiting"
        onClick={() => {
          if (targetThread) onSelectThread?.(targetThread.id);
        }}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-amber-500/12 px-3 text-xs font-semibold whitespace-nowrap text-amber-800 ring-1 ring-amber-500/25 transition hover:bg-amber-500/18 dark:bg-amber-500/15 dark:text-amber-300"
      >
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-500" />
        <span>{pick('有操作等你确认', 'Approval needed')}</span>
      </button>
    );
  }

  // Normal online state: zero visual clutter
  return null;
}
