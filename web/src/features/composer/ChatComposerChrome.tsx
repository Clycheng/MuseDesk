import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, History } from 'lucide-react';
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

export interface DraftStatusBarParams { hasDraft: boolean; onClearDraft: () => void; pick: ComposerPickFn; }

export function renderDraftStatusBar({ hasDraft, onClearDraft, pick }: DraftStatusBarParams) {
  if (!hasDraft) return null;
  return (
    <div data-testid="composer-draft-bar" className="mb-1 flex items-center justify-between gap-2 px-1.5 text-[11px] text-[var(--ink-3)]">
      <span>{pick('已保存本地草稿', 'Draft saved locally')}</span>
      <button
        type="button" data-testid="composer-clear-draft-btn" onClick={onClearDraft}
        aria-label={pick('清空当前会话草稿', 'Clear draft for current chat')}
        className="rounded-md px-1.5 py-0.5 font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
      >
        {pick('清空草稿', 'Clear draft')}
      </button>
    </div>
  );
}

export interface HistoryStatusBarParams { index: number; total: number; onRestore: () => void; pick: ComposerPickFn; }

export function renderHistoryStatusBar({ index, total, onRestore, pick }: HistoryStatusBarParams) {
  const cur = index + 1;
  return (
    <div data-testid="composer-history-bar" className="mb-1 flex flex-wrap items-center justify-between gap-2 px-1.5 text-[11px] text-[var(--ink-2)]">
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
          <History size={12} aria-hidden="true" />
          <span>{pick(`历史指令 ${cur}/${total}`, `History ${cur}/${total}`)}</span>
        </span>
        <span className="text-[var(--ink-3)]">{pick('↑↓ 切换 · Esc 还原', '↑↓ Browse · Esc Restore')}</span>
      </div>
      <button
        type="button" data-testid="composer-restore-history-btn" onClick={onRestore}
        aria-label={pick('退出历史并还原输入', 'Exit history and restore input')}
        className="rounded-md px-1.5 py-0.5 font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
      >
        {pick('还原输入', 'Restore input')}
      </button>
    </div>
  );
}
