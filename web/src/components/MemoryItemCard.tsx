import { useState } from 'react';
import { AlertTriangle, Archive, ArchiveRestore, FileCode2, Lock, Trash2, Unlock } from 'lucide-react';
import {
  formatEpochReason,
  formatRelTime,
  SLOT_META,
  sourceLabel,
  sourcePillClass,
} from '@/components/memoryDrawerHelpers';
import type { MemoryItem, MemoryStatus, SessionEpoch } from '@/types/musedesk';

export function MemoryItemCard({
  item,
  onToggleLock,
  onSetStatus,
  onDelete,
}: {
  item: MemoryItem;
  onToggleLock: (id: string, locked: boolean) => void;
  onSetStatus?: (id: string, status: MemoryStatus) => void;
  onDelete: (id: string) => void;
}) {
  const meta = SLOT_META[item.slot] ?? SLOT_META.fact;
  const isArchived = item.status === 'archived';

  return (
    <div
      data-testid={`memory-item-${item.id}`}
      className={`group rounded-2xl p-3.5 transition ${
        item.locked
          ? 'bg-[var(--surface-solid)] ring-1 ring-rose-500/25 shadow-2xs dark:ring-rose-400/25'
          : 'bg-[var(--fill-2)]/85 ring-1 ring-black/4 hover:bg-[var(--fill-2)] dark:ring-white/6'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ${meta.badgeClass}`}
          >
            <span>{meta.emoji}</span>
            <span>{meta.label}</span>
          </span>

          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ${sourcePillClass(item.source)}`}
          >
            {sourceLabel(item.source)}
          </span>

          {item.stale && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle size={10} />
              <span>文件已变更</span>
            </span>
          )}
          {isArchived && (
            <span className="inline-flex items-center rounded-full bg-zinc-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-zinc-600 dark:text-zinc-300">
              已归档 · 不注入
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onSetStatus && (
            <button
              type="button"
              data-testid={isArchived ? 'memory-restore-btn' : 'memory-archive-btn'}
              onClick={() => onSetStatus(item.id, isArchived ? 'active' : 'archived')}
              title={isArchived ? '恢复生效（重新注入上下文）' : '归档（保留记录但不再注入上下文）'}
              aria-label={isArchived ? '恢复记忆条目' : '归档记忆条目'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-solid)] text-[var(--ink-3)] transition hover:bg-amber-500/12 hover:text-amber-700 dark:hover:text-amber-300"
            >
              {isArchived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
            </button>
          )}
          <button
            type="button"
            data-testid="memory-lock-btn"
            onClick={() => onToggleLock(item.id, !item.locked)}
            title={item.locked ? '取消锁定' : '锁定（新开一轮时永久保留）'}
            aria-label={item.locked ? '取消锁定' : '锁定记忆条目'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
              item.locked
                ? 'bg-rose-500/12 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400'
                : 'bg-[var(--surface-solid)] text-[var(--ink-3)] hover:text-[var(--ink)]'
            }`}
          >
            {item.locked ? <Lock size={12} /> : <Unlock size={12} />}
          </button>
          <button
            type="button"
            data-testid="memory-delete-btn"
            onClick={() => onDelete(item.id)}
            title="删除条目"
            aria-label="删除记忆条目"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-solid)] text-[var(--ink-3)] transition hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      <p className="mt-2 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--ink)]">
        {item.content}
      </p>

      {(item.filePath || Boolean(item.refSeq && item.refSeq > 0)) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--ink-3)]">
          {item.filePath && (
            <span
              className="inline-flex max-w-full items-center gap-1 truncate rounded-lg bg-[var(--surface-solid)] px-2 py-0.5 text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8"
              title={item.filePath}
            >
              <FileCode2 size={11} className="shrink-0 text-[var(--accent)]" />
              <span className="truncate">{item.filePath}</span>
            </span>
          )}
          {Boolean(item.refSeq && item.refSeq > 0) && (
            <span className="shrink-0 rounded-md bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] tabular-nums text-[var(--ink-2)]">
              [#{item.refSeq}]
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function EpochRow({ epoch }: { epoch: SessionEpoch }) {
  const [showSummary, setShowSummary] = useState(false);

  return (
    <div className="rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-black/5 dark:ring-white/8">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
            第 {epoch.epochNum} 轮
          </span>
          {epoch.engine && (
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
              {epoch.engine}
            </span>
          )}
          <span className="font-medium text-[var(--ink)]">{formatEpochReason(epoch.reason)}</span>
        </div>

        <span className="text-[10.5px] text-[var(--ink-3)]">{formatRelTime(epoch.createdAt)}</span>
      </div>

      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--ink-2)]">
        <div className="flex items-center gap-2.5 tabular-nums">
          <span>容量 {Math.round(epoch.contextPercent)}%</span>
          <span>·</span>
          <span>保留 {epoch.carriedCount} 条重点</span>
        </div>
        {epoch.summaryText && (
          <button
            type="button"
            data-testid={`memory-epoch-summary-toggle-${epoch.id}`}
            onClick={() => setShowSummary((v) => !v)}
            className="text-[10.5px] font-semibold text-[var(--accent)] hover:underline"
          >
            {showSummary ? '收起' : '摘要'}
          </button>
        )}
      </div>

      {showSummary && epoch.summaryText && (
        <div className="mt-1.5 rounded-lg bg-[var(--fill-2)] p-2 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--ink-2)]">
          {epoch.summaryText}
        </div>
      )}
    </div>
  );
}
