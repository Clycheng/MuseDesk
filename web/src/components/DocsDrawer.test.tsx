import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocReaderState, SharedDoc, WorkspaceInfo } from '@/types/musedesk';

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

import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import { DocsDrawer, type DocsDrawerProps } from './DocsDrawer';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: DocsDrawerProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = DocsDrawer(props);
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

function findAllByTag(node: ReactNode, tag: string, out: AnyEl[] = []): AnyEl[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllByTag(item, tag, out);
    return out;
  }
  if (isValidElement(node)) {
    if (node.type === tag) out.push(node as AnyEl);
    findAllByTag((node.props as { children?: ReactNode }).children, tag, out);
  }
  return out;
}

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: 'Alpha', rootPath: '/Users/alice/alpha', sessionCount: 1, docCount: 1, lastActiveAt: 1 },
  { id: 'ws_beta', name: 'Beta', rootPath: '/Users/alice/beta', sessionCount: 1, docCount: 1, lastActiveAt: 1 },
];

const DOC_ALPHA: SharedDoc = {
  id: 'doc-1',
  workspaceId: 'ws_alpha',
  workspaceName: 'Alpha',
  sourceEngine: 'claude',
  title: '架构设计规范',
  sourcePath: '/Users/alice/alpha/ARCH.md',
  mirrorPath: '/Users/alice/.musedesk/data/workspaces/ws_alpha/ARCH.md',
  pinned: false,
  summary: '',
  updatedAt: 1,
};

const DOC_SHARED: SharedDoc = {
  id: 'doc-2',
  workspaceId: 'ws_shared',
  workspaceName: '通用空间',
  sourceEngine: 'musedesk',
  title: '通用协作公约',
  sourcePath: '/Users/alice/.musedesk/shared.md',
  mirrorPath: '/Users/alice/.musedesk/shared.md',
  pinned: true,
  summary: '全员约定摘要',
  updatedAt: 2,
};

const EMPTY_READER: DocReaderState = { docId: '', loading: false, content: '', doc: null };

function makeBaseProps(overrides: Partial<DocsDrawerProps> = {}): DocsDrawerProps {
  return {
    open: true,
    onClose: vi.fn(),
    workspaces: WORKSPACES,
    activeWorkspaceId: 'all',
    docs: [DOC_ALPHA, DOC_SHARED],
    reader: EMPTY_READER,
    isNonOwner: false,
    onRead: vi.fn(),
    onClearReader: vi.fn(),
    onPin: vi.fn(),
    onSave: vi.fn(() => true),
    onOpenLocalFile: vi.fn(),
    ...overrides,
  };
}

function installFakeDoc() {
  const listeners = new Map<string, Set<(e: KeyboardEvent) => void>>();
  vi.stubGlobal('document', {
    addEventListener: vi.fn((evt: string, fn: (e: KeyboardEvent) => void) => {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt)?.add(fn);
    }),
    removeEventListener: vi.fn((evt: string, fn: (e: KeyboardEvent) => void) => {
      listeners.get(evt)?.delete(fn);
    }),
  });
  return listeners;
}

describe('DocsDrawer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHooks();
    installFakeDoc();
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('filters docs by workspace, renders empty state, and triggers onRead on click', () => {
    const props = makeBaseProps({ activeWorkspaceId: 'ws_alpha' });
    const alphaTree = renderOnce(props);
    expect(collectText(alphaTree)).toContain('架构设计规范');
    expect(collectText(alphaTree)).not.toContain('通用协作公约');

    const readBtn = findAllByTag(alphaTree, 'button').find((b) => collectText(b).includes('架构设计规范'));
    expect(readBtn).toBeDefined();
    (readBtn?.props.onClick as () => void)();
    expect(props.onRead).toHaveBeenCalledWith('doc-1');

    resetHooks();
    const emptyTree = renderOnce(makeBaseProps({ activeWorkspaceId: 'ws_beta' }));
    expect(collectText(emptyTree)).toContain('暂无共享文档');
  });

  it('handles reader pin, rawView toggle, isNonOwner path redaction, and copiedTimerRef 4-path cleanup', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');

    // Non-owner hides physical path, copy button, and strips DocumentPreviewFrame paths
    const nonOwnerTree = renderOnce(
      makeBaseProps({
        isNonOwner: true,
        reader: { docId: 'doc-1', loading: false, content: '# Secret Plan', doc: DOC_ALPHA },
      }),
    );
    expect(findByTestId(nonOwnerTree, 'doc-reader-physical-path')).toBeNull();
    expect(findByTestId(nonOwnerTree, 'doc-copy-path-btn')).toBeNull();
    const redactedFrame = findByType<{ currentFilePath?: string; workspaceRoot?: string; onOpenLocalFile?: unknown }>(
      nonOwnerTree,
      DocumentPreviewFrame,
    );
    expect(redactedFrame).not.toBeNull();
    expect(redactedFrame?.props.currentFilePath).toBeUndefined();
    expect(redactedFrame?.props.workspaceRoot).toBeUndefined();
    expect(redactedFrame?.props.onOpenLocalFile).toBeUndefined();

    // Owner sees physical path, toggles rawView, pins doc, and cleans copiedTimerRef across 4 paths
    resetHooks();
    const ownerProps = makeBaseProps({
      reader: { docId: 'doc-1', loading: false, content: '# Arch', doc: DOC_ALPHA },
    });
    let tree = renderOnce(ownerProps);
    expect(collectText(findByTestId(tree, 'doc-reader-physical-path'))).toBe(DOC_ALPHA.mirrorPath);

    const pinBtn = findAllByTag(tree, 'button').find((b) => collectText(b).includes('钉选共享'));
    (pinBtn?.props.onClick as () => void)();
    expect(ownerProps.onPin).toHaveBeenCalledWith('doc-1', true);

    const rawBtn = findAllByTag(tree, 'button').find((b) => collectText(b) === '源码');
    (rawBtn?.props.onClick as () => void)();
    tree = renderOnce(ownerProps);
    expect(findAllByTag(tree, 'pre').length).toBe(1);

    // 1. Copy & re-click clears previous timer
    const copyBtn = findByTestId(tree, 'doc-copy-path-btn');
    (copyBtn?.props.onClick as () => void)();
    expect(writeText).toHaveBeenCalledWith(DOC_ALPHA.mirrorPath);
    tree = renderOnce(ownerProps);
    expect(collectText(findByTestId(tree, 'doc-copy-path-btn'))).toContain('已复制路径');
    (findByTestId(tree, 'doc-copy-path-btn')?.props.onClick as () => void)();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // 2. Switching docId clears pending timer
    renderOnce({ ...ownerProps, reader: { docId: 'doc-2', loading: false, content: '# Shared', doc: DOC_SHARED } });
    expect(clearSpy).toHaveBeenCalledTimes(2);

    // 3. Closing drawer clears pending timer
    tree = renderOnce(ownerProps);
    (findByTestId(tree, 'doc-copy-path-btn')?.props.onClick as () => void)();
    renderOnce({ ...ownerProps, open: false });
    expect(clearSpy).toHaveBeenCalledTimes(3);

    // 4. Unmounting clears pending timer
    tree = renderOnce(ownerProps);
    (findByTestId(tree, 'doc-copy-path-btn')?.props.onClick as () => void)();
    resetHooks();
    expect(clearSpy).toHaveBeenCalledTimes(4);
  });

  it('validates create form, submits onSave, and closes on Escape key', () => {
    const listeners = installFakeDoc();
    const props = makeBaseProps({ activeWorkspaceId: 'ws_alpha' });
    let tree = renderOnce(props);

    const newBtn = findAllByTag(tree, 'button').find((b) => collectText(b).includes('新建'));
    (newBtn?.props.onClick as () => void)();
    tree = renderOnce(props);

    const saveBtnDisabled = findAllByTag(tree, 'button').find((b) => collectText(b).includes('保存并共享给三引擎'));
    expect(saveBtnDisabled?.props.disabled).toBe(true);

    const titleInput = findAllByTag(tree, 'input').find((el) => el.props.type !== 'checkbox');
    const contentArea = findAllByTag(tree, 'textarea')[0];
    (titleInput?.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '  发布清单  ' } });
    (contentArea?.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '  - 检查门禁  ' } });
    tree = renderOnce(props);

    const saveBtn = findAllByTag(tree, 'button').find((b) => collectText(b).includes('保存并共享给三引擎'));
    expect(saveBtn?.props.disabled).toBe(false);
    (saveBtn?.props.onClick as () => void)();
    expect(props.onSave).toHaveBeenCalledWith('ws_alpha', '发布清单', '- 检查门禁', true);

    const keyFns = Array.from(listeners.get('keydown') ?? []);
    expect(keyFns.length).toBe(1);
    keyFns[0]?.({ key: 'Escape' } as KeyboardEvent);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});
