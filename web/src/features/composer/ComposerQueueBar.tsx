import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, X, Zap } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { extractUserMessageFileRefs } from '@/lib/workspaceFiles';
import type { QueuedMessageItem } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';

export function ComposerQueueBar({
  items,
  isSimple,
  renderRefFileIcon,
  onSteerNow,
  onClearQueue,
  onRemoveItem,
}: {
  items: QueuedMessageItem[];
  isSimple: boolean;
  renderRefFileIcon: (file: ReferencedLocalFile, size?: number) => ReactNode;
  onSteerNow: () => void;
  onClearQueue: () => void;
  onRemoveItem: (messageId: string) => void;
}) {
  const { pick } = useT();

  return (
    <AnimatePresence>
      {items.length > 0 && (
        <motion.div
          data-testid="thread-queue-bar"
          initial={{ opacity: 0, y: 8, height: 0 }}
          animate={{ opacity: 1, y: 0, height: 'auto' }}
          exit={{ opacity: 0, y: 6, height: 0 }}
          transition={APPLE_SPRING}
          className="mb-2 overflow-hidden rounded-2xl border border-[var(--accent)]/25 bg-[var(--elevated)] px-3 py-2.5 shadow-md backdrop-blur-xl"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
              <Loader2 size={12} className="shrink-0 animate-spin" />
              <span>
                {pick(
                  `排队中 · ${items.length} 条（本轮结束后自动合并执行）`,
                  `Queued · ${items.length} (auto-coalesced after current turn)`,
                )}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onSteerNow}
                title={pick('中断当前轮并立即合并执行排队消息', 'Interrupt current turn and run queued messages now')}
                className="inline-flex h-6.5 items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
              >
                <Zap size={11} />
                <span>{pick('立即插队', 'Steer Now')}</span>
              </button>
              <button
                type="button"
                onClick={onClearQueue}
                className="inline-flex h-6.5 items-center rounded-full bg-[var(--fill)] px-2 text-[11px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                {pick('清空', 'Clear')}
              </button>
            </div>
          </div>
          <div className="max-h-[120px] space-y-1 overflow-y-auto pr-0.5">
            {items.map((qm, idx) => {
              const parsedQm = extractUserMessageFileRefs(qm.text || '');
              const hasQmRefs = parsedQm.refs.length > 0;
              const qmBody = hasQmRefs ? parsedQm.body : qm.text;
              return (
                <div
                  key={qm.id}
                  data-testid="queued-message-item"
                  className="flex items-center justify-between gap-2 rounded-xl bg-[var(--fill-2)]/85 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="shrink-0 font-mono text-[10.5px] font-bold text-[var(--ink-3)]">{idx + 1}.</span>
                    {hasQmRefs && (
                      <div className="flex shrink-0 items-center gap-1">
                        {parsedQm.refs.slice(0, 2).map((ref) => (
                          <span
                            key={ref.path}
                            data-testid="queued-file-ref-badge"
                            title={isSimple ? ref.name : ref.path}
                            className="inline-flex max-w-[120px] items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-200"
                          >
                            {renderRefFileIcon(ref, 10)}
                            <span className="truncate">{ref.name}</span>
                          </span>
                        ))}
                        {parsedQm.refs.length > 2 && (
                          <span className="shrink-0 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-200">
                            +{parsedQm.refs.length - 2}
                          </span>
                        )}
                      </div>
                    )}
                    <span className="truncate text-[var(--ink)]">{qmBody}</span>
                    {qm.attachmentCount ? (
                      <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                        📎 {qm.attachmentCount}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(qm.id)}
                    title={pick('撤回此排队消息', 'Cancel queued message')}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-[var(--fill-strong)] hover:text-red-500"
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
