import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Host, WorkspaceInfo } from '@/types/musedesk';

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

import { InlineQuickWorkspaceCreator } from '@/features/team/InlineQuickWorkspaceCreator';
import { TeamInviteModeToggle } from '@/features/team/TeamInviteModeToggle';
import { TeamInvitePanel } from '@/features/team/TeamInvitePanel';
import { teamApi } from '@/features/team/teamApi';
import { hostWS } from '@/lib/ws';
import { pendingWorkspaceCreates } from '@/stores/slices/storeHelpers';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { WorkspaceIsolationModal } from './WorkspaceIsolationModal';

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
    hookState.cells[eff.idx].cleanup?.();
    hookState.cells[eff.idx].deps = eff.deps;
    const cleanup = eff.fn();
    hookState.cells[eff.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
  return out;
}

function findByTestId(node: ReactNode, testId: string): AnyEl | null {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findByTestId(child, testId);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const el = node as AnyEl;
  if (el.props['data-testid'] === testId) return el;
  return findByTestId(el.props.children as ReactNode, testId);
}

function findByType<P>(node: ReactNode, targetType: unknown): ReactElement<P> | null {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findByType<P>(child, targetType);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const el = node as AnyEl;
  if (el.type === targetType) return el as ReactElement<P>;
  return findByType<P>(el.props.children as ReactNode, targetType);
}

const HOST: Host = {
  id: 'h1',
  name: 'Owner Mac',
  os: 'macOS',
  arch: 'arm64',
  kind: 'mac',
  status: 'online',
  accessRole: 'owner',
  usage: {},
  engines: { claude: { logged: true, installed: true, account: 'owner@musedesk.cc' } },
};

const EXISTING_WS: WorkspaceInfo = {
  id: 'ws_alpha',
  name: 'Alpha 空间',
  rootPath: '/code/alpha',
  accentColor: '#0071E3',
  sessionCount: 1,
  docCount: 0,
  lastActiveAt: 1000,
};

describe('Wave 6Q US-03W1 quick 3-second workspace creation & inline invite flow (AC-2)', () => {
  beforeEach(() => {
    resetHooks();
    pendingWorkspaceCreates.clear();
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        value: {
          setTimeout: globalThis.setTimeout.bind(globalThis),
          clearTimeout: globalThis.clearTimeout.bind(globalThis),
          dispatchEvent: () => true,
          location: { origin: 'https://musedesk.cc' },
          localStorage: { getItem: () => null, setItem: () => {} },
        },
        configurable: true,
        writable: true,
      });
    }
    useWorkspaceStore.setState({
      hosts: [HOST],
      activeHostId: HOST.id,
      workspaces: [EXISTING_WS],
      selectedWorkspaceId: EXISTING_WS.id,
      flashText: null,
    });
  });

  afterEach(() => {
    resetHooks();
    pendingWorkspaceCreates.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('Store createWorkspace allows name-only creation, supports switchActive=false, and cleans up timeout/offline', async () => {
    const sentFrames: Array<{ type: string; body: Record<string, unknown> }> = [];
    const sendSpy = vi.spyOn(hostWS, 'send').mockImplementation((type, _t, _a, body) => {
      sentFrames.push({ type, body: (body || {}) as Record<string, unknown> });
      return true;
    });

    // 1. Default switchActive=true creates workspace with name only (no rootPath) and switches active workspace
    const p1 = useWorkspaceStore.getState().createWorkspace({ name: '财务部', requestId: 'req_1' });
    expect(sentFrames[0]?.type).toBe('workspace.create');
    expect(sentFrames[0]?.body.name).toBe('财务部');
    expect(sentFrames[0]?.body.rootPath).toBe('');
    expect(sentFrames[0]?.body.requestId).toBe('req_1');

    const wsFinance: WorkspaceInfo = {
      id: 'ws_finance',
      name: '财务部',
      rootPath: '/data/workspaces/ws-abc123',
      sessionCount: 0,
      docCount: 0,
      lastActiveAt: 2000,
    };
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'workspace.create.result',
      hostId: HOST.id,
      body: { ok: true, requestId: 'req_1', autoCreated: true, workspace: wsFinance },
    });
    const res1 = await p1;
    expect(res1).toEqual({ ok: true, workspace: wsFinance });
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe('ws_finance');
    expect(useWorkspaceStore.getState().workspaces.some((w) => w.id === 'ws_finance')).toBe(true);

    // 2. switchActive=false merges into workspaces WITHOUT switching global selectedWorkspaceId
    const p2 = useWorkspaceStore.getState().createWorkspace({
      name: '外部顾问空间',
      requestId: 'req_2',
      switchActive: false,
    });
    const wsPartner: WorkspaceInfo = {
      id: 'ws_partner',
      name: '外部顾问空间',
      rootPath: '/data/workspaces/ws-def456',
      sessionCount: 0,
      docCount: 0,
      lastActiveAt: 3000,
    };
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'workspace.create.result',
      hostId: HOST.id,
      body: { ok: true, requestId: 'req_2', autoCreated: true, workspace: wsPartner },
    });
    const res2 = await p2;
    expect(res2).toEqual({ ok: true, workspace: wsPartner });
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe('ws_finance');
    expect(useWorkspaceStore.getState().workspaces.some((w) => w.id === 'ws_partner')).toBe(true);

    // 3. Offline host rejects immediately without leaking pending map
    sendSpy.mockReturnValueOnce(false);
    const offlineRes = await useWorkspaceStore.getState().createWorkspace({ name: '离线测试' });
    expect(offlineRes.ok).toBe(false);
    expect(pendingWorkspaceCreates.size).toBe(0);

    // 4. 10s timeout cleans up pending map cleanly
    vi.useFakeTimers();
    const timeoutPromise = useWorkspaceStore.getState().createWorkspace({ name: '超时空间', requestId: 'req_timeout' });
    expect(pendingWorkspaceCreates.has('req_timeout')).toBe(true);
    vi.advanceTimersByTime(10_000);
    const timeoutRes = await timeoutPromise;
    expect(timeoutRes.ok).toBe(false);
    expect(pendingWorkspaceCreates.size).toBe(0);
  });

  it('WorkspaceIsolationModal defaults to 1-step name-only form with collapsed advanced settings, and keeps draft on error', async () => {
    const createdPayloads: Array<Record<string, unknown>> = [];
    let nextResult = { ok: false, error: '主机目录不可写' };
    let closedCount = 0;

    const renderModal = () =>
      renderHooked(() =>
        WorkspaceIsolationModal({
          open: true,
          mode: 'create',
          onModeChange: () => {},
          onClose: () => { closedCount += 1; },
          activeWorkspace: EXISTING_WS,
          realWorkspaces: [EXISTING_WS],
          engines: [{ id: 'claude', label: 'Claude' }],
          onUpdateWorkspace: () => {},
          onCreateWorkspace: async (payload) => {
            createdPayloads.push(payload as unknown as Record<string, unknown>);
            return nextResult;
          },
        }),
      );

    // Default create mode: only name input visible, advanced section collapsed
    let tree = renderModal();
    expect(findByTestId(tree, 'quick-workspace-name-input')).toBeTruthy();
    expect(findByTestId(tree, 'workspace-advanced-toggle')).toBeTruthy();
    expect(findByTestId(tree, 'workspace-advanced-section')).toBeNull();

    // Expand advanced settings -> optional custom rootPath appears
    (findByTestId(tree, 'workspace-advanced-toggle')?.props.onClick as () => void)();
    tree = renderModal();
    expect(findByTestId(tree, 'workspace-advanced-section')).toBeTruthy();
    expect(findByTestId(tree, 'workspace-rootpath-input')).toBeTruthy();

    // Collapse back, type only name, submit -> fails and keeps draft & modal open
    (findByTestId(tree, 'workspace-advanced-toggle')?.props.onClick as () => void)();
    tree = renderModal();
    (findByTestId(tree, 'quick-workspace-name-input')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '市场增长部' },
    });
    tree = renderModal();
    const form = findByType<{ onSubmit: (e: { preventDefault: () => void }) => Promise<void> }>(tree, 'form');
    await form?.props.onSubmit({ preventDefault: () => {} });
    tree = renderModal();

    expect(createdPayloads).toHaveLength(1);
    expect(createdPayloads[0].name).toBe('市场增长部');
    expect(createdPayloads[0].rootPath).toBeUndefined();
    expect(closedCount).toBe(0);
    expect(String(findByTestId(tree, 'quick-workspace-name-input')?.props.value)).toBe('市场增长部');
    expect(String(findByTestId(tree, 'workspace-create-error')?.props.children)).toContain('主机目录不可写');

    // Retry succeeds -> modal closes cleanly
    nextResult = { ok: true, error: '' };
    const form2 = findByType<{ onSubmit: (e: { preventDefault: () => void }) => Promise<void> }>(tree, 'form');
    await form2?.props.onSubmit({ preventDefault: () => {} });
    expect(closedCount).toBe(1);
  });

  it('TeamInvitePanel inline-creates dedicated workspace without switching global space and passes new scopeId to createInvite', async () => {
    const createInviteSpy = vi.spyOn(teamApi, 'createInvite').mockResolvedValue({
      ok: true,
      status: 200,
      data: { token: 'tok_ws_new' },
    });

    const newWs: WorkspaceInfo = {
      id: 'ws_client_new',
      name: '新客户专属空间',
      rootPath: '/data/workspaces/ws-new999',
      accentColor: '#16A34A',
      sessionCount: 0,
      docCount: 0,
      lastActiveAt: 4000,
    };

    const wsCreateCalls: Array<Record<string, unknown>> = [];
    const mockCreateWorkspace = async (payload: { name: string; switchActive?: boolean }) => {
      wsCreateCalls.push(payload);
      // Real store behavior with switchActive=false: merges into workspaces without changing selectedWorkspaceId
      useWorkspaceStore.setState({ workspaces: [...useWorkspaceStore.getState().workspaces, newWs] });
      return { ok: true, workspace: newWs };
    };

    // 1. Exercise InlineQuickWorkspaceCreator directly to verify switchActive=false + onCreated callback
    const createdCallback = vi.fn();
    const renderCreator = () =>
      renderHooked(() =>
        InlineQuickWorkspaceCreator({
          onCreateWorkspace: mockCreateWorkspace,
          onCreated: createdCallback,
        }),
      );
    let creatorTree = renderCreator();
    (findByTestId(creatorTree, 'inline-quick-ws-open-btn')?.props.onClick as () => void)();
    creatorTree = renderCreator();
    (findByTestId(creatorTree, 'inline-quick-ws-input')?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '新客户专属空间' },
    });
    creatorTree = renderCreator();
    await (findByTestId(creatorTree, 'inline-quick-ws-submit-btn')?.props.onClick as () => Promise<void>)();
    expect(wsCreateCalls).toEqual([{ name: '新客户专属空间', switchActive: false }]);
    expect(createdCallback).toHaveBeenCalledWith(newWs);
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe(EXISTING_WS.id);

    // 2. Exercise TeamInvitePanel receiving onCreated from InlineQuickWorkspaceCreator -> auto-selects newWs -> calls createInvite with new scopeId
    resetHooks();
    const renderPanel = () =>
      renderHooked(() =>
        TeamInvitePanel({
          host: HOST,
          workspaces: useWorkspaceStore.getState().workspaces,
          workspaceId: EXISTING_WS.id,
          workspaceName: EXISTING_WS.name,
          workspaceColor: '#0071E3',
          scopedGroups: [],
          invites: [],
          busyId: null,
          setBusyId: () => {},
          onError: () => {},
          onReload: async () => {},
          onInviteRevoked: () => {},
          onCreateWorkspace: mockCreateWorkspace,
        }),
      );

    let panelTree = renderPanel();
    // Switch from default isolated_tenant mode to shared_scope to test target workspace selector & inline creator
    const modeToggle = findByType<{ onChange: (next: 'isolated_tenant' | 'shared_scope') => void }>(panelTree, TeamInviteModeToggle);
    if (modeToggle) {
      modeToggle.props.onChange('shared_scope');
      panelTree = renderPanel();
    }
    expect(findByTestId(panelTree, 'invite-workspace-select')?.props.value).toBe('ws_alpha');

    const creatorEl = findByType<{ onCreated: (ws: WorkspaceInfo) => void }>(panelTree, InlineQuickWorkspaceCreator);
    expect(creatorEl).toBeTruthy();
    creatorEl?.props.onCreated(newWs);
    panelTree = renderPanel();

    expect(findByTestId(panelTree, 'invite-workspace-select')?.props.value).toBe('ws_client_new');
    await (findByTestId(panelTree, 'create-team-invite-btn')?.props.onClick as () => Promise<void>)();

    expect(createInviteSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: HOST.id,
        scopeType: 'workspace',
        scopeId: 'ws_client_new',
        scopeName: '新客户专属空间',
      }),
    );
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe(EXISTING_WS.id);
  });
});
