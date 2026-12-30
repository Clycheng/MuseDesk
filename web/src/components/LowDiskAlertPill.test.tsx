import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Host, HostMaintenanceState, MaintenanceReport } from '@/types/musedesk';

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
    t: (k: string) => k,
    pick: (zh: string) => zh,
  }),
}));

vi.mock('@/stores/useWorkspaceStore', () => ({
  useWorkspaceStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      hostMaintenanceByHostId: {},
      requestMaintenanceStatus: () => {},
    }),
}));

import { dismissLowDiskAlert, isLowDiskAlertDismissed } from '@/components/HostMaintenanceSection';
import { LowDiskAlertPill } from '@/components/LowDiskAlertPill';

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
  id: 'h_owner_6u',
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

const SHARED_HOST: Host = { ...OWNER_HOST, id: 'h_shared_6u', accessRole: 'member', accessMode: 'shared_scope' };
const ISOLATED_HOST: Host = { ...OWNER_HOST, id: 'h_iso_6u', accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 'ten_1' };

const LOW_DISK_REPORT: MaintenanceReport = {
  mode: 'status',
  generatedAt: 1735560000,
  managedBytes: 1.2 * 1024 * 1024 * 1024,
  totalReclaimableBytes: 0,
  totalFreedBytes: 0,
  disk: {
    path: '/Users/demo/.musedesk',
    totalBytes: 512 * 1024 * 1024 * 1024,
    freeBytes: 12.4 * 1024 * 1024 * 1024,
    freePercent: 9.8,
    lowDiskAlert: true,
  },
  config: {
    autoEnabled: true,
    intervalHours: 24,
    idleSessionTTLMinutes: 30,
    worktreeTTLDays: 7,
    artifactTTLDays: 7,
    optInDevCaches: false,
  },
  categories: [],
  lastRunAt: 1735550000,
};

describe('Wave 6U US-03O6 LowDiskAlertPill (Owner-only topbar alert)', () => {
  const storageMap = new Map<string, string>();

  beforeEach(() => {
    resetHooks();
    storageMap.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
      removeItem: (k: string) => { storageMap.delete(k); },
      clear: () => storageMap.clear(),
    });
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('silently requests maintenance status once when owner host is online & connected, renders pill on lowDiskAlert, opens maintenance focus on click, and supports single-session dismiss', () => {
    const reqSpy = vi.fn();
    const openSpy = vi.fn();

    // 1. Initial idle state: silently triggers requestStatus once, renders null until report arrives
    let tree = renderHooked(() =>
      LowDiskAlertPill({
        host: OWNER_HOST,
        wsStatus: 'connected',
        maintenanceState: undefined,
        onRequestStatus: reqSpy,
        onOpenHostMaintenance: openSpy,
      }),
    );
    expect(tree).toBeNull();
    expect(reqSpy).toHaveBeenCalledTimes(1);
    expect(reqSpy).toHaveBeenCalledWith(OWNER_HOST.id);

    // Re-render while still idle -> does NOT spam duplicate requestStatus
    tree = renderHooked(() =>
      LowDiskAlertPill({
        host: OWNER_HOST,
        wsStatus: 'connected',
        maintenanceState: undefined,
        onRequestStatus: reqSpy,
        onOpenHostMaintenance: openSpy,
      }),
    );
    expect(reqSpy).toHaveBeenCalledTimes(1);

    // 2. Report arrives with lowDiskAlert=true -> renders amber pill with free space & opens maintenance on click
    const readyState: HostMaintenanceState = { status: 'ready', report: LOW_DISK_REPORT };
    tree = renderHooked(() =>
      LowDiskAlertPill({
        host: OWNER_HOST,
        wsStatus: 'connected',
        maintenanceState: readyState,
        onRequestStatus: reqSpy,
        onOpenHostMaintenance: openSpy,
      }),
    );
    const pill = findByTestId(tree, 'low-disk-alert-pill');
    expect(pill).toBeTruthy();
    expect(extractText(pill)).toContain('12.4 GB');

    (findByTestId(tree, 'low-disk-alert-pill-open')?.props.onClick as () => void)();
    expect(openSpy).toHaveBeenCalledTimes(1);

    // 3. Single-session dismiss hides pill without writing 24h localStorage key
    (findByTestId(tree, 'low-disk-alert-pill-dismiss')?.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: () => {},
    });
    tree = renderHooked(() =>
      LowDiskAlertPill({
        host: OWNER_HOST,
        wsStatus: 'connected',
        maintenanceState: readyState,
        onRequestStatus: reqSpy,
        onOpenHostMaintenance: openSpy,
      }),
    );
    expect(tree).toBeNull();
    expect(isLowDiskAlertDismissed(OWNER_HOST.id)).toBe(false);
  });

  it('respects 24h localStorage dismiss cooldown and strictly blocks non-owners (shared_scope + isolated_tenant)', () => {
    const reqSpy = vi.fn();
    const openSpy = vi.fn();
    const readyState: HostMaintenanceState = { status: 'ready', report: LOW_DISK_REPORT };

    // 24h cooldown active -> pill hidden
    dismissLowDiskAlert(OWNER_HOST.id);
    const dismissedTree = renderHooked(() =>
      LowDiskAlertPill({
        host: OWNER_HOST,
        wsStatus: 'connected',
        maintenanceState: readyState,
        onRequestStatus: reqSpy,
        onOpenHostMaintenance: openSpy,
      }),
    );
    expect(dismissedTree).toBeNull();

    // Non-owners (shared_scope & isolated_tenant) -> 0 render, 0 requestStatus
    for (const memberHost of [SHARED_HOST, ISOLATED_HOST]) {
      resetHooks();
      const memberTree = renderHooked(() =>
        LowDiskAlertPill({
          host: memberHost,
          wsStatus: 'connected',
          maintenanceState: undefined,
          onRequestStatus: reqSpy,
          onOpenHostMaintenance: openSpy,
        }),
      );
      expect(memberTree).toBeNull();

      const memberWithAlertTree = renderHooked(() =>
        LowDiskAlertPill({
          host: memberHost,
          wsStatus: 'connected',
          maintenanceState: readyState,
          onRequestStatus: reqSpy,
          onOpenHostMaintenance: openSpy,
        }),
      );
      expect(memberWithAlertTree).toBeNull();
    }
    expect(reqSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
});
