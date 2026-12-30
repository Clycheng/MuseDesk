import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryItem, SessionEpoch, ThreadMemoryState } from '@/types/musedesk';

interface HookCell {
  value: unknown;
  deps?: unknown[];
  cleanup?: () => void;
}

const hookState = {
  cells: [] as HookCell[],
  cursor: 0,
  pendingEffects: [] as Array<{ idx: number; fn: () => undefined | (() => void); deps?: unknown[] }>,
};

function depsChanged(prev?: unknown[], next?: unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: typeof initial === 'function' ? (initial as () => unknown)() : initial };
      }
      const setState = (next: unknown) => {
        hookState.cells[idx].value =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookState.cells[idx].value) : next;
      };
      return [hookState.cells[idx].value, setState];
    },
    useMemo: <T,>(fn: () => T, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn(), deps };
      }
      return hookState.cells[idx].value as T;
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    createPortal: (node: ReactNode) => node,
  };
});

import { MemoryDrawer } from '@/components/MemoryDrawer';
import { formatEpochReason, formatTokenCount } from '@/components/memoryDrawerHelpers';
import { MemoryHealthPanel } from '@/components/MemoryHealthPanel';
import { EpochRow, MemoryItemCard } from '@/components/MemoryItemCard';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderHooked<T>(fn: () => T): T {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const out = fn();
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx]?.cleanup?.();
    const cleanup = eff.fn();
    hookState.cells[eff.idx] = { value: null, deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
  }
  return out;
}

function findByType<TProps = Record<string, unknown>>(node: ReactNode, targetType: unknown): ReactElement<TProps> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByType<TProps>(item, targetType);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    if (node.type === targetType) return node as ReactElement<TProps>;
    return findByType<TProps>((node.props as { children?: ReactNode }).children, targetType);
  }
  return null;
}

function findAllByType(node: ReactNode, targetType: unknown, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllByType(item, targetType, out);
    return out;
  }
  if (isValidElement(node)) {
    if (node.type === targetType) out.push(node as AnyEl);
    findAllByType((node.props as { children?: ReactNode }).children, targetType, out);
  }
  return out;
}

function findByTestId(node: ReactNode, testId: string): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByTestId(item, testId);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-testid'] === testId) return node as AnyEl;
    return findByTestId(props.children as ReactNode, testId);
  }
  return null;
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node)) return extractText((node.props as { children?: ReactNode }).children);
  return '';
}

const ITEM_ACTIVE_CONSTRAINT: MemoryItem = {
  id: 'm_1',
  threadId: 'th_1',
  slot: 'constraint',
  content: '严禁修改生产数据库结构',
  source: 'user_locked',
  locked: true,
  stale: false,
  status: 'active',
  createdAt: 1735550000,
  updatedAt: 1735550100,
};

const ITEM_ACTIVE_DECISION: MemoryItem = {
  id: 'm_2',
  threadId: 'th_1',
  slot: 'decision',
  content: '统一使用 Cookie 会话鉴权',
  source: 'user_explicit',
  locked: false,
  stale: false,
  status: 'active',
  createdAt: 1735550000,
  updatedAt: 1735550200,
};

const ITEM_ARCHIVED: MemoryItem = {
  id: 'm_3',
  threadId: 'th_1',
  slot: 'dead_end',
  content: '旧版轮询方案已弃用',
  source: 'auto_extracted',
  locked: false,
  stale: false,
  status: 'archived',
  createdAt: 1735550000,
  updatedAt: 1735550050,
};

const SAMPLE_EPOCH: SessionEpoch = {
  id: 'ep_2',
  threadId: 'th_1',
  epochNum: 2,
  engine: 'claude',
  reason: 'manual',
  contextPercent: 74,
  carriedCount: 3,
  summaryText: '保留了 3 条关键约束与方案',
  createdAt: 1735550000,
};

const SAMPLE_MEMORY: ThreadMemoryState = {
  threadId: 'th_1',
  items: [ITEM_ACTIVE_CONSTRAINT, ITEM_ACTIVE_DECISION, ITEM_ARCHIVED],
  epochs: [SAMPLE_EPOCH],
  injectedDocs: [{ id: 'doc_1', title: '架构规范', pinned: true, sourceEngine: 'musedesk' }],
  health: {
    threadId: 'th_1',
    usedPercent: 72,
    contextTokens: 144_000,
    contextWindow: 200_000,
    estimated: false,
    epochNum: 3,
    autoHandoff: true,
    softThreshold: 70,
    hardThreshold: 80,
    compactionRescues: 2,
    lockedCount: 1,
    totalMemoryCount: 3,
    updatedAt: 1735550200,
  },
};

describe('Wave 6Y MemoryDrawer slim split & behavior coverage', () => {
  const listeners = new Map<string, Set<(e: KeyboardEvent) => void>>();

  beforeEach(() => {
    resetHooks();
    listeners.clear();
    vi.stubGlobal('document', {
      body: {},
      addEventListener: (ev: string, fn: (e: KeyboardEvent) => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)?.add(fn);
      },
      removeEventListener: (ev: string, fn: (e: KeyboardEvent) => void) => {
        listeners.get(ev)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders health capacity/epoch, enforces handoff anti-double-click, toggles autoHandoff, and submits quick-add upsert', () => {
    const onHandoff = vi.fn();
    const onToggleAuto = vi.fn();
    const onQuickAdd = vi.fn();

    expect(formatTokenCount(144_000)).toBe('144k');
    expect(formatEpochReason('manual')).toBe('手动整理');
    expect(formatEpochReason('auto_hard')).toBe('满额自动整理');

    // Loading state disables handoff button (anti-double-click)
    const loadingPanel = MemoryHealthPanel({
      threadId: 'th_1',
      health: SAMPLE_MEMORY.health,
      handoffLoading: true,
      quickSlot: 'constraint',
      draft: '',
      onChangeQuickSlot: () => {},
      onChangeDraft: () => {},
      onQuickAdd,
      onHandoff,
      onToggleAutoHandoff: onToggleAuto,
    });
    expect(extractText(findByTestId(loadingPanel, 'memory-epoch-badge'))).toContain('第 3 轮');
    expect(extractText(findByTestId(loadingPanel, 'memory-pct-text'))).toContain('72%');
    expect(findByTestId(loadingPanel, 'memory-handoff-btn')?.props.disabled).toBe(true);

    // Ready state allows handoff & autoHandoff toggle
    const readyPanel = MemoryHealthPanel({
      threadId: 'th_1',
      health: SAMPLE_MEMORY.health,
      handoffLoading: false,
      quickSlot: 'constraint',
      draft: '不得绕过权限检查',
      onChangeQuickSlot: () => {},
      onChangeDraft: () => {},
      onQuickAdd,
      onHandoff,
      onToggleAutoHandoff: onToggleAuto,
    });
    (findByTestId(readyPanel, 'memory-handoff-btn')?.props.onClick as () => void)();
    expect(onHandoff).toHaveBeenCalledTimes(1);

    (findByTestId(readyPanel, 'memory-auto-handoff-switch')?.props.onClick as () => void)();
    expect(onToggleAuto).toHaveBeenCalledWith(false);

    (findByTestId(readyPanel, 'memory-quick-form')?.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: () => {},
    });
    expect(onQuickAdd).toHaveBeenCalledTimes(1);
  });

  it('handles active/archived & slot filters, quick-add constraint lock default, ESC close, and threadId/close draft reset', () => {
    const onClose = vi.fn();
    const onUpsert = vi.fn();
    let currentThreadId: string | null = 'th_1';
    let isOpen = true;

    const renderDrawer = () =>
      renderHooked(() =>
        MemoryDrawer({
          open: isOpen,
          onClose,
          threadId: currentThreadId,
          threadName: '核心开发群',
          workspaceName: 'MuseDesk',
          memory: SAMPLE_MEMORY,
          handoffLoading: false,
          onRefresh: () => {},
          onUpsert,
          onDelete: () => {},
          onToggleLock: () => {},
          onSetStatus: () => {},
          onHandoff: () => {},
          onToggleAutoHandoff: () => {},
        }),
      );

    // 1. Default active tab shows 2 active items (locked first)
    let tree = renderDrawer();
    let cards = findAllByType(tree, MemoryItemCard);
    expect(cards.map((c) => (c.props.item as MemoryItem).id)).toEqual(['m_1', 'm_2']);

    // 2. Quick-add with default 'constraint' slot passes locked: true
    let panelEl = findByType<{
      draft: string;
      quickSlot: string;
      onChangeDraft: (v: string) => void;
      onChangeQuickSlot: (s: 'decision') => void;
      onQuickAdd: () => void;
    }>(tree, MemoryHealthPanel)!;
    panelEl.props.onChangeDraft('  严禁直接推 main  ');
    tree = renderDrawer();
    panelEl = findByType(tree, MemoryHealthPanel)!;
    panelEl.props.onQuickAdd();
    expect(onUpsert).toHaveBeenLastCalledWith({ slot: 'constraint', content: '严禁直接推 main', locked: true });

    // 3. Switch to archived tab -> shows only archived item m_3
    (findByTestId(tree, 'memory-tab-archived')?.props.onClick as () => void)();
    tree = renderDrawer();
    cards = findAllByType(tree, MemoryItemCard);
    expect(cards.map((c) => (c.props.item as MemoryItem).id)).toEqual(['m_3']);

    // 4. Switch back to active & filter by 'decision' slot -> shows only m_2
    (findByTestId(tree, 'memory-tab-active')?.props.onClick as () => void)();
    (findByTestId(tree, 'memory-filter-decision')?.props.onClick as () => void)();
    tree = renderDrawer();
    cards = findAllByType(tree, MemoryItemCard);
    expect(cards.map((c) => (c.props.item as MemoryItem).id)).toEqual(['m_2']);

    // 5. ESC keydown triggers onClose
    for (const fn of listeners.get('keydown') ?? []) fn({ key: 'Escape' } as KeyboardEvent);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 6. Type a draft and switch threadId -> draft and filter reset cleanly
    panelEl = findByType(tree, MemoryHealthPanel)!;
    panelEl.props.onChangeDraft('未提交草稿');
    tree = renderDrawer();
    expect(findByType<{ draft: string }>(tree, MemoryHealthPanel)?.props.draft).toBe('未提交草稿');

    currentThreadId = 'th_2';
    tree = renderDrawer();
    tree = renderDrawer();
    expect(findByType<{ draft: string }>(tree, MemoryHealthPanel)?.props.draft).toBe('');
    expect(findAllByType(tree, MemoryItemCard).length).toBe(2);

    // 7. Close drawer (!open) also resets draft
    panelEl = findByType(tree, MemoryHealthPanel)!;
    panelEl.props.onChangeDraft('关闭前草稿');
    tree = renderDrawer();
    isOpen = false;
    renderDrawer();
    isOpen = true;
    tree = renderDrawer();
    expect(findByType<{ draft: string }>(tree, MemoryHealthPanel)?.props.draft).toBe('');
  });

  it('handles lock, archive/restore, delete on MemoryItemCard and summary toggle on EpochRow', () => {
    const onToggleLock = vi.fn();
    const onSetStatus = vi.fn();
    const onDelete = vi.fn();

    const activeCard = MemoryItemCard({ item: ITEM_ACTIVE_DECISION, onToggleLock, onSetStatus, onDelete });
    (findByTestId(activeCard, 'memory-lock-btn')?.props.onClick as () => void)();
    expect(onToggleLock).toHaveBeenCalledWith('m_2', true);
    (findByTestId(activeCard, 'memory-archive-btn')?.props.onClick as () => void)();
    expect(onSetStatus).toHaveBeenCalledWith('m_2', 'archived');
    (findByTestId(activeCard, 'memory-delete-btn')?.props.onClick as () => void)();
    expect(onDelete).toHaveBeenCalledWith('m_2');

    const archivedCard = MemoryItemCard({ item: ITEM_ARCHIVED, onToggleLock, onSetStatus, onDelete });
    (findByTestId(archivedCard, 'memory-restore-btn')?.props.onClick as () => void)();
    expect(onSetStatus).toHaveBeenCalledWith('m_3', 'active');

    resetHooks();
    let epochEl = renderHooked(() => EpochRow({ epoch: SAMPLE_EPOCH }));
    expect(extractText(epochEl)).not.toContain('保留了 3 条关键约束与方案');
    (findByTestId(epochEl, 'memory-epoch-summary-toggle-ep_2')?.props.onClick as () => void)();
    epochEl = renderHooked(() => EpochRow({ epoch: SAMPLE_EPOCH }));
    expect(extractText(epochEl)).toContain('保留了 3 条关键约束与方案');
  });
});
