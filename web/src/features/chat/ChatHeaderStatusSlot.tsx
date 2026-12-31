import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { AttentionKind, ThreadAttentionInfo } from '@musedesk/core';
import { DynamicIsland } from '@/components/DynamicIsland';
import { SimpleStatusPill } from '@/components/SimpleStatusPill';
import type { Agent, Host, Thread } from '@/types/musedesk';

export interface ChatHeaderStatusSlotProps {
  authenticated: boolean;
  activeHost: Host | null;
  agents: Agent[];
  threads: Thread[];
  flashText: string | null;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  isSimple: boolean;
  tier1Total: number;
  tier1Items: ThreadAttentionInfo[];
  onJumpToAttention: (target: { threadId: string; kind?: AttentionKind }) => void;
  onOpenWizard: () => void;
  onOpenHostDetail: () => void;
  onOpenEngines: () => void;
  onRefreshQuota: () => void;
  onSelectThread: (tid: string) => void;
  onFlashOfflineSimple: () => void;
  onSwitchToGeek: () => void;
}

export function ChatHeaderStatusSlot(props: ChatHeaderStatusSlotProps) {
  const { pick } = useT();
  if (props.isSimple) {
    return (
      <SimpleStatusPill
        authenticated={props.authenticated} host={props.activeHost} agents={props.agents}
        threads={props.threads} flashText={props.flashText} wsStatus={props.wsStatus}
        tier1Items={props.tier1Items} onJumpToAttention={props.onJumpToAttention}
        onOpenWizard={props.onOpenWizard} onSelectThread={props.onSelectThread}
        onOfflineClick={props.onFlashOfflineSimple} onSwitchToGeek={props.onSwitchToGeek}
      />
    );
  }

  const top = props.tier1Items[0];
  const isRed = Boolean(top?.urgentRed);
  const showGeekPill = props.authenticated && Boolean(props.activeHost) && props.tier1Total > 0;
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {showGeekPill && (
        <button
          type="button"
          data-testid="geek-attention-pill"
          data-attention-kind={top?.kind}
          onClick={() => top && props.onJumpToAttention(top)}
          title={pick(`${props.tier1Total} 项待处理`, `${props.tier1Total} needs you`)}
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap transition hover:brightness-95 sm:px-2.5 ${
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
          <span className="tabular-nums sm:hidden">{props.tier1Total}</span>
          <span className="hidden sm:inline">{pick(`${props.tier1Total} 项待处理`, `${props.tier1Total} needs you`)}</span>
        </button>
      )}
      <DynamicIsland
        authenticated={props.authenticated} host={props.activeHost} agents={props.agents}
        flashText={props.flashText} wsStatus={props.wsStatus} probingEngines={props.probingEngines}
        onOpenWizard={props.onOpenWizard} onOpenHostDetail={props.onOpenHostDetail}
        onOpenEngines={props.onOpenEngines} onRefreshQuota={props.onRefreshQuota}
      />
    </div>
  );
}
