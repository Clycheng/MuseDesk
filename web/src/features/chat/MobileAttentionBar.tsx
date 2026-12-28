import { ArrowRight, BellRing } from 'lucide-react';
import type { AttentionKind, ThreadAttentionInfo } from '@musedesk/core';
import { useT } from '@/lib/i18n';

export function resolveMobileAttentionTarget(params: {
  tier1Total: number;
  tier1Items: ThreadAttentionInfo[];
  activeThreadId: string | null;
}): ThreadAttentionInfo | null {
  const { tier1Total, tier1Items, activeThreadId } = params;
  if (tier1Total <= 0 || tier1Items.length === 0) return null;
  if (activeThreadId && tier1Items.some((item) => item.threadId === activeThreadId)) {
    return null;
  }
  return tier1Items[0];
}

export function MobileAttentionBar({
  tier1Total,
  tier1Items,
  activeThreadId,
  onJumpToAttention,
}: {
  tier1Total: number;
  tier1Items: ThreadAttentionInfo[];
  activeThreadId: string | null;
  onJumpToAttention: (target: { threadId: string; kind?: AttentionKind }) => void;
}) {
  const { pick } = useT();
  const target = resolveMobileAttentionTarget({ tier1Total, tier1Items, activeThreadId });
  if (!target) return null;

  const isRed = Boolean(target.urgentRed);
  return (
    <div
      data-testid="mobile-attention-bar"
      data-target-thread-id={target.threadId}
      className="relative z-20 shrink-0 border-b border-[var(--sep)] bg-[var(--surface)] px-3 py-1.5 backdrop-blur-xl md:hidden"
    >
      <button
        type="button"
        data-testid="mobile-attention-jump-btn"
        onClick={() => onJumpToAttention({ threadId: target.threadId, kind: target.kind })}
        className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-semibold transition active:scale-[0.99] ${
          isRed
            ? 'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/30 dark:bg-[#3a1618] dark:text-[#fca5a5]'
            : 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/30 dark:bg-[#2e2412] dark:text-[#fcd34d]'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <BellRing size={14} className="shrink-0" aria-hidden="true" />
          <span className="truncate">
            {pick(
              `${tier1Total} 项待你拍板 · 点击直达`,
              `${tier1Total} item${tier1Total > 1 ? 's' : ''} awaiting sign-off · Tap to jump`,
            )}
          </span>
        </span>
        <ArrowRight size={14} className="shrink-0" aria-hidden="true" />
      </button>
    </div>
  );
}
