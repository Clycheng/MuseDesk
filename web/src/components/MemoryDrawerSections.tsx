import { AnimatePresence, motion } from 'framer-motion';
import { Brain, ChevronDown, FileText, History } from 'lucide-react';
import { SLOT_META, SLOT_ORDER } from '@/components/memoryDrawerHelpers';
import { EpochRow, MemoryItemCard } from '@/components/MemoryItemCard';
import type { MemoryItem, MemorySlot, MemoryStatus, SessionEpoch, ThreadMemoryState } from '@/types/musedesk';

export function partitionMemoryItems(items: MemoryItem[]): { activeItems: MemoryItem[]; archivedItems: MemoryItem[] } {
  const activeItems: MemoryItem[] = [];
  const archivedItems: MemoryItem[] = [];
  for (const item of items) {
    if (item.status === 'archived') archivedItems.push(item);
    else activeItems.push(item);
  }
  return { activeItems, archivedItems };
}

export function countMemorySlots(items: MemoryItem[]): Record<MemorySlot, number> {
  const map: Record<MemorySlot, number> = { constraint: 0, decision: 0, dead_end: 0, working_set: 0, fact: 0, cursor: 0 };
  for (const item of items) {
    if (item.slot in map) map[item.slot] += 1;
  }
  return map;
}

export function filterAndSortMemoryItems(items: MemoryItem[], activeFilter: 'all' | MemorySlot): MemoryItem[] {
  const base = activeFilter === 'all' ? items : items.filter((item) => item.slot === activeFilter);
  return [...base].sort((a, b) => (a.locked !== b.locked ? (a.locked ? -1 : 1) : (b.updatedAt || 0) - (a.updatedAt || 0)));
}

export function sortMemoryEpochs(epochs: SessionEpoch[]): SessionEpoch[] {
  return [...epochs].sort((a, b) => b.epochNum - a.epochNum || (b.createdAt || 0) - (a.createdAt || 0));
}

export interface MemoryLedgerListSectionProps {
  statusTab: MemoryStatus;
  onChangeStatusTab: (tab: MemoryStatus) => void;
  activeCount: number;
  archivedCount: number;
  workspaceName?: string;
  injectedDocs: NonNullable<ThreadMemoryState['injectedDocs']>;
  docsOpen: boolean;
  onToggleDocsOpen: () => void;
  activeFilter: 'all' | MemorySlot;
  onChangeActiveFilter: (filter: 'all' | MemorySlot) => void;
  visiblePoolCount: number;
  slotCounts: Record<MemorySlot, number>;
  filteredItems: MemoryItem[];
  totalItemCount: number;
  onToggleLock: (id: string, locked: boolean) => void;
  onSetStatus?: (id: string, status: MemoryStatus) => void;
  onDelete: (id: string) => void;
}

const TAB_ACTIVE = 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs';
const TAB_IDLE = 'text-[var(--ink-2)] hover:text-[var(--ink)]';
const CHIP_ACTIVE = 'bg-[var(--ink)] text-[var(--surface-solid)]';

export function MemoryLedgerListSection({
  statusTab, onChangeStatusTab, activeCount, archivedCount, workspaceName, injectedDocs, docsOpen,
  onToggleDocsOpen, activeFilter, onChangeActiveFilter, visiblePoolCount, slotCounts,
  filteredItems, totalItemCount, onToggleLock, onSetStatus, onDelete,
}: MemoryLedgerListSectionProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-[var(--fill)] p-0.5 text-[11.5px] font-semibold">
          <button type="button" data-testid="memory-tab-active" onClick={() => onChangeStatusTab('active')} className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${statusTab === 'active' ? TAB_ACTIVE : TAB_IDLE}`}>
            <span>生效中（注入）</span>
            <span className="tabular-nums opacity-75">{activeCount}</span>
          </button>
          <button type="button" data-testid="memory-tab-archived" onClick={() => onChangeStatusTab('archived')} className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${statusTab === 'archived' ? TAB_ACTIVE : TAB_IDLE}`}>
            <span>已归档（停注）</span>
            <span className="tabular-nums opacity-75">{archivedCount}</span>
          </button>
        </div>
        {workspaceName && (
          <span className="rounded-full bg-[var(--fill-2)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--ink-2)]">空间：{workspaceName}</span>
        )}
      </div>

      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55">
        <button type="button" data-testid="memory-injected-docs-toggle" onClick={onToggleDocsOpen} className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ink)]">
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
                  <span className="min-w-0 truncate font-medium text-[var(--ink)]">{doc.pinned ? '📌 ' : ''}{doc.title}</span>
                  {doc.sourceEngine && <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] text-[var(--ink-2)]">{doc.sourceEngine}</span>}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" data-testid="memory-filter-all" onClick={() => onChangeActiveFilter('all')} className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${activeFilter === 'all' ? CHIP_ACTIVE : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'}`}>
          <span>全部</span>
          <span className="tabular-nums opacity-75">{visiblePoolCount}</span>
        </button>
        {SLOT_ORDER.map((slot) => {
          const meta = SLOT_META[slot];
          const count = slotCounts[slot];
          return (
            <button key={slot} type="button" data-testid={`memory-filter-${slot}`} onClick={() => onChangeActiveFilter(slot)} className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${activeFilter === slot ? CHIP_ACTIVE : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'}`}>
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
          <p className="mt-2.5 text-xs font-semibold text-[var(--ink-2)]">{totalItemCount === 0 ? '当前对话还没有记忆条目' : '这个分类下还没有内容'}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-3)]">对话里定下的规矩、方案和踩过的坑会自动记在这里，也可以在上面随时手动添加。</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredItems.map((item) => (
            <MemoryItemCard key={item.id} item={item} onToggleLock={onToggleLock} onSetStatus={onSetStatus} onDelete={onDelete} />
          ))}
        </div>
      )}
    </>
  );
}

export interface MemoryEpochsFooterProps {
  epochsOpen: boolean;
  onToggleEpochsOpen: () => void;
  sortedEpochs: SessionEpoch[];
}

export function MemoryEpochsFooter({ epochsOpen, onToggleEpochsOpen, sortedEpochs }: MemoryEpochsFooterProps) {
  return (
    <div className="border-t border-[var(--sep)] bg-[var(--fill-2)]/45">
      <button type="button" data-testid="memory-epochs-toggle" onClick={onToggleEpochsOpen} className="flex w-full items-center justify-between px-5 py-3 text-left transition hover:bg-[var(--fill-2)]" aria-expanded={epochsOpen}>
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
          <History size={14} className="text-[var(--ink-2)]" />
          <span>历史整理记录 ({sortedEpochs.length})</span>
        </span>
        <ChevronDown size={14} className={`text-[var(--ink-3)] transition-transform duration-200 ${epochsOpen ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence initial={false}>
        {epochsOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }} className="overflow-hidden">
            <div className="max-h-52 space-y-1.5 overflow-y-auto border-t border-[var(--sep)]/70 px-5 py-3">
              {sortedEpochs.length === 0 ? (
                <div className="py-3 text-center text-[11.5px] text-[var(--ink-3)]">还没有整理记录，当前是第 1 轮对话。</div>
              ) : (
                sortedEpochs.map((ep) => <EpochRow key={ep.id} epoch={ep} />)
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
