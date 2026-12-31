import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopNotificationStatus } from '@/lib/browserNotifications';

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
    useCallback: <T,>(fn: T, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn, deps };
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
  return { ...actual, createPortal: (node: ReactNode) => node };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

let mockDesktopStatus: DesktopNotificationStatus = 'default';
const requestPermissionMock = vi.fn<() => Promise<DesktopNotificationStatus>>().mockResolvedValue('granted');

vi.mock('@/lib/browserNotifications', () => ({
  getDesktopNotificationStatus: () => mockDesktopStatus,
  requestDesktopNotificationPermission: () => requestPermissionMock(),
}));

import { computeBellDot, NotificationBell, type NotificationBellProps } from './NotificationBell';
import { NotificationBellPopover, type NotificationBellPopoverProps } from './NotificationBellPopover';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: NotificationBellProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = NotificationBell(props);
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

function expandPopover(node: ReactNode): ReactNode {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandPopover);
  if (isValidElement(node)) {
    if (node.type === NotificationBellPopover) {
      return NotificationBellPopover(node.props as NotificationBellPopoverProps);
    }
    const props = node.props as { children?: ReactNode };
    if (props.children !== undefined) {
      return { ...node, props: { ...props, children: expandPopover(props.children) } };
    }
  }
  return node;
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

function findByProp(node: ReactNode, key: string): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByProp(item, key);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props[key] !== undefined) return node as AnyEl;
    return findByProp(props.children as ReactNode, key);
  }
  return null;
}

function installFakeDom() {
  const docListeners = new Map<string, Set<(e: unknown) => void>>();
  vi.stubGlobal('document', {
    body: {},
    addEventListener: vi.fn((evt: string, fn: (e: unknown) => void) => {
      if (!docListeners.has(evt)) docListeners.set(evt, new Set());
      docListeners.get(evt)?.add(fn);
    }),
    removeEventListener: vi.fn((evt: string, fn: (e: unknown) => void) => {
      docListeners.get(evt)?.delete(fn);
    }),
  });
  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  return {
    fireKey: (key: string) => {
      for (const fn of docListeners.get('keydown') ?? []) fn({ key });
    },
    fireMouseDown: (target: unknown) => {
      for (const fn of docListeners.get('mousedown') ?? []) fn({ target });
    },
  };
}

describe('NotificationBell', () => {
  beforeEach(() => {
    resetHooks();
    mockDesktopStatus = 'default';
    requestPermissionMock.mockReset().mockResolvedValue('granted');
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
  });

  it('computeBellDot follows strict priority: mute > tier1 urgent > important(replyOnly) > all(reply||unread)', () => {
    expect(computeBellDot('mute', 5, 2, 3)).toBeNull();
    expect(computeBellDot('all', 0, 1, 0)).toBe('urgent');
    expect(computeBellDot('important', 0, 1, 0)).toBe('urgent');
    expect(computeBellDot('important', 5, 0, 0)).toBeNull();
    expect(computeBellDot('important', 0, 0, 1)).toBe('reply');
    expect(computeBellDot('all', 3, 0, 0)).toBe('reply');
    expect(computeBellDot('all', 0, 0, 1)).toBe('reply');
    expect(computeBellDot('all', 0, 0, 0)).toBeNull();
  });

  it('toggles popover, switches all 3 notify levels, renders 7/7 data-testids, and closes on Escape / outside mousedown', () => {
    const { fireKey, fireMouseDown } = installFakeDom();
    const onChangeLevel = vi.fn();
    const props: NotificationBellProps = {
      notifyLevel: 'important',
      onChangeLevel,
      unreadTotal: 4,
      tier1Total: 1,
      replyNeededCount: 2,
      onMarkAllRead: vi.fn(),
    };

    let tree = expandPopover(renderOnce(props));
    expect(findByProp(tree, 'data-bell-dot')?.props['data-bell-dot']).toBe('urgent');
    expect(findByTestId(tree, 'notification-bell-popover')).toBeNull();

    // Open popover
    (findByTestId(tree, 'notification-bell-btn')?.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: vi.fn(),
    });
    tree = expandPopover(renderOnce(props));
    expect(findByTestId(tree, 'notification-bell-popover')).not.toBeNull();
    expect(findByTestId(tree, 'notify-level-important')?.props['aria-checked']).toBe(true);
    expect(findByTestId(tree, 'enable-desktop-notify-btn')).not.toBeNull();
    expect(findByTestId(tree, 'mark-all-read-btn')?.props.disabled).toBe(false);

    (findByTestId(tree, 'notify-level-all')?.props.onClick as () => void)();
    (findByTestId(tree, 'notify-level-mute')?.props.onClick as () => void)();
    expect(onChangeLevel).toHaveBeenNthCalledWith(1, 'all');
    expect(onChangeLevel).toHaveBeenNthCalledWith(2, 'mute');

    // Escape closes popover
    fireKey('Escape');
    tree = expandPopover(renderOnce(props));
    expect(findByTestId(tree, 'notification-bell-popover')).toBeNull();

    // Re-open, then outside mousedown closes popover
    (findByTestId(tree, 'notification-bell-btn')?.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: vi.fn(),
    });
    tree = expandPopover(renderOnce(props));
    expect(findByTestId(tree, 'notification-bell-popover')).not.toBeNull();
    fireMouseDown({});
    tree = expandPopover(renderOnce(props));
    expect(findByTestId(tree, 'notification-bell-popover')).toBeNull();
  });

  it('handles all 4 desktop notification states, permission request, and mark-all-read disabled/close behavior', async () => {
    installFakeDom();
    const onMarkAllRead = vi.fn();
    const openBell = (props: NotificationBellProps) => {
      const initial = renderOnce(props);
      (findByTestId(initial, 'notification-bell-btn')?.props.onClick as (e: { stopPropagation: () => void }) => void)({
        stopPropagation: vi.fn(),
      });
      return expandPopover(renderOnce(props));
    };

    // 1. default -> click enable -> granted + mark-all-read disabled when unreadTotal=0
    const zeroProps: NotificationBellProps = {
      notifyLevel: 'all',
      onChangeLevel: vi.fn(),
      unreadTotal: 0,
      tier1Total: 0,
      onMarkAllRead,
    };
    let tree = openBell(zeroProps);
    expect(findByTestId(tree, 'mark-all-read-btn')?.props.disabled).toBe(true);
    (findByTestId(tree, 'enable-desktop-notify-btn')?.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    tree = expandPopover(renderOnce(zeroProps));
    expect(requestPermissionMock).toHaveBeenCalledTimes(1);
    expect(collectText(tree)).toContain('桌面通知已开启');

    // 2. denied state
    resetHooks();
    mockDesktopStatus = 'denied';
    tree = openBell({ ...zeroProps, unreadTotal: 2 });
    expect(collectText(tree)).toContain('浏览器已关闭通知权限');

    // 3. unsupported state + mark-all-read triggers callback & closes popover
    resetHooks();
    mockDesktopStatus = 'unsupported';
    const unreadProps = { ...zeroProps, unreadTotal: 2 };
    tree = openBell(unreadProps);
    expect(collectText(tree)).toContain('当前浏览器不支持桌面通知');
    (findByTestId(tree, 'mark-all-read-btn')?.props.onClick as () => void)();
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
    tree = expandPopover(renderOnce(unreadProps));
    expect(findByTestId(tree, 'notification-bell-popover')).toBeNull();
  });
});
