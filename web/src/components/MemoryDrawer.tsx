import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Brain, RefreshCw, X } from 'lucide-react';
import {
  countMemorySlots,
  filterAndSortMemoryItems,
  MemoryEpochsFooter,
  MemoryLedgerListSection,
  partitionMemoryItems,
  sortMemoryEpochs,
} from '@/components/MemoryDrawerSections';
import { MemoryHealthPanel } from '@/components/MemoryHealthPanel';
import { APPLE_SPRING } from '@/lib/constants';
import type { MemorySlot, MemoryStatus, ThreadMemoryState } from '@/types/musedesk';

export interface MemoryDrawerProps {
  open: boolean;
  onClose: () => void;
  threadId: string | null;
  threadName?: string;
  workspaceName?: string;
  memory?: ThreadMemoryState;
  handoffLoading?: boolean;
  onRefresh: () => void;
  onUpsert: (payload: { id?: string; slot: MemorySlot; content: string; locked?: boolean }) => void;
  onDelete: (id: string) => void;
  onToggleLock: (id: string, locked: boolean) => void;
  onSetStatus?: (id: string, status: MemoryStatus) => void;
  onHandoff: () => void;
  onToggleAutoHandoff: (enabled: boolean) => void;
}

export function MemoryDrawer({
  open, onClose, threadId, threadName, workspaceName, memory, handoffLoading = false,
  onRefresh, onUpsert, onDelete, onToggleLock, onSetStatus, onHandoff, onToggleAutoHandoff,
}: MemoryDrawerProps) {
  const [quickSlot, setQuickSlot] = useState<MemorySlot>('constraint');
  const [draft, setDraft] = useState('');
  const [statusTab, setStatusTab] = useState<MemoryStatus>('active');
  const [activeFilter, setActiveFilter] = useState<'all' | MemorySlot>('all');
  const [epochsOpen, setEpochsOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);

  const resetLocalState = () => {
    setDraft(''); setQuickSlot('constraint'); setStatusTab('active');
    setActiveFilter('all'); setEpochsOpen(false); setDocsOpen(false);
  };

  useEffect(() => { resetLocalState(); }, [threadId]);

  useEffect(() => {
    if (!open) { resetLocalState(); return; }
    if (typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const items = memory?.items ?? [];
  const epochs = memory?.epochs ?? [];
  const health = memory?.health;
  const injectedDocs = memory?.injectedDocs ?? [];

  const { activeItems, archivedItems } = useMemo(() => partitionMemoryItems(items), [items]);
  const visiblePool = statusTab === 'archived' ? archivedItems : activeItems;
  const slotCounts = useMemo(() => countMemorySlots(visiblePool), [visiblePool]);
  const filteredItems = useMemo(() => filterAndSortMemoryItems(visiblePool, activeFilter), [visiblePool, activeFilter]);
  const sortedEpochs = useMemo(() => sortMemoryEpochs(epochs), [epochs]);

  const handleQuickAdd = () => {
    const content = draft.trim();
    if (!content || !threadId) return;
    onUpsert({ slot: quickSlot, content, locked: quickSlot === 'constraint' });
    setDraft('');
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          className="fixed inset-0 z-[70] bg-black/28 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            className="absolute top-3 right-3 bottom-3 flex w-[min(500px,calc(100%-24px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.32)] ring-1 ring-black/6 dark:ring-white/10"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Brain size={17} />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-[16px] font-semibold tracking-tight text-[var(--ink)]">对话记忆</h2>
                  <p className="truncate text-[11.5px] text-[var(--ink-2)]">{threadName || (threadId ? `会话 ${threadId}` : '未选择对话')}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button type="button" onClick={onRefresh} disabled={!threadId} title="刷新对话记忆" aria-label="刷新对话记忆" className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:opacity-40">
                  <RefreshCw size={14} />
                </button>
                <button type="button" onClick={onClose} aria-label="关闭" className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]">
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <MemoryHealthPanel
                threadId={threadId}
                health={health}
                handoffLoading={handoffLoading}
                quickSlot={quickSlot}
                draft={draft}
                onChangeQuickSlot={setQuickSlot}
                onChangeDraft={setDraft}
                onQuickAdd={handleQuickAdd}
                onHandoff={onHandoff}
                onToggleAutoHandoff={onToggleAutoHandoff}
              />
              {MemoryLedgerListSection({
                statusTab, onChangeStatusTab: setStatusTab, activeCount: activeItems.length,
                archivedCount: archivedItems.length, workspaceName, injectedDocs, docsOpen,
                onToggleDocsOpen: () => setDocsOpen((v) => !v), activeFilter,
                onChangeActiveFilter: setActiveFilter, visiblePoolCount: visiblePool.length,
                slotCounts, filteredItems, totalItemCount: items.length,
                onToggleLock, onSetStatus, onDelete,
              })}
            </div>

            {MemoryEpochsFooter({ epochsOpen, onToggleEpochsOpen: () => setEpochsOpen((v) => !v), sortedEpochs })}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
