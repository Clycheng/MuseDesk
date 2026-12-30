import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Brain, ChevronDown, FileText, History, RefreshCw, X } from 'lucide-react';
import { SLOT_META, SLOT_ORDER } from '@/components/memoryDrawerHelpers';
import { MemoryHealthPanel } from '@/components/MemoryHealthPanel';
import { EpochRow, MemoryItemCard } from '@/components/MemoryItemCard';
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
  open,
  onClose,
  threadId,
  threadName,
  workspaceName,
  memory,
  handoffLoading = false,
  onRefresh,
  onUpsert,
  onDelete,
  onToggleLock,
  onSetStatus,
  onHandoff,
  onToggleAutoHandoff,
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

  const activeItems = useMemo(() => items.filter((it) => (it.status ?? 'active') !== 'archived'), [items]);
  const archivedItems = useMemo(() => items.filter((it) => it.status === 'archived'), [items]);
  const visiblePool = statusTab === 'archived' ? archivedItems : activeItems;

  const slotCounts = useMemo(() => {
    const map: Record<MemorySlot, number> = { constraint: 0, decision: 0, dead_end: 0, working_set: 0, fact: 0, cursor: 0 };
    for (const item of visiblePool) { if (item.slot in map) map[item.slot] += 1; }
    return map;
  }, [visiblePool]);

  const filteredItems = useMemo(() => {
    const base = activeFilter === 'all' ? visiblePool : visiblePool.filter((item) => item.slot === activeFilter);
    return [...base].sort((a, b) => (a.locked !== b.locked ? (a.locked ? -1 : 1) : (b.updatedAt || 0) - (a.updatedAt || 0)));
  }, [visiblePool, activeFilter]);

  const sortedEpochs = useMemo(
    () => [...epochs].sort((a, b) => b.epochNum - a.epochNum || (b.createdAt || 0) - (a.createdAt || 0)),
    [epochs],
  );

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
                  <p className="truncate text-[11.5px] text-[var(--ink-2)]">
                    {threadName || (threadId ? `会话 ${threadId}` : '未选择对话')}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={!threadId}
                  title="刷新对话记忆"
                  aria-label="刷新对话记忆"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:opacity-40"
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                >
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-[var(--fill)] p-0.5 text-[11.5px] font-semibold">
                  <button
                    type="button"
                    data-testid="memory-tab-active"
                    onClick={() => setStatusTab('active')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${statusTab === 'active' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
                  >
                    <span>生效中（注入）</span>
                    <span className="tabular-nums opacity-75">{activeItems.length}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="memory-tab-archived"
                    onClick={() => setStatusTab('archived')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${statusTab === 'archived' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
                  >
                    <span>已归档（停注）</span>
                    <span className="tabular-nums opacity-75">{archivedItems.length}</span>
                  </button>
                </div>

                {workspaceName && (
                  <span className="rounded-full bg-[var(--fill-2)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--ink-2)]">
                    空间：{workspaceName}
                  </span>
                )}
              </div>

              <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55">
                <button
                  type="button"
                  data-testid="memory-injected-docs-toggle"
                  onClick={() => setDocsOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ink)]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <FileText size={13.5} className="text-[var(--accent)]" />
                    <span>本轮注入的同空间文档 ({injectedDocs.length})</span>
                  </span>
                  <ChevronDown size={13.5} className={`text-[var(--ink-3)] transition-transform ${docsOpen ? 'rotate-180' : ''}`} />
                </button>
                {docsOpen && (
                  <div className="space-y-1.5 border-t border-[var(--sep)]/70 px-3.5 py-2.5 text-[11.5px]">
                    {injectedDocs.length === 0 ? (
                      <div className="text-[var(--ink-3)]">当前空间无自动注入文档（跨空间文档已硬隔离）。</div>
                    ) : (
                      injectedDocs.map((doc) => (
                        <div key={doc.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-solid)] px-2.5 py-1.5">
                          <span className="min-w-0 truncate font-medium text-[var(--ink)]">
                            {doc.pinned ? '📌 ' : ''}{doc.title}
                          </span>
                          {doc.sourceEngine && (
                            <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] text-[var(--ink-2)]">
                              {doc.sourceEngine}
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="memory-filter-all"
                  onClick={() => setActiveFilter('all')}
                  className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${activeFilter === 'all' ? 'bg-[var(--ink)] text-[var(--surface-solid)]' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'}`}
                >
                  <span>全部</span>
                  <span className="tabular-nums opacity-75">{visiblePool.length}</span>
                </button>

                {SLOT_ORDER.map((slot) => {
                  const meta = SLOT_META[slot];
                  const count = slotCounts[slot];
                  return (
                    <button
                      key={slot}
                      type="button"
                      data-testid={`memory-filter-${slot}`}
                      onClick={() => setActiveFilter(slot)}
                      className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${activeFilter === slot ? 'bg-[var(--ink)] text-[var(--surface-solid)]' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'}`}
                    >
                      <span>{meta.emoji}</span>
                      <span>{meta.label}</span>
                      {count > 0 && <span className="tabular-nums opacity-75">{count}</span>}
                    </button>
                  );
                })}
              </div>

              {filteredItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--sep)] px-5 py-10 text-center">
                  <Brain size={24} className="mx-auto text-[var(--ink-3)] opacity-60" />
                  <p className="mt-2.5 text-xs font-semibold text-[var(--ink-2)]">
                    {items.length === 0 ? '当前对话还没有记忆条目' : '这个分类下还没有内容'}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-3)]">
                    对话里定下的规矩、方案和踩过的坑会自动记在这里，也可以在上面随时手动添加。
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredItems.map((item) => (
                    <MemoryItemCard
                      key={item.id}
                      item={item}
                      onToggleLock={onToggleLock}
                      onSetStatus={onSetStatus}
                      onDelete={onDelete}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[var(--sep)] bg-[var(--fill-2)]/45">
              <button
                type="button"
                data-testid="memory-epochs-toggle"
                onClick={() => setEpochsOpen((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-3 text-left transition hover:bg-[var(--fill-2)]"
                aria-expanded={epochsOpen}
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                  <History size={14} className="text-[var(--ink-2)]" />
                  <span>历史整理记录 ({sortedEpochs.length})</span>
                </span>
                <ChevronDown size={14} className={`text-[var(--ink-3)] transition-transform duration-200 ${epochsOpen ? 'rotate-180' : ''}`} />
              </button>

              <AnimatePresence initial={false}>
                {epochsOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                    className="overflow-hidden"
                  >
                    <div className="max-h-52 space-y-1.5 overflow-y-auto border-t border-[var(--sep)]/70 px-5 py-3">
                      {sortedEpochs.length === 0 ? (
                        <div className="py-3 text-center text-[11.5px] text-[var(--ink-3)]">
                          还没有整理记录，当前是第 1 轮对话。
                        </div>
                      ) : (
                        sortedEpochs.map((ep) => <EpochRow key={ep.id} epoch={ep} />)
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
