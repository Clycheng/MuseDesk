import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type { ComposerPickFn } from '@/features/composer/chatComposerHelpers';

export interface JumpToBottomButtonParams {
  showScrollBottom: boolean;
  activeThreadUnreadCount: number;
  scrollToBottom: (smooth?: boolean) => void;
  pick: ComposerPickFn;
}

export function renderJumpToBottomButton({
  showScrollBottom,
  activeThreadUnreadCount,
  scrollToBottom,
  pick,
}: JumpToBottomButtonParams) {
  return (
    <AnimatePresence>
      {showScrollBottom && (
        <motion.button
          type="button"
          data-testid="jump-to-bottom-btn"
          initial={{ opacity: 0, y: 10, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.9 }}
          transition={APPLE_SPRING}
          onClick={() => scrollToBottom(true)}
          aria-label={pick('回到底部', 'Jump to latest')}
          className={`absolute -top-11 right-2 z-20 inline-flex h-8.5 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-md backdrop-blur-xl transition ${
            activeThreadUnreadCount > 0
              ? 'bg-[var(--accent)] text-white shadow-[0_6px_16px_-4px_var(--accent)] hover:brightness-110'
              : 'border border-[var(--sep)] bg-[var(--surface-solid)]/95 text-[var(--ink)] hover:bg-[var(--fill)]'
          }`}
        >
          <ArrowDown size={13} />
          <span>
            {activeThreadUnreadCount > 0
              ? pick(
                  `${activeThreadUnreadCount} 条新消息`,
                  `${activeThreadUnreadCount} new ${activeThreadUnreadCount === 1 ? 'message' : 'messages'}`,
                )
              : pick('最新消息', 'Latest')}
          </span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

export interface BroadcastAllHintParams {
  showBroadcastAllHint: boolean;
  groupMemberCount: number;
  pick: ComposerPickFn;
}

export function renderBroadcastAllHint({
  showBroadcastAllHint,
  groupMemberCount,
  pick,
}: BroadcastAllHintParams) {
  if (!showBroadcastAllHint) return null;
  return (
    <div className="px-2 pt-1 pb-0.5">
      <span
        data-testid="mention-all-hint"
        className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/18 dark:text-amber-300"
      >
        {pick(`将依次唤醒 ${groupMemberCount} 位成员`, `Will notify ${groupMemberCount} members sequentially`)}
      </span>
    </div>
  );
}
