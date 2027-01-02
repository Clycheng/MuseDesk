import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkLogEntry } from '@musedesk/core';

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
    useRef: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: { current: initial } };
      return hookState.cells[idx].value;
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

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

import { parseLegacySteps, WorkLogCard, type WorkLogCardProps } from './WorkLogCard';
import { SimpleWorkLogView, type SimpleWorkLogViewProps } from './WorkLogCardViews';
import { GeekWorkLogStepsList, type GeekWorkLogStepsListProps } from './WorkLogGeekStepsList';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: WorkLogCardProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = WorkLogCard(props);
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx]?.cleanup?.();
    const cleanup = eff.fn();
    hookState.cells[eff.idx] = {
      value: null,
      deps: eff.deps,
      cleanup: typeof cleanup === 'function' ? cleanup : undefined,
    };
  }
  return tree;
}

function collectText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement(node)) return collectText((node.props as { children?: ReactNode }).children);
  return '';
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

function findAllButtons(node: ReactNode, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllButtons(item, out);
    return out;
  }
  if (isValidElement(node)) {
    if (node.type === 'button') out.push(node as AnyEl);
    findAllButtons((node.props as { children?: ReactNode }).children, out);
  }
  return out;
}

const LONG_CMD = 'git diff --stat main..HEAD && npx vitest run src/components/WorkLogCard.test.tsx --reporter=verbose';

const SAMPLE_ENTRIES: WorkLogEntry[] = [
  { id: 'e1', name: 'read_file', summary: '读取 src/components/WorkLogCard.tsx', status: 'done' },
  { id: 'e2', name: 'run_command', summary: LONG_CMD, status: 'done' },
];

describe('WorkLogCard', () => {
  beforeEach(() => {
    resetHooks();
  });

  it('parseLegacySteps handles valid JSON array, invalid JSON, plain text, and empty string', () => {
    expect(parseLegacySteps('')).toEqual([]);
    expect(parseLegacySteps('   ')).toEqual([]);
    expect(parseLegacySteps('plain legacy output')).toEqual([
      { id: 'legacy_0', name: 'tool', summary: 'plain legacy output', status: 'done' },
    ]);
    expect(parseLegacySteps('[broken json')).toEqual([
      { id: 'legacy_0', name: 'tool', summary: '[broken json', status: 'done' },
    ]);
    expect(
      parseLegacySteps(
        JSON.stringify([
          { id: 's1', name: 'bash', summary: 'npm test', status: 'running', ts: 123 },
          { name: 'lint', status: 'failed' },
          null,
        ]),
      ),
    ).toEqual([
      { id: 's1', name: 'bash', summary: 'npm test', status: 'running', ts: 123 },
      { id: 'step_1', name: 'lint', summary: 'lint', status: 'failed', ts: undefined },
    ]);
  });

  it('returns null when entries are empty and thought is blank', () => {
    expect(renderOnce({ entries: [], thought: '   ' })).toBeNull();
  });

  it('auto-opens while running in Geek mode, collapses on finish, and expands >64 char step details', () => {
    // Running without final text -> auto-expanded
    const runningTree = renderOnce({
      entries: SAMPLE_ENTRIES,
      thought: '先分析步骤长度',
      streaming: true,
      hasFinalText: false,
      uiMode: 'geek',
    });
    const listEl = findByType<GeekWorkLogStepsListProps>(runningTree, GeekWorkLogStepsList);
    expect(listEl).not.toBeNull();

    // Render GeekWorkLogStepsList: verify live thought + >64 char truncation + Details toggle
    let listTree = GeekWorkLogStepsList(listEl!.props);
    expect(collectText(listTree)).toContain('先分析步骤长度');
    expect(collectText(listTree)).not.toContain('--reporter=verbose');
    const detailBtn = findAllButtons(listTree).find((b) => collectText(b) === '详情');
    expect(detailBtn).toBeDefined();
    (detailBtn?.props.onClick as () => void)();

    const updatedTree = renderOnce({
      entries: SAMPLE_ENTRIES,
      thought: '先分析步骤长度',
      streaming: true,
      hasFinalText: false,
      uiMode: 'geek',
    });
    listTree = GeekWorkLogStepsList(findByType<GeekWorkLogStepsListProps>(updatedTree, GeekWorkLogStepsList)!.props);
    expect(collectText(listTree)).toContain('--reporter=verbose');
    expect(collectText(listTree)).toContain('收起');

    // Finish streaming + final text arrived -> auto-collapses when user hasn't manually toggled
    renderOnce({
      entries: SAMPLE_ENTRIES,
      streaming: false,
      hasFinalText: true,
      uiMode: 'geek',
    });
    const collapsedTree = renderOnce({
      entries: SAMPLE_ENTRIES,
      streaming: false,
      hasFinalText: true,
      uiMode: 'geek',
    });
    expect(findByType<GeekWorkLogStepsListProps>(collapsedTree, GeekWorkLogStepsList)).toBeNull();
  });

  it('collapses when switching into Simple mode and invokes onSwitchToGeek when expanded', () => {
    const onSwitchToGeek = vi.fn();
    // Start expanded in Geek mode
    renderOnce({
      entries: SAMPLE_ENTRIES,
      defaultExpanded: true,
      uiMode: 'geek',
      onSwitchToGeek,
    });
    // Switch to Simple mode -> effect collapses immediately
    renderOnce({
      entries: SAMPLE_ENTRIES,
      defaultExpanded: true,
      uiMode: 'simple',
      onSwitchToGeek,
    });
    const simpleCollapsed = renderOnce({
      entries: SAMPLE_ENTRIES,
      defaultExpanded: true,
      uiMode: 'simple',
      onSwitchToGeek,
    });
    const simpleEl = findByType<SimpleWorkLogViewProps>(simpleCollapsed, SimpleWorkLogView);
    expect(simpleEl).not.toBeNull();
    expect(simpleEl?.props.expanded).toBe(false);

    // Manually expand Simple view and click "切换到极客模式"
    simpleEl!.props.onToggleExpand();
    const simpleExpanded = renderOnce({
      entries: SAMPLE_ENTRIES,
      defaultExpanded: true,
      uiMode: 'simple',
      onSwitchToGeek,
    });
    const expandedProps = findByType<SimpleWorkLogViewProps>(simpleExpanded, SimpleWorkLogView)!.props;
    expect(expandedProps.expanded).toBe(true);
    const simpleDom = SimpleWorkLogView(expandedProps);
    const switchBtn = findAllButtons(simpleDom).find((b) => collectText(b).includes('切换到极客模式'));
    expect(switchBtn).toBeDefined();
    (switchBtn?.props.onClick as () => void)();
    expect(onSwitchToGeek).toHaveBeenCalledTimes(1);
  });

  it('auto-collapses interrupted no-text turns, shows Chinese interrupted header, and switches Live Thinking to Thought on finish', () => {
    // Initially streaming with no final text -> expanded and shows 实时思考
    const liveTree = renderOnce({
      entries: [{ id: 's1', name: 'read_file', summary: '读取文件', status: 'running' }],
      thought: '检查配置中',
      streaming: true,
      hasFinalText: false,
      uiMode: 'geek',
    });
    const liveList = findByType<GeekWorkLogStepsListProps>(liveTree, GeekWorkLogStepsList);
    expect(liveList).not.toBeNull();
    expect(collectText(GeekWorkLogStepsList(liveList!.props))).toContain('实时思考');

    // Interrupted with no final text -> auto-collapses, shows 已中断 · 已执行 1 步
    renderOnce({
      entries: [{ id: 's1', name: 'read_file', summary: '读取文件', status: 'failed' }],
      thought: '检查配置中',
      streaming: false,
      interrupted: true,
      hasFinalText: false,
      uiMode: 'geek',
    });
    const collapsed = renderOnce({
      entries: [{ id: 's1', name: 'read_file', summary: '读取文件', status: 'failed' }],
      thought: '检查配置中',
      streaming: false,
      interrupted: true,
      hasFinalText: false,
      uiMode: 'geek',
    });
    expect(findByType<GeekWorkLogStepsListProps>(collapsed, GeekWorkLogStepsList)).toBeNull();
    expect(collectText(collapsed)).toContain('已中断 · 已执行 1 步');

    // Finished GeekWorkLogStepsList shows 思考过程 instead of 实时思考
    const finishedSteps = GeekWorkLogStepsList({
      entries: SAMPLE_ENTRIES,
      cleanThought: '历史思路',
      hasRunning: false,
      expandedStepIds: {},
      pick: (zh) => zh,
      onToggleStep: () => {},
    });
    expect(collectText(finishedSteps)).toContain('思考过程');
    expect(collectText(finishedSteps)).not.toContain('实时思考');
  });
});
