import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextHealth } from '@/types/musedesk';

interface HookCell {
  value: unknown;
  deps?: unknown[];
}

const hookState = {
  cells: [] as HookCell[],
  cursor: 0,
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
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

import {
  ContextHealthPill,
  HandoffDividerCard,
  isHandoffDividerMessage,
} from '@/components/ContextHealthPill';
import {
  HANDOFF_MARKER,
  parseHandoffMessage,
  RESCUE_MARKER,
} from '@/components/handoffDividerParser';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  hookState.cells = [];
  hookState.cursor = 0;
}

function renderHooked<T>(fn: () => T): T {
  hookState.cursor = 0;
  return fn();
}

function collectText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement(node)) return collectText((node.props as { children?: ReactNode }).children);
  return '';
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

function makeHealth(overrides: Partial<ContextHealth> = {}): ContextHealth {
  return {
    threadId: 'h1:t1',
    contextTokens: 40000,
    contextWindow: 100000,
    usedPercent: 40,
    estimated: false,
    epochNum: 1,
    autoHandoff: true,
    softThreshold: 70,
    hardThreshold: 78,
    lockedCount: 0,
    totalMemoryCount: 3,
    compactionRescues: 0,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

describe('ContextHealthPill & HandoffDividerCard modular split regression', () => {
  beforeEach(() => {
    resetHooks();
  });

  it('renders emerald, amber, and rose thresholds with tooltips, quick handoff button, and loading state', () => {
    const onClick = vi.fn();
    const onQuickHandoff = vi.fn();

    // 1. Emerald (< softThreshold): no quick handoff button, shows lockedCount badge & estimated ~
    const emeraldTree = renderHooked(() =>
      ContextHealthPill({
        health: makeHealth({ usedPercent: 42, estimated: true, lockedCount: 3 }),
        onClick,
        onQuickHandoff,
      }),
    ) as AnyEl;
    expect(String(emeraldTree.props.title)).toContain('对话记忆与容量（已用 ~42% · 已锁定 3 条规则）');
    expect(String(emeraldTree.props.className)).toContain('bg-[var(--fill)]');
    const emeraldButtons = findAllByType(emeraldTree, 'button');
    expect(emeraldButtons).toHaveLength(1);
    (emeraldButtons[0].props.onClick as () => void)();
    expect(onClick).toHaveBeenCalledTimes(1);

    // 2. Amber (>= softThreshold && < hardThreshold): shows 「整理」 quick handoff button
    const amberTree = renderHooked(() =>
      ContextHealthPill({
        health: makeHealth({ usedPercent: 72 }),
        onClick,
        onQuickHandoff,
      }),
    ) as AnyEl;
    expect(String(amberTree.props.title)).toContain('对话容量偏高（72% / 70%）');
    expect(String(amberTree.props.className)).toContain('bg-amber-500/12');
    const amberButtons = findAllByType(amberTree, 'button');
    expect(amberButtons).toHaveLength(2);
    expect(collectText(amberButtons[1])).toContain('整理');
    (amberButtons[1].props.onClick as () => void)();
    expect(onQuickHandoff).toHaveBeenCalledTimes(1);

    // 3. Rose (>= hardThreshold) + handoffLoading disables quick handoff button
    const roseTree = renderHooked(() =>
      ContextHealthPill({
        health: makeHealth({ usedPercent: 84 }),
        onClick,
        onQuickHandoff,
        handoffLoading: true,
      }),
    ) as AnyEl;
    expect(String(roseTree.props.title)).toContain('对话容量快满了（84% ≥ 78%）');
    expect(String(roseTree.props.className)).toContain('bg-rose-500/12');
    const roseButtons = findAllByType(roseTree, 'button');
    expect(roseButtons[1].props.disabled).toBe(true);
  });

  it('parses [[MUSEDESK_HANDOFF]] and [[MUSEDESK_RESCUE]] JSON payloads and legacy plain-text fallbacks', () => {
    expect(isHandoffDividerMessage(undefined)).toBe(false);
    expect(isHandoffDividerMessage('ordinary chat message')).toBe(false);
    expect(isHandoffDividerMessage(`  ${HANDOFF_MARKER} {}`)).toBe(true);
    expect(isHandoffDividerMessage(`${RESCUE_MARKER} plain`)).toBe(true);

    const handoffJson = `${HANDOFF_MARKER} ${JSON.stringify({
      toEpoch: 3,
      beforePercent: 81.2,
      afterPercent: 14.6,
      engine: 'Codex',
      counts: { constraint: 2, decision: 3, deadEnd: 1, workingSet: 4 },
      items: ['规则 A', { content: '结论 B' }],
    })}`;
    const parsedHandoff = parseHandoffMessage(handoffJson);
    expect(parsedHandoff.kind).toBe('handoff');
    expect(parsedHandoff.fromEpoch).toBe(2);
    expect(parsedHandoff.toEpoch).toBe(3);
    expect(parsedHandoff.beforePercent).toBe(81.2);
    expect(parsedHandoff.afterPercent).toBe(14.6);
    expect(parsedHandoff.carriedTotal).toBe(10);
    expect(parsedHandoff.counts).toEqual({
      constraint: 2,
      decision: 3,
      dead_end: 1,
      working_set: 4,
      fact: 0,
      cursor: 0,
    });
    expect(parsedHandoff.summaryText).toBe('• 规则 A\n• 结论 B');

    const rescuePlain = parseHandoffMessage(`${RESCUE_MARKER} 已自动抢救 4 条核心约定`);
    expect(rescuePlain.kind).toBe('rescue');
    expect(rescuePlain.summaryText).toBe('已自动抢救 4 条核心约定');
    expect(rescuePlain.rawFallback).toBe('已自动抢救 4 条核心约定');

    const emptyRescue = parseHandoffMessage(`${RESCUE_MARKER}   `);
    expect(emptyRescue.kind).toBe('rescue');
    expect(emptyRescue.summaryText).toBe('');
  });

  it('renders HandoffDividerCard in simple and geek modes, toggles summary, and triggers onOpenMemory', () => {
    const payload = `${HANDOFF_MARKER} ${JSON.stringify({
      fromEpoch: 1,
      toEpoch: 2,
      beforePercent: 79,
      afterPercent: 12,
      counts: { constraint: 2, decision: 1 },
      summaryText: '保留了接口协议与权限边界。',
    })}`;

    // Simple mode renders compact pill
    const simpleTree = renderHooked(() => HandoffDividerCard({ text: payload, uiMode: 'simple' }));
    expect(collectText(simpleTree)).toContain('已为你整理上下文，继续对话即可');
    expect(findAllByType(simpleTree, 'button')).toHaveLength(0);

    // Geek mode renders badges, counts, memory action, and expandable summary
    resetHooks();
    const onOpenMemory = vi.fn();
    let geekTree = renderHooked(() => HandoffDividerCard({ text: payload, uiMode: 'geek', onOpenMemory }));
    const collapsedText = collectText(geekTree);
    expect(collapsedText).toContain('已整理记忆 · 开启新一轮对话');
    expect(collapsedText).toContain('第 1 轮 → 第 2 轮');
    expect(collapsedText).toContain('79% → 12%');
    expect(collapsedText).toContain('2 必须遵守');
    expect(collapsedText).toContain('1 已定方案');
    expect(collapsedText).not.toContain('保留了接口协议与权限边界。');

    const buttons = findAllByType(geekTree, 'button');
    const memBtn = buttons.find((b) => collectText(b).includes('记忆'))!;
    const expandBtn = buttons.find((b) => collectText(b).includes('查看摘要'))!;
    (memBtn.props.onClick as () => void)();
    expect(onOpenMemory).toHaveBeenCalledTimes(1);

    (expandBtn.props.onClick as () => void)();
    geekTree = renderHooked(() => HandoffDividerCard({ text: payload, uiMode: 'geek', onOpenMemory }));
    const expandedText = collectText(geekTree);
    expect(expandedText).toContain('收起摘要');
    expect(expandedText).toContain('保留了接口协议与权限边界。');

    // Rescue variant displays rescue headline
    resetHooks();
    const rescueTree = renderHooked(() =>
      HandoffDividerCard({ text: `${RESCUE_MARKER} {"carriedCount":4,"engine":"Claude"}`, uiMode: 'geek' }),
    );
    const rescueText = collectText(rescueTree);
    expect(rescueText).toContain('防失忆保护 · 已自动保留重点');
    expect(rescueText).toContain('4 条重点记忆');
    expect(rescueText).toContain('Claude');
  });
});
