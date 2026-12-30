import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagnosticsReport, Host } from '@/types/musedesk';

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

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN' as const,
    setLocale: vi.fn(),
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

const copyMock = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
vi.mock('@/lib/contact', () => ({
  copyTextWithFallback: (...args: unknown[]) => copyMock(...(args as [])),
}));

import {
  HostDiagnosticsErrorCard,
  type HostDiagnosticsErrorCardProps,
  HostDiagnosticsOfflineCard,
  type HostDiagnosticsOfflineCardProps,
  HostDiagnosticsReadyPreview,
  type HostDiagnosticsReadyPreviewProps,
} from './HostDiagnosticsPreview';
import {
  formatDiagnosticsFilename,
  HostDiagnosticsSection,
  type HostDiagnosticsSectionProps,
} from './HostDiagnosticsSection';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: HostDiagnosticsSectionProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = HostDiagnosticsSection(props);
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

function expandKnown(node: ReactNode): ReactNode {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandKnown);
  if (isValidElement(node)) {
    if (node.type === HostDiagnosticsOfflineCard) {
      return expandKnown(HostDiagnosticsOfflineCard(node.props as HostDiagnosticsOfflineCardProps));
    }
    if (node.type === HostDiagnosticsErrorCard) {
      return expandKnown(HostDiagnosticsErrorCard(node.props as HostDiagnosticsErrorCardProps));
    }
    if (node.type === HostDiagnosticsReadyPreview) {
      return expandKnown(HostDiagnosticsReadyPreview(node.props as HostDiagnosticsReadyPreviewProps));
    }
    const props = node.props as { children?: ReactNode };
    if (props.children !== undefined) {
      return { ...node, props: { ...props, children: expandKnown(props.children) } };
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

function makeHost(id = 'host-1', status: Host['status'] = 'online'): Host {
  return {
    id,
    name: 'Mac Studio',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status,
    engines: {},
    usage: {},
  };
}

const SAMPLE_REPORT: DiagnosticsReport = {
  schemaVersion: 1,
  generatedAt: '2026-12-30T22:00:00Z',
  source: 'node_live',
  nodeVersion: '0.6.67',
  os: 'darwin',
  arch: 'arm64',
  goVersion: 'go1.24.0',
  uptimeSec: 3600,
  engines: [
    { id: 'claude', displayName: 'Claude', kind: 'builtin', installed: true, ready: true, enabled: true },
    { id: 'codex', displayName: 'Codex', kind: 'builtin', installed: true, ready: false, enabled: true },
  ],
  runtime: {
    agentCount: 4,
    threadCount: 8,
    activeSessionCount: 3,
    evictedIdleSessions: 1,
    activeWorkflowCount: 1,
    pausedRelayCheckpoints: 0,
    sqliteSizeBytes: 204800,
    sqliteWritable: true,
  },
  recentErrors: [{ ts: 1700000000, component: 'ws', code: 'EOF', message: 'reconnected' }],
};

describe('HostDiagnosticsSection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHooks();
    copyMock.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('renders offline CLI command, handles copy success/fallback, and auto-resets timer', async () => {
    const props: HostDiagnosticsSectionProps = { open: true, host: makeHost('h1', 'offline') };
    let tree = expandKnown(renderOnce(props));
    expect(findByTestId(tree, 'host-diagnostics-offline')).not.toBeNull();
    expect(findByTestId(tree, 'host-diagnostics-export-btn')).toBeNull();

    await (findByTestId(tree, 'host-diagnostics-cli-copy')?.props.onClick as () => Promise<void>)();
    expect(copyMock).toHaveBeenCalledWith('musedesk-node doctor --export');
    tree = expandKnown(renderOnce(props));
    expect(collectText(findByTestId(tree, 'host-diagnostics-cli-copy'))).toContain('已复制');
    expect(collectText(tree)).toContain('已复制终端命令');

    vi.advanceTimersByTime(1600);
    tree = expandKnown(renderOnce(props));
    expect(collectText(findByTestId(tree, 'host-diagnostics-cli-copy'))).toContain('复制');

    copyMock.mockResolvedValueOnce(false);
    await (findByTestId(tree, 'host-diagnostics-cli-copy')?.props.onClick as () => Promise<void>)();
    tree = expandKnown(renderOnce(props));
    expect(collectText(tree)).toContain('当前浏览器限制自动复制，请手动选择上方命令复制。');
  });

  it('shows loading disabled state, ready 4-metric preview, JSON toggle, copy/download, and error retry', async () => {
    const onRequestDiagnostics = vi.fn();
    const host = makeHost('h1', 'online');

    // Loading state disables export button
    const loadingTree = expandKnown(
      renderOnce({ open: true, host, diagnosticsState: { status: 'loading' }, onRequestDiagnostics }),
    );
    const loadingBtn = findByTestId(loadingTree, 'host-diagnostics-export-btn');
    expect(loadingBtn?.props.disabled).toBe(true);
    expect(loadingBtn?.props['data-loading']).toBe('true');

    // Click export to reveal panel, then inspect ready report
    resetHooks();
    const baseProps: HostDiagnosticsSectionProps = {
      open: true,
      host,
      diagnosticsState: { status: 'ready', report: SAMPLE_REPORT },
      onRequestDiagnostics,
    };
    let tree = expandKnown(renderOnce(baseProps));
    (findByTestId(tree, 'host-diagnostics-export-btn')?.props.onClick as () => void)();
    expect(onRequestDiagnostics).toHaveBeenCalledTimes(1);

    tree = expandKnown(renderOnce(baseProps));
    const previewText = collectText(findByTestId(tree, 'host-diagnostics-preview'));
    expect(previewText).toContain('v0.6.67 · darwin/arm64');
    expect(previewText).toContain('1 / 2');
    expect(previewText).toContain('3 活跃 · 已回收 1');
    expect(previewText).toContain('1 条');

    // Toggle raw JSON preview
    expect(findByTestId(tree, 'host-diagnostics-json-pre')).toBeNull();
    (findByTestId(tree, 'host-diagnostics-json-toggle')?.props.onClick as () => void)();
    tree = expandKnown(renderOnce(baseProps));
    expect(collectText(findByTestId(tree, 'host-diagnostics-json-pre'))).toContain('"nodeVersion": "0.6.67"');

    // Copy JSON success & failure fallback
    await (findByTestId(tree, 'host-diagnostics-copy-btn')?.props.onClick as () => Promise<void>)();
    tree = expandKnown(renderOnce(baseProps));
    expect(collectText(findByTestId(tree, 'host-diagnostics-copy-btn'))).toContain('已复制');

    copyMock.mockResolvedValueOnce(false);
    await (findByTestId(tree, 'host-diagnostics-copy-btn')?.props.onClick as () => Promise<void>)();
    tree = expandKnown(renderOnce(baseProps));
    expect(collectText(tree)).toContain('当前浏览器限制自动复制，请展开 JSON 原文手动复制或直接下载文件。');

    // Download .json creates anchor, clicks, removes, and revokes object URL
    const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    const appendChild = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:diag-1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('document', { createElement: vi.fn(() => anchor), body: { appendChild } });
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    (findByTestId(tree, 'host-diagnostics-download-btn')?.props.onClick as () => void)();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toMatch(/^musedesk-diagnostics-\d{8}-\d{4}\.json$/);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:diag-1');
    expect(formatDiagnosticsFilename(new Date(2026, 11, 30, 9, 5))).toBe('musedesk-diagnostics-20261230-0905.json');

    // Error state retry invokes onRequestDiagnostics
    const errTree = expandKnown(
      renderOnce({ open: true, host, diagnosticsState: { status: 'error' }, onRequestDiagnostics }),
    );
    const errCard = findByTestId(errTree, 'host-diagnostics-error');
    expect(errCard).not.toBeNull();
    const retryBtn = findAllButtons(errCard).find((b) => collectText(b) === '重试');
    (retryBtn?.props.onClick as () => void)();
    expect(onRequestDiagnostics).toHaveBeenCalledTimes(2);
  });

  it('resets local state and clears copyTimerRef on open=false, host.id change, and unmount', async () => {
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const hostA = makeHost('host-a', 'online');
    const hostB = makeHost('host-b', 'online');
    const readyState = { status: 'ready' as const, report: SAMPLE_REPORT };

    let tree = expandKnown(renderOnce({ open: true, host: hostA, diagnosticsState: readyState }));
    (findByTestId(tree, 'host-diagnostics-export-btn')?.props.onClick as () => void)();
    tree = expandKnown(renderOnce({ open: true, host: hostA, diagnosticsState: readyState }));
    await (findByTestId(tree, 'host-diagnostics-copy-btn')?.props.onClick as () => Promise<void>)();

    // 1. Switching host.id clears timer & collapses preview
    renderOnce({ open: true, host: hostB, diagnosticsState: readyState });
    expect(clearSpy).toHaveBeenCalledTimes(1);
    const afterHostSwitch = expandKnown(renderOnce({ open: true, host: hostB, diagnosticsState: readyState }));
    expect(findByTestId(afterHostSwitch, 'host-diagnostics-preview')).toBeNull();

    // 2. Re-open preview, copy, then open=false clears timer
    (findByTestId(afterHostSwitch, 'host-diagnostics-export-btn')?.props.onClick as () => void)();
    tree = expandKnown(renderOnce({ open: true, host: hostB, diagnosticsState: readyState }));
    await (findByTestId(tree, 'host-diagnostics-copy-btn')?.props.onClick as () => Promise<void>)();
    renderOnce({ open: false, host: hostB, diagnosticsState: readyState });
    expect(clearSpy).toHaveBeenCalledTimes(2);

    // 3. Unmount clears pending copyTimerRef
    tree = expandKnown(renderOnce({ open: true, host: hostB, diagnosticsState: readyState }));
    (findByTestId(tree, 'host-diagnostics-export-btn')?.props.onClick as () => void)();
    tree = expandKnown(renderOnce({ open: true, host: hostB, diagnosticsState: readyState }));
    await (findByTestId(tree, 'host-diagnostics-copy-btn')?.props.onClick as () => Promise<void>)();
    resetHooks();
    expect(clearSpy).toHaveBeenCalledTimes(3);
  });
});
