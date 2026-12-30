import type { MemorySlot, MemorySource } from '@/types/musedesk';

export interface SlotMeta {
  slot: MemorySlot;
  emoji: string;
  label: string;
  placeholder: string;
  badgeClass: string;
}

export const SLOT_ORDER: MemorySlot[] = [
  'constraint',
  'decision',
  'dead_end',
  'working_set',
  'fact',
  'cursor',
];

export const QUICK_ADD_SLOTS: MemorySlot[] = ['constraint', 'decision', 'dead_end', 'cursor'];

export const SLOT_META: Record<MemorySlot, SlotMeta> = {
  constraint: {
    slot: 'constraint',
    emoji: '📌',
    label: '必须遵守',
    placeholder: '写一条 AI 不能违反的规矩（例：别动线上数据库）…',
    badgeClass:
      'bg-rose-500/12 text-rose-700 ring-rose-500/20 dark:bg-rose-500/18 dark:text-rose-300 dark:ring-rose-400/25',
  },
  decision: {
    slot: 'decision',
    emoji: '✅',
    label: '已定方案',
    placeholder: '记录敲定的方案（例：登录统一用 Cookie）…',
    badgeClass:
      'bg-sky-500/12 text-sky-700 ring-sky-500/20 dark:bg-sky-500/18 dark:text-sky-300 dark:ring-sky-400/25',
  },
  dead_end: {
    slot: 'dead_end',
    emoji: '⚠️',
    label: '踩过的坑',
    placeholder: '记下试过行不通的做法，免得 AI 再踩一次（例：方案 A 会死锁）…',
    badgeClass:
      'bg-amber-500/12 text-amber-800 ring-amber-500/20 dark:bg-amber-500/18 dark:text-amber-300 dark:ring-amber-400/25',
  },
  working_set: {
    slot: 'working_set',
    emoji: '📄',
    label: '相关文件',
    placeholder: '记录当前正在修改的文件路径…',
    badgeClass:
      'bg-indigo-500/12 text-indigo-700 ring-indigo-500/20 dark:bg-indigo-500/18 dark:text-indigo-300 dark:ring-indigo-400/25',
  },
  fact: {
    slot: 'fact',
    emoji: '📝',
    label: '关键信息',
    placeholder: '记录项目背景、接口约定等关键信息…',
    badgeClass:
      'bg-emerald-500/12 text-emerald-700 ring-emerald-500/20 dark:bg-emerald-500/18 dark:text-emerald-300 dark:ring-emerald-400/25',
  },
  cursor: {
    slot: 'cursor',
    emoji: '📍',
    label: '当前进度',
    placeholder: '记下现在做到哪了、下一步做什么（例：后端已完成，待接前端）…',
    badgeClass:
      'bg-violet-500/12 text-violet-700 ring-violet-500/20 dark:bg-violet-500/18 dark:text-violet-300 dark:ring-violet-400/25',
  },
};

export function sourceLabel(source: MemorySource): string {
  switch (source) {
    case 'user_locked':
      return '已锁定';
    case 'user_explicit':
      return '用户强调';
    case 'tool_verified':
      return '工具实证';
    case 'style_template_copy':
      return '风格快照';
    case 'auto_extracted':
      return '自动提取';
    default:
      return source;
  }
}

export function sourcePillClass(source: MemorySource): string {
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

export function formatTokenCount(n: number): string {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

export function formatRelTime(ts: number): string {
  if (!ts) return '';
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const diff = Date.now() - ms;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatEpochReason(reason: string): string {
  const normalized = (reason || '').trim().toLowerCase();
  switch (normalized) {
    case 'manual':
      return '手动整理';
    case 'auto_safepoint':
    case 'auto_threshold':
    case 'auto_soft':
    case 'auto_hard':
      return '满额自动整理';
    case 'native_compaction_rescue':
    case 'compaction_rescue':
    case 'rescue':
      return '防失忆自动保护';
    case 'engine_switch':
      return '切换 AI 引擎交接';
    case 'init':
      return '初始轮次';
    default:
      if (!reason || /^[a-z0-9_]+$/i.test(reason.trim())) return '对话整理';
      return reason;
  }
}
