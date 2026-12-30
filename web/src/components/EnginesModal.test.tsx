import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Host, PublicCustomEngineConfig, WsEnvelope } from '@/types/musedesk';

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

const sentCalls: Array<{ type: string; body: Record<string, unknown> }> = [];
vi.mock('@/lib/ws', () => ({
  hostWS: {
    send: (type: string, _t: string, _a: string, body: Record<string, unknown>) => {
      sentCalls.push({ type, body });
      return true;
    },
  },
}));

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ApiEngineFormSection } from '@/features/engines/ApiEngineFormSection';
import { EngineFormStatusBanners } from '@/features/engines/EngineFormFooter';
import { EnginesListView } from '@/features/engines/EnginesListView';
import { PluginCliFormSection } from '@/features/engines/PluginCliFormSection';
import { EnginesModal, type EnginesModalProps } from './EnginesModal';

type AnyEl = ReactElement<Record<string, unknown>>;

function resetHooks() {
  for (const c of hookState.cells) c?.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

function renderOnce(props: EnginesModalProps) {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = EnginesModal(props);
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

function makeHost(status: Host['status'] = 'online'): Host {
  return {
    id: 'host-1',
    name: 'Mac Studio',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status,
    engines: {
      Claude: { installed: true, logged: true, account: 'alice@claude' },
    },
    usage: {},
  };
}

const SAMPLE_ENGINE: PublicCustomEngineConfig = {
  id: 'deepseek',
  displayName: 'DeepSeek',
  kind: 'api_openai',
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  contextWindow: 128000,
  enabled: true,
  hasApiKey: true,
};

const SAMPLE_AGENTS: Agent[] = [
  {
    id: 'a1',
    rawId: 'a1',
    hostId: 'host-1',
    name: '后端顾问',
    role: '后端',
    engine: 'deepseek',
    grad: 1,
    workspace: '/work',
    status: 'idle',
  },
];

function installFakeDom() {
  const docListeners = new Map<string, Set<(e: KeyboardEvent) => void>>();
  const winListeners = new Map<string, Set<(e: Event) => void>>();
  vi.stubGlobal('document', {
    body: {},
    addEventListener: vi.fn((evt: string, fn: (e: KeyboardEvent) => void) => {
      if (!docListeners.has(evt)) docListeners.set(evt, new Set());
      docListeners.get(evt)?.add(fn);
    }),
    removeEventListener: vi.fn((evt: string, fn: (e: KeyboardEvent) => void) => {
      docListeners.get(evt)?.delete(fn);
    }),
  });
  vi.stubGlobal('window', {
    addEventListener: vi.fn((evt: string, fn: (e: Event) => void) => {
      if (!winListeners.has(evt)) winListeners.set(evt, new Set());
      winListeners.get(evt)?.add(fn);
    }),
    removeEventListener: vi.fn((evt: string, fn: (e: Event) => void) => {
      winListeners.get(evt)?.delete(fn);
    }),
  });
  const dispatchEnv = (env: Partial<WsEnvelope>) => {
    for (const fn of winListeners.get('musedesk:ws-envelope') ?? []) {
      fn({ detail: env } as unknown as Event);
    }
  };
  const dispatchKey = (key: string) => {
    for (const fn of docListeners.get('keydown') ?? []) fn({ key } as KeyboardEvent);
  };
  return { dispatchEnv, dispatchKey };
}

describe('EnginesModal', () => {
  beforeEach(() => {
    resetHooks();
    sentCalls.length = 0;
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
  });

  it('returns null in SSR when document is undefined', () => {
    vi.stubGlobal('document', undefined);
    expect(renderOnce({ open: true, onClose: vi.fn(), host: makeHost(), agents: [] })).toBeNull();
  });

  it('fetches engines.list on open, switches api/plugin_cli categories, preserves draft across reconnect (CR-0301-1), and handles Escape', () => {
    const { dispatchEnv, dispatchKey } = installFakeDom();
    const onClose = vi.fn();
    const props: EnginesModalProps = { open: true, onClose, host: makeHost('online'), agents: SAMPLE_AGENTS };

    let tree = renderOnce(props);
    expect(sentCalls.map((c) => c.type)).toEqual(['engines.list']);
    expect(findByTestId(tree, 'engines-modal')).not.toBeNull();

    // Deliver engines.list.result
    dispatchEnv({ type: 'engines.list.result', body: { ok: true, customEngines: [SAMPLE_ENGINE] } });
    tree = renderOnce(props);
    const listEl = findByType<{ customEngines: PublicCustomEngineConfig[] }>(tree, EnginesListView);
    expect(listEl?.props.customEngines).toHaveLength(1);

    // Click add button -> enters form view with 3 category testids
    (findByTestId(tree, 'engines-add-btn')?.props.onClick as () => void)();
    tree = renderOnce(props);
    expect(findByTestId(tree, 'engine-category-switch')).not.toBeNull();
    expect(findByTestId(tree, 'engine-category-api')?.props['aria-selected']).toBe(true);

    // Edit draft name, then switch to plugin_cli and back, then edit draft again
    const apiForm = findByType<{ onUpdateDraft: (p: { displayName: string }) => void }>(tree, ApiEngineFormSection);
    apiForm?.props.onUpdateDraft({ displayName: '未保存草稿引擎' });
    tree = renderOnce(props);

    // CR-0301-1: same hostId offline -> online reconnect triggers engines.list refresh WITHOUT wiping form view or draft
    renderOnce({ ...props, host: makeHost('offline') });
    tree = renderOnce({ ...props, host: makeHost('online') });
    expect(sentCalls.filter((c) => c.type === 'engines.list')).toHaveLength(2);
    const apiFormAfterReconnect = findByType<{ draft: { displayName: string } }>(tree, ApiEngineFormSection);
    expect(apiFormAfterReconnect?.props.draft.displayName).toBe('未保存草稿引擎');

    // Switch to plugin_cli category
    (findByTestId(tree, 'engine-category-plugin-cli')?.props.onClick as () => void)();
    tree = renderOnce(props);
    expect(findByTestId(tree, 'engine-category-plugin-cli')?.props['aria-selected']).toBe(true);
    expect(findByType(tree, PluginCliFormSection)).not.toBeNull();

    // Escape in form view returns to list view (does NOT close modal)
    dispatchKey('Escape');
    tree = renderOnce(props);
    expect(onClose).not.toHaveBeenCalled();
    expect(findByType(tree, EnginesListView)).not.toBeNull();

    // Escape in list view closes modal
    dispatchKey('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('handles upsert/test/delete WS envelopes and displays affected-agent fallback description in ConfirmDialog', () => {
    const { dispatchEnv, dispatchKey } = installFakeDom();
    const onClose = vi.fn();
    const onFlash = vi.fn();
    const props: EnginesModalProps = { open: true, onClose, host: makeHost('online'), agents: SAMPLE_AGENTS, onFlash };

    renderOnce(props);
    dispatchEnv({ type: 'engines.list.result', body: { ok: true, customEngines: [SAMPLE_ENGINE] } });
    let tree = renderOnce(props);

    // Enter form, receive engines.test.result & engines.upsert.result
    (findByTestId(tree, 'engines-add-btn')?.props.onClick as () => void)();
    tree = renderOnce(props);
    dispatchEnv({ type: 'engines.test.result', body: { ok: true, id: 'deepseek', latencyMs: 88 } });
    tree = renderOnce(props);
    const banner = findByType<{ formTestState: { status: string; latencyMs?: number } }>(tree, EngineFormStatusBanners);
    expect(banner?.props.formTestState).toEqual({ status: 'ok', latencyMs: 88, version: undefined, resolvedPath: undefined });

    dispatchEnv({ type: 'engines.upsert.result', body: { ok: true, customEngines: [SAMPLE_ENGINE] } });
    tree = renderOnce(props);
    expect(onFlash).toHaveBeenCalledWith('API 引擎已保存并热生效');
    expect(findByType(tree, EnginesListView)).not.toBeNull();

    // Request delete -> ConfirmDialog opens with affected agent & fallback copy; Escape is ignored while open
    const listEl = findByType<{ onRequestDelete: (eng: PublicCustomEngineConfig) => void }>(tree, EnginesListView);
    listEl?.props.onRequestDelete(SAMPLE_ENGINE);
    tree = renderOnce(props);

    const dialog = findByType<{ open: boolean; description: string; onConfirm: () => void }>(tree, ConfirmDialog);
    expect(dialog?.props.open).toBe(true);
    expect(dialog?.props.description).toContain('后端顾问');
    expect(dialog?.props.description).toContain('Claude');

    dispatchKey('Escape');
    expect(onClose).not.toHaveBeenCalled();

    dialog?.props.onConfirm();
    expect(sentCalls.at(-1)).toEqual({ type: 'engines.delete', body: { id: 'deepseek' } });
    dispatchEnv({ type: 'engines.delete.result', body: { ok: true, customEngines: [] } });
    expect(onFlash).toHaveBeenLastCalledWith('已删除自定义 API 引擎');
  });
});
