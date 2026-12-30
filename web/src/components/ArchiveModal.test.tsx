import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ArchivedSession,
  ArchivePreviewState,
  ArchiveStats,
  Host,
  WorkspaceInfo,
} from '@/types/musedesk';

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

import { ArchiveModal, type ArchiveModalProps } from './ArchiveModal';
import { ArchivePreviewPane, type ArchivePreviewPaneProps, fmtRelTime } from './ArchivePreviewPane';
import { ArchiveSessionList, type ArchiveSessionListProps } from './ArchiveSessionList';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: ArchiveModalProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = ArchiveModal(props);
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

function makeHost(): Host {
  return {
    id: 'host-1',
    name: 'MacBook Pro',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { installed: true, logged: true, account: 'alice@claude' },
      Codex: { installed: true, logged: true, account: 'alice@codex' },
      Antigravity: { installed: false, logged: false, account: '' },
    },
    usage: {},
  };
}

const SAMPLE_WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws-1', name: 'MuseDesk', rootPath: '/work/musedesk', sessionCount: 2, docCount: 3, lastActiveAt: 1700000000000 },
];

const SAMPLE_STATS: ArchiveStats = {
  workspaceCount: 1,
  sessionCount: 2,
  docCount: 3,
  adoptedCount: 0,
  byEngine: { claude: 1, codex: 1, antigravity: 0 },
};

const SAMPLE_SESSIONS: ArchivedSession[] = [
  {
    id: 'sess-1',
    workspaceId: 'ws-1',
    workspaceName: 'MuseDesk',
    workspacePath: '/work/musedesk',
    sourceEngine: 'claude',
    nativeSessionId: 'nat-1',
    sourceFile: '/tmp/s1.jsonl',
    title: '重构支付对账脚本',
    preview: '先定位幂等键冲突',
    gitBranch: 'feat/billing',
    messageCount: 12,
    lastActiveAt: Date.now() - 5 * 60_000,
  },
  {
    id: 'sess-2',
    workspaceId: 'ws-1',
    workspaceName: 'MuseDesk',
    workspacePath: '/work/musedesk',
    sourceEngine: 'codex',
    nativeSessionId: 'nat-2',
    sourceFile: '/tmp/s2.jsonl',
    title: '修复 Android 推送角标',
    preview: '同步清零未读计数',
    gitBranch: 'fix/badge',
    messageCount: 6,
    lastActiveAt: Date.now() - 2 * 3600_000,
  },
];

function makePreview(sessionId: string): ArchivePreviewState {
  return {
    loading: false,
    sessionId,
    session: SAMPLE_SESSIONS.find((s) => s.id === sessionId) ?? null,
    messages: [
      { from: 'user', engine: 'claude', text: '帮我查一下对账差异', ts: 1 },
      { from: 'assistant', engine: 'claude', text: '已定位到重复回调导致的双倍入账。', ts: 2 },
    ],
  };
}

function makeBaseProps(overrides: Partial<ArchiveModalProps> = {}): ArchiveModalProps {
  return {
    open: true,
    onClose: vi.fn(),
    host: makeHost(),
    workspaces: SAMPLE_WORKSPACES,
    stats: SAMPLE_STATS,
    sessions: SAMPLE_SESSIONS,
    loading: false,
    preview: makePreview(''),
    adoptingSessionId: null,
    onList: vi.fn(),
    onScan: vi.fn(),
    onPreview: vi.fn(),
    onAdopt: vi.fn(() => true),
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

describe('ArchiveModal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHooks();
    installFakeDoc();
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('calls onList & auto-previews first session on open, and debounces search + engine filter by 180ms', () => {
    const props = makeBaseProps();
    let tree = renderOnce(props);
    expect(props.onList).toHaveBeenCalledWith('all', 'all', '');
    expect(props.onPreview).toHaveBeenCalledWith('sess-1');

    // Trigger search input + engine filter tab click
    const input = findAllByTag(tree, 'input')[0];
    expect(input).toBeDefined();
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '  billing  ' } });
    const codexTab = findAllByTag(tree, 'button').find((b) => collectText(b) === 'Codex');
    expect(codexTab).toBeDefined();
    (codexTab?.props.onClick as () => void)();

    tree = renderOnce({ ...props, preview: makePreview('sess-1') });
    vi.advanceTimersByTime(179);
    expect(props.onList).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(props.onList).toHaveBeenLastCalledWith('all', 'codex', 'billing');
  });

  it('triggers onPreview on session click and dispatches native & handoff onAdopt from ArchivePreviewPane', () => {
    const props = makeBaseProps({ preview: makePreview('sess-1') });
    let tree = renderOnce(props);

    // Click second session via ArchiveSessionList
    const listEl = findByType<ArchiveSessionListProps>(tree, ArchiveSessionList);
    expect(listEl).not.toBeNull();
    const listTree = ArchiveSessionList(listEl!.props);
    const sess2Btn = findAllByTag(listTree, 'button').find((b) => collectText(b).includes('修复 Android 推送角标'));
    expect(sess2Btn).toBeDefined();
    (sess2Btn?.props.onClick as () => void)();

    tree = renderOnce(props);
    expect(props.onPreview).toHaveBeenCalledWith('sess-2');

    // Verify ArchiveModal wires ArchivePreviewPane with the updated selected session
    const wiredPane = findByType<ArchivePreviewPaneProps>(tree, ArchivePreviewPane);
    expect(wiredPane?.props.selected?.id).toBe('sess-2');

    // Inspect rendered ArchivePreviewPane with loaded messages for sess-1
    const paneTree = ArchivePreviewPane({
      ...wiredPane!.props,
      selected: SAMPLE_SESSIONS[0],
      preview: makePreview('sess-1'),
    });
    expect(collectText(paneTree)).toContain('已定位到重复回调导致的双倍入账。');

    const paneButtons = findAllByTag(paneTree, 'button');
    const nativeBtn = paneButtons.find((b) => collectText(b).includes('原引擎续聊（Claude）'));
    const handoffBtn = paneButtons.find((b) => collectText(b).includes('用 Codex 接着聊'));
    expect(nativeBtn).toBeDefined();
    expect(handoffBtn).toBeDefined();

    (nativeBtn?.props.onClick as () => void)();
    (handoffBtn?.props.onClick as () => void)();
    expect(props.onAdopt).toHaveBeenNthCalledWith(1, 'sess-1', 'Claude', 'native');
    expect(props.onAdopt).toHaveBeenNthCalledWith(2, 'sess-1', 'Codex', 'handoff');
  });

  it('auto-closes via onClose when adoptingSessionId finishes, and supports onScan + Escape close', () => {
    const listeners = installFakeDoc();
    const props = makeBaseProps({ preview: makePreview('sess-1') });

    const tree = renderOnce(props);
    const scanBtn = findAllByTag(tree, 'button').find((b) => collectText(b).includes('重新扫描'));
    expect(scanBtn).toBeDefined();
    (scanBtn?.props.onClick as () => void)();
    expect(props.onScan).toHaveBeenCalledTimes(1);

    // Simulate adoption start -> finish auto-close
    renderOnce({ ...props, adoptingSessionId: 'sess-1' });
    expect(props.onClose).not.toHaveBeenCalled();
    renderOnce({ ...props, adoptingSessionId: null });
    expect(props.onClose).toHaveBeenCalledTimes(1);

    // Escape keydown triggers onClose
    const keyFns = Array.from(listeners.get('keydown') ?? []);
    expect(keyFns.length).toBe(1);
    keyFns[0]?.({ key: 'Escape' } as KeyboardEvent);
    expect(props.onClose).toHaveBeenCalledTimes(2);

    // Relative time helper sanity check
    expect(fmtRelTime(0)).toBe('');
    expect(fmtRelTime(Date.now() - 10_000)).toBe('刚刚');
    expect(fmtRelTime(Date.now() - 5 * 60_000)).toBe('5 分钟前');
    expect(fmtRelTime(Date.now() - 3 * 3600_000)).toBe('3 小时前');
  });
});
