import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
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

import { MarkdownBody } from '@/components/MarkdownBody';
import { MarkdownTableBlock } from '@/components/MarkdownTableBlock';
import { MermaidBlock } from '@/components/MermaidBlock';
import { CodeBlock } from '@/components/markdownInlineRenderer';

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
    hookState.cells[eff.idx] = {
      value: null,
      deps: eff.deps,
      cleanup: typeof cleanup === 'function' ? cleanup : undefined,
    };
  }
  return out;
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

describe('MarkdownBody modular split & interactive callbacks', () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    resetHooks();
    vi.useFakeTimers();
    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
    });
  });

  afterEach(() => {
    resetHooks();
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
    Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true });
  });

  it('copies CodeBlock text, resets after 1500ms, and clears pending timer on unmount', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });

    let tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const ok = true;' }));
    const copyBtn = findAllByType(tree, 'button')[0];
    expect(collectText(copyBtn)).toContain('复制');

    (copyBtn.props.onClick as () => void)();
    expect(writeText).toHaveBeenCalledWith('const ok = true;');
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const ok = true;' }));
    expect(collectText(findAllByType(tree, 'button')[0])).toContain('已复制');

    // Rapid second click clears prior timeout before scheduling a new one
    (findAllByType(tree, 'button')[0].props.onClick as () => void)();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Unmount clears the active timeout cleanly (no leak)
    resetHooks();
    expect(clearSpy).toHaveBeenCalledTimes(2);

    // Separate mount verifies 1500ms auto-reset
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const x = 1;' }));
    (findAllByType(tree, 'button')[0].props.onClick as () => void)();
    vi.advanceTimersByTime(1500);
    tree = renderHooked(() => CodeBlock({ lang: 'ts', code: 'const x = 1;' }));
    expect(collectText(findAllByType(tree, 'button')[0])).toContain('复制');
  });

  it('fires callbacks for file:// images, file:// docs, safe relative .md links, and renders external noopener links', () => {
    const onOpenLocalImage = vi.fn();
    const onOpenLocalFile = vi.fn();
    const md = [
      '看截图 [shot.png](file:///tmp/shot.png) 与源码 [main.go](file:///tmp/main.go)。',
      '阅读 [设计稿](../specs/plan.md) 和 [官网](https://musedesk.cc)。',
    ].join('\n');

    const tree = MarkdownBody({
      text: md,
      currentFilePath: '/repo/docs/readme.md',
      workspaceRoot: '/repo',
      onOpenLocalImage,
      onOpenLocalFile,
    });

    const buttons = findAllByType(tree, 'button');
    expect(buttons).toHaveLength(3);
    (buttons[0].props.onClick as () => void)();
    (buttons[1].props.onClick as () => void)();
    (buttons[2].props.onClick as () => void)();

    expect(onOpenLocalImage).toHaveBeenCalledWith('/tmp/shot.png');
    expect(onOpenLocalFile).toHaveBeenNthCalledWith(1, '/tmp/main.go');
    expect(onOpenLocalFile).toHaveBeenNthCalledWith(2, '/repo/specs/plan.md');

    const links = findAllByType(tree, 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('https://musedesk.cc');
    expect(links[0].props.target).toBe('_blank');
    expect(links[0].props.rel).toBe('noopener noreferrer');
  });

  it('renders MermaidBlock, task lists, warning banners, and MarkdownTableBlock with alignments', () => {
    const md = [
      '```mermaid',
      'graph TD; A-->B;',
      '```',
      '',
      '- [x] 已完成',
      '- [ ] 待办',
      '',
      '| 名称 | 数量 | 状态 |',
      '| :--- | :---: | ---: |',
      '| 任务A | 3 | OK |',
      '',
      '⚠ 注意边界条件',
    ].join('\n');

    const tree = MarkdownBody({ text: md, variant: 'document' });
    const mermaidEl = findByType<{ code: string; streaming?: boolean }>(tree, MermaidBlock);
    expect(mermaidEl).not.toBeNull();
    expect(mermaidEl?.props.code).toContain('graph TD; A-->B;');

    const tableEl = findByType<Parameters<typeof MarkdownTableBlock>[0]>(tree, MarkdownTableBlock)!;
    expect(tableEl).not.toBeNull();
    expect(tableEl.props.aligns).toEqual(['left', 'center', 'right']);
    const tableRendered = MarkdownTableBlock(tableEl.props);
    const ths = findAllByType(tableRendered, 'th');
    expect(String(ths[0].props.className)).toContain('text-left');
    expect(String(ths[1].props.className)).toContain('text-center');
    expect(String(ths[2].props.className)).toContain('text-right');

    const text = collectText(tree);
    expect(text).toContain('已完成');
    expect(text).toContain('待办');
    expect(text).toContain('⚠ 注意边界条件');
  });
});
