import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Host } from '@/types/musedesk';

interface HookCell {
  value: unknown;
  deps?: unknown[];
  cleanup?: () => void;
}

const hookState = {
  active: false,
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
      if (!hookState.active) return actual.useState(initial);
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
      if (!hookState.active) return actual.useRef(initial);
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: { current: initial } };
      return hookState.cells[idx].value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: unknown[]) => {
      if (!hookState.active) return actual.useCallback(fn, deps);
      return fn;
    },
    useLayoutEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      if (!hookState.active) return actual.useLayoutEffect(fn, deps);
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      if (!hookState.active) return actual.useEffect(fn, deps);
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) hookState.pendingEffects.push({ idx, fn, deps });
    },
  };
});

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    createPortal: (node: ReactNode) => node,
  };
});

vi.mock('@/lib/i18n', async () => {
  const actual = await vi.importActual<typeof import('@/lib/i18n')>('@/lib/i18n');
  return {
    ...actual,
    useT: () => {
      if (!hookState.active) return actual.useT();
      return {
        locale: 'zh-CN' as const,
        setLocale: vi.fn(),
        t: (k: string) => k,
        pick: (zh: string, _en: string) => zh,
      };
    },
  };
});

vi.mock('@/features/command-center/CommandCenterPopover', async () => {
  const actual = await vi.importActual<typeof import('@/features/command-center/CommandCenterPopover')>(
    '@/features/command-center/CommandCenterPopover',
  );
  return {
    ...actual,
    useLiveCommandCenter: (hostId: string | undefined, agents: Agent[]) => {
      if (!hookState.active) return actual.useLiveCommandCenter(hostId, agents);
      return {
        summary: {
          workingAgents: [],
          proposalItems: [],
          hasUrgentDecision: false,
          recoverableThreads: [],
        },
        draftActionBusyById: {},
        selectThread: vi.fn(),
        approveDraftPlan: vi.fn(),
        rejectDraftPlan: vi.fn(),
      };
    },
  };
});

import { DynamicIsland } from '@/components/DynamicIsland';
import { DynamicIslandCompactPill } from '@/components/DynamicIslandCompactPill';
import { DynamicIslandExpandedPanel } from '@/components/DynamicIslandExpandedPanel';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  hookState.active = false;
}

function renderInteractive<T>(fn: () => T): T {
  hookState.active = true;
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

function findByAttr(node: ReactNode, attr: string, value: string): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByAttr(item, attr, value);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props[attr] === value) return node as AnyEl;
    return findByAttr(props.children as ReactNode, attr, value);
  }
  return null;
}

function makeHost(overrides: Partial<Host> = {}): Host {
  return {
    id: 'h1',
    name: 'Mac Studio',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status: 'online',
    engines: {
      Codex: { installed: true, logged: true, account: 'pro@dev' },
      Claude: { installed: true, logged: true, account: 'max@dev' },
      Antigravity: { installed: true, logged: false, account: '' },
    },
    usage: {
      Codex: { plan: 'Pro', used: 25, reset: '2h', today: 12 },
      Claude: { plan: 'Max', used: 85, reset: '1h', today: 18 },
    },
    engineCatalog: [
      {
        engine: 'deepseek-v3',
        displayName: 'DeepSeek V3',
        provider: 'deepseek',
        kind: 'api_openai',
        model: 'deepseek-chat',
        enabled: true,
        installed: true,
        loggedIn: true,
      },
    ],
    ...overrides,
  };
}

const sampleAgent: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: '林夏',
  role: '前端工程师',
  engine: 'Claude',
  grad: 1,
  workspace: '/code/app',
  status: 'idle',
};

describe('DynamicIsland modular split and interaction regression', () => {
  const docListeners = new Map<string, Set<(ev: Event) => void>>();
  const winListeners = new Map<string, Set<(ev: Event) => void>>();

  const setupDomStubs = () => {
    docListeners.clear();
    winListeners.clear();
    vi.stubGlobal('window', {
      innerWidth: 1280,
      addEventListener: (type: string, fn: (ev: Event) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Event) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal('document', {
      body: {},
      addEventListener: (type: string, fn: (ev: Event) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)?.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Event) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    });
  };

  const injectButtonRectRef = () => {
    // hookState.cells[2] is buttonRef (0=open, 1=rootRef, 2=buttonRef)
    const btnRefCell = hookState.cells[2]?.value as { current: unknown } | undefined;
    if (btnRefCell) {
      btnRefCell.current = {
        getBoundingClientRect: () => ({ left: 400, right: 560, top: 8, bottom: 42, width: 160, height: 34 }),
      };
    }
  };

  beforeEach(() => {
    resetHooks();
    setupDomStubs();
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
  });

  it('calls onOpenAuth when unauthenticated and keeps expanded panel closed', () => {
    const onOpenAuth = vi.fn();
    let tree = renderInteractive(() =>
      DynamicIsland({ authenticated: false, host: null, agents: [], flashText: null, onOpenAuth }),
    );
    const pillEl = findByType<Parameters<typeof DynamicIslandCompactPill>[0]>(tree, DynamicIslandCompactPill)!;
    expect(collectText(DynamicIslandCompactPill(pillEl.props))).toContain('请登录 MuseDesk');

    const compactBtn = findAllByType(tree, 'button')[0];
    (compactBtn.props.onClick as () => void)();
    expect(onOpenAuth).toHaveBeenCalledTimes(1);

    tree = renderInteractive(() =>
      DynamicIsland({ authenticated: false, host: null, agents: [], flashText: null, onOpenAuth }),
    );
    expect(findByAttr(tree, 'data-dynamic-island-panel', 'true')).toBeNull();
  });

  it('expands unpaired host guide, triggers onOpenWizard, and closes on Escape', () => {
    const onOpenWizard = vi.fn();
    let tree = renderInteractive(() =>
      DynamicIsland({ authenticated: true, host: null, agents: [], flashText: null, onOpenWizard }),
    );
    injectButtonRectRef();

    (findAllByType(tree, 'button')[0].props.onClick as () => void)();
    tree = renderInteractive(() =>
      DynamicIsland({ authenticated: true, host: null, agents: [], flashText: null, onOpenWizard }),
    );
    expect(findByAttr(tree, 'data-dynamic-island-panel', 'true')).not.toBeNull();

    const panelEl = findByType<Parameters<typeof DynamicIslandExpandedPanel>[0]>(tree, DynamicIslandExpandedPanel)!;
    const panelRendered = DynamicIslandExpandedPanel(panelEl.props);
    expect(collectText(panelRendered)).toContain('接入主机');

    // Escape closes the expanded panel cleanly
    for (const fn of docListeners.get('keydown') ?? []) fn({ key: 'Escape' } as unknown as Event);
    tree = renderInteractive(() =>
      DynamicIsland({ authenticated: true, host: null, agents: [], flashText: null, onOpenWizard }),
    );
    expect(findByAttr(tree, 'data-dynamic-island-panel', 'true')).toBeNull();

    // Reopen and click Connect -> fires onOpenWizard and closes panel
    (findAllByType(tree, 'button')[0].props.onClick as () => void)();
    tree = renderInteractive(() =>
      DynamicIsland({ authenticated: true, host: null, agents: [], flashText: null, onOpenWizard }),
    );
    const reopenedPanel = findByType<Parameters<typeof DynamicIslandExpandedPanel>[0]>(tree, DynamicIslandExpandedPanel)!;
    const connectBtn = findAllByType(DynamicIslandExpandedPanel(reopenedPanel.props), 'button')[0];
    (connectBtn.props.onClick as () => void)();
    expect(onOpenWizard).toHaveBeenCalledTimes(1);
  });

  it('renders online quota rings, api badge, custom engine card, low-quota swap, refresh & engines callbacks', () => {
    const host = makeHost();
    const onSwapEngine = vi.fn();
    const onRefreshQuota = vi.fn();
    const onOpenEngines = vi.fn();
    const onOpenAccounts = vi.fn();

    let tree = renderInteractive(() =>
      DynamicIsland({
        authenticated: true,
        host,
        agents: [sampleAgent],
        flashText: null,
        onSwapEngine,
        onRefreshQuota,
        onOpenEngines,
        onOpenAccounts,
      }),
    );
    injectButtonRectRef();

    // Compact pill shows low engine remaining % and +1 API badge
    const pillEl = findByType<Parameters<typeof DynamicIslandCompactPill>[0]>(tree, DynamicIslandCompactPill)!;
    const pillRendered = DynamicIslandCompactPill(pillEl.props);
    expect(collectText(pillRendered)).toContain('Claude 剩余 15%');
    const apiBadge = findByAttr(pillRendered, 'data-testid', 'dynamic-island-api-badge');
    expect(apiBadge).not.toBeNull();
    expect(collectText(apiBadge)).toBe('+1');

    // Expand panel
    (findAllByType(tree, 'button')[0].props.onClick as () => void)();
    tree = renderInteractive(() =>
      DynamicIsland({
        authenticated: true,
        host,
        agents: [sampleAgent],
        flashText: null,
        onSwapEngine,
        onRefreshQuota,
        onOpenEngines,
        onOpenAccounts,
      }),
    );
    const panelEl = findByType<Parameters<typeof DynamicIslandExpandedPanel>[0]>(tree, DynamicIslandExpandedPanel)!;
    const panelRendered = DynamicIslandExpandedPanel(panelEl.props);
    expect(findByAttr(panelRendered, 'data-testid', 'dynamic-island-custom-engine-deepseek-v3')).not.toBeNull();

    const buttons = findAllByType(panelRendered, 'button');
    const byText = (s: string) => buttons.find((b) => collectText(b).includes(s))!;
    (byText('换成 Codex').props.onClick as () => void)();
    expect(onSwapEngine).toHaveBeenCalledWith('Claude', 'Codex');

    (byText('刷新状态').props.onClick as () => void)();
    expect(onRefreshQuota).toHaveBeenCalledTimes(1);

    (byText('管理').props.onClick as () => void)();
    expect(onOpenEngines).toHaveBeenCalledTimes(1);

    (byText('AI 多账号池').props.onClick as () => void)();
    expect(onOpenAccounts).toHaveBeenCalledWith('Claude');
  });

  it('renders cleanly via SSR without document (commandCenter compatibility)', () => {
    resetHooks();
    vi.unstubAllGlobals();
    const html = renderToStaticMarkup(
      <DynamicIsland authenticated host={makeHost()} agents={[sampleAgent]} flashText={null} />,
    );
    expect(html).toContain('data-testid="dynamic-island-api-badge"');
    expect(html).toContain('+1');
    expect(html).not.toContain('data-dynamic-island-panel');
  });
});
