import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Brain,
  ChevronDown,
  FileCode2,
  History,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type {
  MemoryItem,
  MemorySlot,
  MemorySource,
  SessionEpoch,
  ThreadMemoryState,
} from '@/types/musedesk';

export interface MemoryDrawerProps {
  open: boolean;
  onClose: () => void;
  threadId: string | null;
  threadName?: string;
  memory?: ThreadMemoryState;
  handoffLoading?: boolean;
  onRefresh: () => void;
  onUpsert: (payload: { id?: string; slot: MemorySlot; content: string; locked?: boolean }) => void;
  onDelete: (id: string) => void;
  onToggleLock: (id: string, locked: boolean) => void;
  onHandoff: () => void;
  onToggleAutoHandoff: (enabled: boolean) => void;
}

interface SlotMeta {
  slot: MemorySlot;
  emoji: string;
  label: string;
  placeholder: string;
  badgeClass: string;
}

const SLOT_ORDER: MemorySlot[] = [
  'constraint',
  'decision',
  'dead_end',
  'working_set',
  'fact',
  'cursor',
];

const QUICK_ADD_SLOTS: MemorySlot[] = ['constraint', 'decision', 'dead_end', 'cursor'];

const SLOT_META: Record<MemorySlot, SlotMeta> = {
  constraint: {
    slot: 'constraint',
    emoji: '🔴',
    label: '红线',
    placeholder: '钉住一条硬性红线（例：严禁修改线上数据库 schema）…',
    badgeClass:
      'bg-rose-500/12 text-rose-700 ring-rose-500/20 dark:bg-rose-500/18 dark:text-rose-300 dark:ring-rose-400/25',
  },
  decision: {
    slot: 'decision',
    emoji: '🧭',
    label: '决策',
    placeholder: '记录关键架构或产品决策（例：鉴权统一走 JWT Cookie）…',
    badgeClass:
      'bg-sky-500/12 text-sky-700 ring-sky-500/20 dark:bg-sky-500/18 dark:text-sky-300 dark:ring-sky-400/25',
  },
  dead_end: {
    slot: 'dead_end',
    emoji: '🚧',
    label: '避坑',
    placeholder: '记下已证伪方案，防止换血后重踩（例：方案 A 存在死锁）…',
    badgeClass:
      'bg-amber-500/12 text-amber-800 ring-amber-500/20 dark:bg-amber-500/18 dark:text-amber-300 dark:ring-amber-400/25',
  },
  working_set: {
    slot: 'working_set',
    emoji: '📁',
    label: '热文件',
    placeholder: '登记当前核心改动文件路径…',
    badgeClass:
      'bg-indigo-500/12 text-indigo-700 ring-indigo-500/20 dark:bg-indigo-500/18 dark:text-indigo-300 dark:ring-indigo-400/25',
  },
  fact: {
    slot: 'fact',
    emoji: '✅',
    label: '事实',
    placeholder: '记录已验证的客观事实或接口约束…',
    badgeClass:
      'bg-emerald-500/12 text-emerald-700 ring-emerald-500/20 dark:bg-emerald-500/18 dark:text-emerald-300 dark:ring-emerald-400/25',
  },
  cursor: {
    slot: 'cursor',
    emoji: '📍',
    label: '进度',
    placeholder: '记下当前进度锚点与下一步（例：已完成 Wave 1，待接前端）…',
    badgeClass:
      'bg-violet-500/12 text-violet-700 ring-violet-500/20 dark:bg-violet-500/18 dark:text-violet-300 dark:ring-violet-400/25',
  },
};

function sourceLabel(source: MemorySource): string {
  switch (source) {
    case 'user_locked':
      return '已锁定';
    case 'user_explicit':
      return '用户强调';
    case 'tool_verified':
      return '工具实证';
    case 'auto_extracted':
      return '自动提取';
    default:
      return source;
  }
}

function sourcePillClass(source: MemorySource): string {
  switch (source) {
    case 'user_locked':
      return 'bg-rose-500/10 text-rose-700 dark:text-rose-300';
    case 'user_explicit':
      return 'bg-[var(--accent-soft)] text-[var(--accent)]';
    case 'tool_verified':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'auto_extracted':
    default:
      return 'bg-[var(--fill)] text-[var(--ink-2)]';
  }
}

function formatTokenCount(n: number): string {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

function formatRelTime(ts: number): string {
  if (!ts) return '';
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const diff = Date.now() - ms;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatEpochReason(reason: string): string {
  const normalized = (reason || '').trim().toLowerCase();
  switch (normalized) {
    case 'manual':
      return '手动换血';
    case 'auto_safepoint':
    case 'auto_threshold':
    case 'auto_soft':
    case 'auto_hard':
      return '安全点自动换血';
    case 'native_compaction_rescue':
      return '原生压缩紧急抢救';
    case 'compaction_rescue':
    case 'rescue':
      return '压缩护盾抢救';
    case 'engine_switch':
      return '引擎切换交接';
    case 'init':
      return '初始世代';
    default:
      if (!reason || /^[a-z0-9_]+$/i.test(reason.trim())) {
        return '上下文交接';
      }
      return reason;
  }
}

export function MemoryDrawer({
  open,
  onClose,
  threadId,
  threadName,
  memory,
  handoffLoading = false,
  onRefresh,
  onUpsert,
  onDelete,
  onToggleLock,
  onHandoff,
  onToggleAutoHandoff,
}: MemoryDrawerProps) {
  const [quickSlot, setQuickSlot] = useState<MemorySlot>('constraint');
  const [draft, setDraft] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | MemorySlot>('all');
  const [epochsOpen, setEpochsOpen] = useState(false);

  useEffect(() => {
    setDraft('');
    setQuickSlot('constraint');
    setActiveFilter('all');
    setEpochsOpen(false);
  }, [threadId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const items = memory?.items ?? [];
  const epochs = memory?.epochs ?? [];
  const health = memory?.health;

  const usedPercent = Math.max(0, Math.min(100, Math.round(health?.usedPercent ?? 0)));
  const contextTokens = health?.contextTokens ?? 0;
  const contextWindow = health?.contextWindow ?? 200_000;
  const epochNum = health?.epochNum ?? 1;
  const autoHandoff = health?.autoHandoff ?? true;
  const softThreshold =
    health?.softThreshold && health.softThreshold > 0 ? Math.round(health.softThreshold) : 70;
  const rawHardThreshold =
    health?.hardThreshold && health.hardThreshold > 0 ? Math.round(health.hardThreshold) : 78;
  const hardThreshold = Math.max(rawHardThreshold, softThreshold + 1);
  const compactionRescues = health?.compactionRescues ?? 0;

  const barColorClass =
    usedPercent >= hardThreshold
      ? 'bg-rose-500'
      : usedPercent >= softThreshold
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  const pctTextClass =
    usedPercent >= hardThreshold
      ? 'text-rose-600 dark:text-rose-400'
      : usedPercent >= softThreshold
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  const slotCounts = useMemo(() => {
    const map: Record<MemorySlot, number> = {
      constraint: 0,
      decision: 0,
      dead_end: 0,
      working_set: 0,
      fact: 0,
      cursor: 0,
    };
    for (const item of items) {
      if (item.slot in map) {
        map[item.slot] += 1;
      }
    }
    return map;
  }, [items]);

  const filteredItems = useMemo(() => {
    const base = activeFilter === 'all' ? items : items.filter((item) => item.slot === activeFilter);
    return [...base].sort((a, b) => {
      if (a.locked !== b.locked) return a.locked ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }, [items, activeFilter]);

  const sortedEpochs = useMemo(
    () => [...epochs].sort((a, b) => b.epochNum - a.epochNum || (b.createdAt || 0) - (a.createdAt || 0)),
    [epochs],
  );

  const handleQuickAdd = () => {
    const content = draft.trim();
    if (!content || !threadId) return;
    onUpsert({
      slot: quickSlot,
      content,
      locked: quickSlot === 'constraint',
    });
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
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[70] bg-black/28 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            className="absolute top-3 right-3 bottom-3 flex w-[min(500px,calc(100%-24px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.32)] ring-1 ring-black/6 dark:ring-white/10"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Brain size={17} />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-[16px] font-semibold tracking-tight text-[var(--ink)]">
                    工作记忆 · 防失忆账本
                  </h2>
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
                  title="刷新工作记忆"
                  aria-label="刷新工作记忆"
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

            {/* Scrollable Main Area */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Top Health Card */}
              <div className="rounded-2xl bg-[var(--fill-2)] p-4 ring-1 ring-black/4 dark:ring-white/8">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--ink)]">上下文窗口</span>
                    <span className="inline-flex items-center rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/10">
                      Epoch #{epochNum}
                    </span>
                    {compactionRescues > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck size={11} />
                        护盾 {compactionRescues}
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className={`text-sm font-bold ${pctTextClass}`}>
                      {health?.estimated ? '~' : ''}
                      {usedPercent}%
                    </span>
                    <span className="font-mono text-[11px] text-[var(--ink-3)]">
                      {formatTokenCount(contextTokens)} / {formatTokenCount(contextWindow)}
                    </span>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--fill)]">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${barColorClass}`}
                    style={{ width: `${Math.max(usedPercent, usedPercent > 0 ? 3 : 0)}%` }}
                  />
                </div>

                {/* Primary Handoff Action + Auto-Handoff Switch */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
                  <button
                    type="button"
                    disabled={!threadId || handoffLoading}
                    onClick={onHandoff}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition hover:brightness-105 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {handoffLoading ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Zap size={13} className="fill-current" />
                    )}
                    <span>{handoffLoading ? '正在无损换血…' : '⚡ 立即无损换血'}</span>
                  </button>

                  <label className="inline-flex cursor-pointer items-center gap-2 select-none">
                    <span className="text-[11.5px] font-medium text-[var(--ink-2)]">
                      安全点自动换血 (≥{hardThreshold}%)
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoHandoff}
                      disabled={!threadId}
                      onClick={() => onToggleAutoHandoff(!autoHandoff)}
                      className={`relative inline-flex h-5.5 w-9.5 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-45 ${
                        autoHandoff ? 'bg-[#34c759]' : 'bg-[var(--fill-strong)]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                          autoHandoff ? 'translate-x-4.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </label>
                </div>
              </div>

              {/* Quick-Add Bar */}
              <div className="space-y-2 rounded-2xl bg-[var(--fill-2)]/70 p-3 ring-1 ring-black/4 dark:ring-white/6">
                <div className="flex flex-wrap items-center gap-1">
                  {QUICK_ADD_SLOTS.map((slot) => {
                    const meta = SLOT_META[slot];
                    const active = quickSlot === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setQuickSlot(slot)}
                        className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${
                          active
                            ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs ring-1 ring-black/8 dark:ring-white/12'
                            : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <span>{meta.emoji}</span>
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleQuickAdd();
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={!threadId}
                    placeholder={SLOT_META[quickSlot].placeholder}
                    className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] outline-none ring-1 ring-black/6 transition focus:ring-2 focus:ring-[var(--accent)] disabled:opacity-50 dark:ring-white/10"
                  />
                  <button
                    type="submit"
                    disabled={!threadId || !draft.trim()}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-105 active:scale-[0.98] disabled:opacity-40"
                  >
                    <Plus size={14} />
                    <span>记入</span>
                  </button>
                </form>
              </div>

              {/* Slot Filter Tabs */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveFilter('all')}
                  className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${
                    activeFilter === 'all'
                      ? 'bg-[var(--ink)] text-[var(--surface-solid)]'
                      : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
                  }`}
                >
                  <span>全部</span>
                  <span className="tabular-nums opacity-75">{items.length}</span>
                </button>

                {SLOT_ORDER.map((slot) => {
                  const meta = SLOT_META[slot];
                  const count = slotCounts[slot];
                  const active = activeFilter === slot;
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => setActiveFilter(slot)}
                      className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition ${
                        active
                          ? 'bg-[var(--ink)] text-[var(--surface-solid)]'
                          : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <span>{meta.emoji}</span>
                      <span>{meta.label}</span>
                      {count > 0 && <span className="tabular-nums opacity-75">{count}</span>}
                    </button>
                  );
                })}
              </div>

              {/* Memory Item Cards */}
              {filteredItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--sep)] px-5 py-10 text-center">
                  <Brain size={24} className="mx-auto text-[var(--ink-3)] opacity-60" />
                  <p className="mt-2.5 text-xs font-semibold text-[var(--ink-2)]">
                    {items.length === 0 ? '当前对话尚无工作记忆条目' : '该分类下暂无记忆条目'}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-3)]">
                    对话中的关键红线、架构决策与避坑结论会自动沉淀于此，也可在上方 2 秒手动钉选。
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredItems.map((item) => (
                    <MemoryItemCard
                      key={item.id}
                      item={item}
                      onToggleLock={onToggleLock}
                      onDelete={onDelete}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Collapsible Footer Section: Session Epochs */}
            <div className="border-t border-[var(--sep)] bg-[var(--fill-2)]/45">
              <button
                type="button"
                onClick={() => setEpochsOpen((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-3 text-left transition hover:bg-[var(--fill-2)]"
                aria-expanded={epochsOpen}
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                  <History size={14} className="text-[var(--ink-2)]" />
                  <span>换血世代记录 ({sortedEpochs.length})</span>
                </span>
                <ChevronDown
                  size={14}
                  className={`text-[var(--ink-3)] transition-transform duration-200 ${
                    epochsOpen ? 'rotate-180' : ''
                  }`}
                />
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
                          暂无换血记录，当前处于首个世代。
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

function MemoryItemCard({
  item,
  onToggleLock,
  onDelete,
}: {
  item: MemoryItem;
  onToggleLock: (id: string, locked: boolean) => void;
  onDelete: (id: string) => void;
}) {
  const meta = SLOT_META[item.slot] ?? SLOT_META.fact;

  return (
    <div
      className={`group rounded-2xl p-3.5 transition ${
        item.locked
          ? 'bg-[var(--surface-solid)] ring-1 ring-rose-500/25 shadow-2xs dark:ring-rose-400/25'
          : 'bg-[var(--fill-2)]/85 ring-1 ring-black/4 hover:bg-[var(--fill-2)] dark:ring-white/6'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* Slot Badge */}
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ${meta.badgeClass}`}
          >
            <span>{meta.emoji}</span>
            <span>{meta.label}</span>
          </span>

          {/* Source Pill */}
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ${sourcePillClass(item.source)}`}
          >
            {sourceLabel(item.source)}
          </span>

          {/* Stale Warning Badge */}
          {item.stale && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle size={10} />
              <span>文件已变更</span>
            </span>
          )}
        </div>

        {/* Action Icons */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleLock(item.id, !item.locked)}
            title={item.locked ? '取消锁定' : '锁定（换血时永久保留）'}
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
            onClick={() => onDelete(item.id)}
            title="删除条目"
            aria-label="删除记忆条目"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-solid)] text-[var(--ink-3)] transition hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Content */}
      <p className="mt-2 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--ink)]">
        {item.content}
      </p>

      {/* File Path & Seq Anchor */}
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

function EpochRow({ epoch }: { epoch: SessionEpoch }) {
  const [showSummary, setShowSummary] = useState(false);

  return (
    <div className="rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-black/5 dark:ring-white/8">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent)]">
            Epoch #{epoch.epochNum}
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
          <span>上下文 {Math.round(epoch.contextPercent)}%</span>
          <span>·</span>
          <span>携带 {epoch.carriedCount} 条记忆</span>
        </div>
        {epoch.summaryText && (
          <button
            type="button"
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
