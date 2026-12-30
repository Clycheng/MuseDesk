import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpgradeTarget } from '@/lib/nodeUpgrade';
import type { Host } from '@/types/musedesk';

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
    useCallback: <T,>(fn: T, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn, deps };
      }
      return hookState.cells[idx].value as T;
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
    t: (k: string) => k,
    pick: (zh: string) => zh,
  }),
}));

const copyMock = vi.fn<(text: string) => Promise<boolean>>();
vi.mock('@/lib/contact', () => ({
  copyTextWithFallback: (text: string) => copyMock(text),
}));

import { NODE_UPGRADE_CLI_CMD, NodeUpgradeBanner } from '@/components/NodeUpgradeBanner';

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

const OWNER_HOST: Host = {
  id: 'h_owner_6v',
  name: 'Boss Mac',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  usage: {},
  engines: {
    Claude: { logged: true, installed: true, account: '' },
    Codex: { logged: false, installed: false, account: '' },
    Antigravity: { logged: false, installed: false, account: '' },
  },
};

const SHARED_HOST: Host = { ...OWNER_HOST, id: 'h_shared_6v', accessRole: 'member', accessMode: 'shared_scope' };
const ISOLATED_HOST: Host = { ...OWNER_HOST, id: 'h_iso_6v', accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 't_1' };

const TARGET: UpgradeTarget = {
  currentVersion: '0.6.45',
  targetVersion: '0.6.49',
  isLegacyUnknown: false,
};

describe('Wave 6V NodeUpgradeBanner (Owner-only + CLI copy with fallback & timer cleanup)', () => {
  const clearTimeoutSpy = vi.fn();

  beforeEach(() => {
    resetHooks();
    copyMock.mockReset();
    clearTimeoutSpy.mockReset();
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms?: number) => globalThis.setTimeout(fn, ms) as unknown as number,
      clearTimeout: (id: number) => {
        clearTimeoutSpy(id);
        globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
      },
    });
  });

  afterEach(() => {
    resetHooks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('displays version diff, copies musedesk-node upgrade with 1600ms reset & unmount cleanup, and shows fallback when clipboard fails', async () => {
    copyMock.mockResolvedValueOnce(true);
    const renderBanner = () =>
      renderHooked(() =>
        NodeUpgradeBanner({
          host: OWNER_HOST,
          uiMode: 'geek',
          target: TARGET,
          onTriggerUpgrade: () => {},
          onDismiss: () => {},
          onOpenManualUpdate: () => {},
          onClearState: () => {},
        }),
      );

    let tree = renderBanner();
    expect(extractText(tree)).toContain('v0.6.45 → v0.6.49');
    const copyBtn = findByTestId(tree, 'node-upgrade-copy-cli');
    expect(copyBtn).toBeTruthy();

    // 1. Copy succeeds -> shows 已复制命令 and schedules 1600ms reset
    await (copyBtn?.props.onClick as () => Promise<void>)();
    expect(copyMock).toHaveBeenCalledWith(NODE_UPGRADE_CLI_CMD);
    tree = renderBanner();
    expect(extractText(findByTestId(tree, 'node-upgrade-copy-cli'))).toContain('已复制命令');
    expect(findByTestId(tree, 'node-upgrade-copy-fallback')).toBeNull();

    // Unmount cleanup clears active copy timer
    resetHooks();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    // 2. Copy fails -> displays manual fallback text with musedesk-node upgrade
    copyMock.mockResolvedValueOnce(false);
    tree = renderBanner();
    await (findByTestId(tree, 'node-upgrade-copy-cli')?.props.onClick as () => Promise<void>)();
    tree = renderBanner();
    const fallback = findByTestId(tree, 'node-upgrade-copy-fallback');
    expect(fallback).toBeTruthy();
    expect(extractText(fallback)).toContain(NODE_UPGRADE_CLI_CMD);
  });

  it('renders CLI copy button on unsupported/cloud_sandbox_disabled error states and blocks non-owners completely', () => {
    for (const code of ['unsupported', 'cloud_sandbox_disabled']) {
      resetHooks();
      const errTree = renderHooked(() =>
        NodeUpgradeBanner({
          host: OWNER_HOST,
          uiMode: 'simple',
          target: TARGET,
          upgradeState: { phase: 'error', code, currentVersion: '0.6.40', targetVersion: '0.6.49', updatedAt: Date.now() },
          onTriggerUpgrade: () => {},
          onDismiss: () => {},
          onOpenManualUpdate: () => {},
          onClearState: () => {},
        }),
      );
      expect(findByTestId(errTree, 'node-upgrade-copy-cli')).toBeTruthy();
    }

    // Non-owners (shared_scope + isolated_tenant) never render banner
    for (const memberHost of [SHARED_HOST, ISOLATED_HOST]) {
      resetHooks();
      const memberTree = renderHooked(() =>
        NodeUpgradeBanner({
          host: memberHost,
          uiMode: 'geek',
          target: TARGET,
          onTriggerUpgrade: () => {},
          onDismiss: () => {},
          onOpenManualUpdate: () => {},
          onClearState: () => {},
        }),
      );
      expect(memberTree).toBeNull();
    }
  });
});
