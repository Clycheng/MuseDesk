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

import {
  dismissLowDiskAlert,
  formatStorageBytes,
  HostMaintenanceSection,
  isLowDiskAlertDismissed,
} from '@/components/HostMaintenanceSection';
import { hostWS } from '@/lib/ws';
import { clearMaintenanceTimer } from '@/stores/slices/maintenance';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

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
  id: 'h_owner',
  name: 'Owner Mac',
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

const SHARED_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_shared',
  accessRole: 'member',
  accessMode: 'shared_scope',
};

const ISOLATED_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_isolated',
  accessRole: 'member',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_1',
};

const SAMPLE_REPORT: MaintenanceReport = {
  mode: 'status',
  generatedAt: 1735550000,
  managedBytes: 2.5 * 1024 * 1024 * 1024, // 2.50 GB
  totalReclaimableBytes: 0,
  totalFreedBytes: 0,
  disk: {
    path: '/Users/demo/.musedesk',
    totalBytes: 2 * 1024 * 1024 * 1024 * 1024, // 2.00 TB
    freeBytes: 15 * 1024 * 1024 * 1024, // 15.0 GB
    freePercent: 12.4,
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
  lastRunAt: 1735540000,
};

describe('Wave 6S US-03O6 HostMaintenanceSection & maintenance store slice', () => {
  const storageMap = new Map<string, string>();

  beforeEach(() => {
    resetHooks();
    clearMaintenanceTimer();
    storageMap.clear();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      dispatchEvent: () => true,
    });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, String(v));
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => storageMap.clear(),
    });
    useWorkspaceStore.setState({
      hosts: [OWNER_HOST, SHARED_HOST, ISOLATED_HOST],
      activeHostId: OWNER_HOST.id,
      wsStatus: 'connected',
      hostMaintenanceByHostId: {},
      flashText: null,
    });
  });

  afterEach(() => {
    resetHooks();
    clearMaintenanceTimer();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('formats B, KB, MB, GB, and TB cleanly', () => {
    expect(formatStorageBytes(0)).toBe('0 B');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatStorageBytes(15 * 1024 * 1024 * 1024)).toBe('15.0 GB');
    expect(formatStorageBytes(2 * 1024 * 1024 * 1024 * 1024)).toBe('2.00 TB');
  });

  it('strictly blocks non-owners (shared_scope & isolated_tenant) from rendering or sending WS frames', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const reqSpy = vi.fn();

    for (const memberHost of [SHARED_HOST, ISOLATED_HOST]) {
      resetHooks();
      const tree = renderHooked(() =>
        HostMaintenanceSection({
          open: true,
          host: memberHost,
          onRequestStatus: reqSpy,
        }),
      );
      expect(tree).toBeNull();

      useWorkspaceStore.getState().requestMaintenanceStatus(memberHost.id);
      useWorkspaceStore.getState().runMaintenanceDryRun(memberHost.id);
      useWorkspaceStore.getState().runMaintenanceClean(memberHost.id);
      useWorkspaceStore.getState().updateMaintenanceConfig(memberHost.id, { autoEnabled: false });
      // Also verify envelope dispatch fails closed for non-owner
      useWorkspaceStore.getState().handleEnvelope({
        v: 1,
        type: 'maintenance.state',
        hostId: memberHost.id,
        body: { ok: true, report: SAMPLE_REPORT },
      });
      expect(useWorkspaceStore.getState().hostMaintenanceByHostId[memberHost.id]).toBeUndefined();
    }

    expect(reqSpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('handles owner auto-status, Dry-Run preview (with L4 opt-in badge), anti-double-click Safe Clean, and auto-toggle persistence', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const reqSpy = vi.fn();

    // 1. Opening modal on owner online host triggers status request and displays GB/TB metrics
    const initialTree = renderHooked(() =>
      HostMaintenanceSection({
        open: true,
        host: OWNER_HOST,
        maintenanceState: { status: 'ready', report: SAMPLE_REPORT },
        onRequestStatus: reqSpy,
      }),
    );
    expect(reqSpy).toHaveBeenCalledTimes(1);
    expect(extractText(findByTestId(initialTree, 'host-maintenance-managed-bytes'))).toContain('2.50 GB');
    expect(extractText(findByTestId(initialTree, 'host-maintenance-disk-free'))).toContain('15.0 GB / 2.00 TB');

    // 2. Store Dry-Run roundtrip -> shows L1 + L4 opt-in badge
    useWorkspaceStore.getState().runMaintenanceDryRun(OWNER_HOST.id, false);
    expect(sendSpy).toHaveBeenCalledWith('maintenance.dry_run', '', '', { includeDevCaches: false });
    expect(useWorkspaceStore.getState().hostMaintenanceByHostId[OWNER_HOST.id]?.status).toBe('dry_running');

    // While dry_running, second clean/dry_run click is blocked (anti-double-click)
    sendSpy.mockClear();
    useWorkspaceStore.getState().runMaintenanceClean(OWNER_HOST.id);
    expect(sendSpy).not.toHaveBeenCalled();

    const dryRunReport: MaintenanceReport = {
      ...SAMPLE_REPORT,
      mode: 'dry_run',
      totalReclaimableBytes: 420 * 1024 * 1024,
      categories: [
        {
          layer: 'L1',
          id: 'worktrees',
          label: '托管 Worktree',
          safeAuto: true,
          itemCount: 2,
          reclaimableBytes: 300 * 1024 * 1024,
          freedBytes: 0,
          skippedCount: 1,
          items: [],
        },
        {
          layer: 'L4',
          id: 'dev_caches',
          label: '开发构建缓存',
          safeAuto: false,
          itemCount: 1,
          reclaimableBytes: 120 * 1024 * 1024,
          freedBytes: 0,
          skippedCount: 0,
          items: [],
        },
      ],
    };
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'maintenance.dry_run.result',
      hostId: OWNER_HOST.id,
      body: { ok: true, report: dryRunReport },
    });

    const dryState = useWorkspaceStore.getState().hostMaintenanceByHostId[OWNER_HOST.id];
    expect(dryState?.status).toBe('ready');
    resetHooks();
    const dryTree = renderHooked(() =>
      HostMaintenanceSection({ open: true, host: OWNER_HOST, maintenanceState: dryState }),
    );
    expect(findByTestId(dryTree, 'host-maintenance-dry-run-result')).toBeTruthy();
    expect(findByTestId(dryTree, 'host-maintenance-l4-manual-badge')).toBeTruthy();
    expect(extractText(findByTestId(dryTree, 'host-maintenance-dry-run-result'))).toContain('420 MB');

    // 3. One-click Safe Clean roundtrip -> disables while cleaning, then displays actual freed bytes & clears dryRunReport
    useWorkspaceStore.getState().runMaintenanceClean(OWNER_HOST.id);
    expect(sendSpy).toHaveBeenCalledWith('maintenance.run', '', '', {});
    const cleaningState = useWorkspaceStore.getState().hostMaintenanceByHostId[OWNER_HOST.id];
    resetHooks();
    const cleaningTree = renderHooked(() =>
      HostMaintenanceSection({ open: true, host: OWNER_HOST, maintenanceState: cleaningState }),
    );
    expect(findByTestId(cleaningTree, 'host-maintenance-clean-btn')?.props.disabled).toBe(true);

    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'maintenance.run.result',
      hostId: OWNER_HOST.id,
      body: {
        ok: true,
        report: { ...SAMPLE_REPORT, mode: 'clean', totalFreedBytes: 300 * 1024 * 1024 },
      },
    });
    const cleanedState = useWorkspaceStore.getState().hostMaintenanceByHostId[OWNER_HOST.id];
    expect(cleanedState?.dryRunReport).toBeUndefined();
    expect(cleanedState?.lastRunFreedBytes).toBe(300 * 1024 * 1024);
    resetHooks();
    const cleanedTree = renderHooked(() =>
      HostMaintenanceSection({ open: true, host: OWNER_HOST, maintenanceState: cleanedState }),
    );
    expect(extractText(findByTestId(cleanedTree, 'host-maintenance-clean-feedback'))).toContain('300 MB');

    // 4. Auto-maintenance toggle persistence
    const updateSpy = vi.fn();
    resetHooks();
    const toggleTree = renderHooked(() =>
      HostMaintenanceSection({
        open: true,
        host: OWNER_HOST,
        maintenanceState: cleanedState,
        onUpdateConfig: updateSpy,
      }),
    );
    const toggleBtn = findByTestId(toggleTree, 'host-maintenance-auto-toggle');
    expect(toggleBtn?.props['aria-pressed']).toBe(true);
    (toggleBtn?.props.onClick as () => void)();
    expect(updateSpy).toHaveBeenCalledWith({ autoEnabled: false });

    useWorkspaceStore.getState().updateMaintenanceConfig(OWNER_HOST.id, { autoEnabled: false });
    expect(sendSpy).toHaveBeenCalledWith('maintenance.config.update', '', '', { autoEnabled: false });
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'maintenance.config.result',
      hostId: OWNER_HOST.id,
      body: {
        ok: true,
        config: { ...SAMPLE_REPORT.config, autoEnabled: false },
        report: { ...SAMPLE_REPORT, config: { ...SAMPLE_REPORT.config, autoEnabled: false } },
      },
    });
    expect(
      useWorkspaceStore.getState().hostMaintenanceByHostId[OWNER_HOST.id]?.report?.config.autoEnabled,
    ).toBe(false);
  });

  it('shows dual-threshold low-disk alert with 24h localStorage dismiss cooldown and renders offline CLI hints', () => {
    const stateWithAlert: HostMaintenanceState = { status: 'ready', report: SAMPLE_REPORT };
    const renderAlert = () =>
      renderHooked(() =>
        HostMaintenanceSection({ open: true, host: OWNER_HOST, maintenanceState: stateWithAlert }),
      );

    let tree = renderAlert();
    expect(findByTestId(tree, 'host-maintenance-low-disk-alert')).toBeTruthy();

    // Dismissing hides banner and writes 24h cooldown in localStorage
    (findByTestId(tree, 'host-maintenance-dismiss-low-disk')?.props.onClick as () => void)();
    tree = renderAlert();
    expect(findByTestId(tree, 'host-maintenance-low-disk-alert')).toBeNull();
    expect(isLowDiskAlertDismissed(OWNER_HOST.id)).toBe(true);

    // Cooldown expires after > 24h
    const baseNow = 1_700_000_000_000;
    dismissLowDiskAlert('h_ttl', baseNow);
    expect(isLowDiskAlertDismissed('h_ttl', baseNow + 23 * 3600 * 1000)).toBe(true);
    expect(isLowDiskAlertDismissed('h_ttl', baseNow + 24 * 3600 * 1000 + 1)).toBe(false);

    // Offline host renders CLI self-rescue commands & store sets offline error without sending WS frame
    const offlineHost: Host = { ...OWNER_HOST, id: 'h_offline', status: 'offline' };
    useWorkspaceStore.setState({ hosts: [offlineHost] });
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    useWorkspaceStore.getState().runMaintenanceClean(offlineHost.id);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().hostMaintenanceByHostId[offlineHost.id]?.status).toBe('error');
    expect(useWorkspaceStore.getState().hostMaintenanceByHostId[offlineHost.id]?.error).toContain('离线');

    resetHooks();
    const offlineTree = renderHooked(() =>
      HostMaintenanceSection({ open: true, host: offlineHost }),
    );
    const offlineBlock = findByTestId(offlineTree, 'host-maintenance-offline');
    expect(offlineBlock).toBeTruthy();
    expect(extractText(offlineBlock)).toContain('musedesk-node maintenance dry-run --json');
    expect(extractText(offlineBlock)).toContain('musedesk-node maintenance clean --json');
  });

  it('Wave 6U: highlights on focusMaintenance, renders lastAuditSummary/lastRunAt, and toggles collapsible CLI commands when online', () => {
    const richState: HostMaintenanceState = {
      status: 'ready',
      report: {
        ...SAMPLE_REPORT,
        lastAuditSummary: '已释放 180 MB（清理 2 个托管 worktree，跳过 1 个活跃）',
      },
    };
    const renderRich = () =>
      renderHooked(() =>
        HostMaintenanceSection({
          open: true,
          host: OWNER_HOST,
          maintenanceState: richState,
          focusMaintenance: true,
        }),
      );

    // 1. First render triggers focusMaintenance effect -> next render exposes data-focused="true"
    let tree = renderRich();
    expect(extractText(findByTestId(tree, 'host-maintenance-audit-summary'))).toContain('已释放 180 MB');
    expect(extractText(findByTestId(tree, 'host-maintenance-audit-summary'))).toContain('上次维护');
    expect(findByTestId(tree, 'host-maintenance-cli-panel')).toBeNull();

    // 2. Toggle collapsible CLI panel while online
    (findByTestId(tree, 'host-maintenance-cli-toggle')?.props.onClick as () => void)();
    tree = renderRich();
    expect(findByTestId(tree, 'host-maintenance-section')?.props['data-focused']).toBe('true');
    const cliPanel = findByTestId(tree, 'host-maintenance-cli-panel');
    expect(cliPanel).toBeTruthy();
    expect(extractText(cliPanel)).toContain('musedesk-node maintenance dry-run --json');
    expect(extractText(cliPanel)).toContain('musedesk-node maintenance clean --json');
  });

  it('Wave 6V P2-1: calls scrollIntoView strictly once per open cycle despite re-renders with new callbacks, and resets on close', () => {
    const scrollSpy = vi.fn();
    const renderWithFreshCallback = (open: boolean) =>
      renderHooked(() => {
        const tree = HostMaintenanceSection({
          open,
          host: OWNER_HOST,
          maintenanceState: { status: 'ready', report: SAMPLE_REPORT },
          focusMaintenance: true,
          onRequestStatus: () => {},
        });
        // Attach mock DOM element with scrollIntoView to the rendered section ref
        const sectionEl = findByTestId(tree, 'host-maintenance-section');
        const refObj = (sectionEl as unknown as { ref?: { current: unknown } })?.ref;
        if (refObj && !refObj.current) {
          refObj.current = { scrollIntoView: scrollSpy };
        }
        return tree;
      });

    // 1. Open with focusMaintenance=true -> scrollIntoView called once
    renderWithFreshCallback(true);
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // 2. Re-render repeatedly with new onRequestStatus closures while still open -> NOT called again
    renderWithFreshCallback(true);
    renderWithFreshCallback(true);
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // 3. Close and reopen -> focusedOpenRef resets, so scrollIntoView fires once more
    renderWithFreshCallback(false);
    renderWithFreshCallback(true);
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });
});
