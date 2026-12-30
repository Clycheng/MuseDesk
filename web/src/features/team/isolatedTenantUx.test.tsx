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

import { DocsDrawer } from '@/components/DocsDrawer';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import { CreateAgentEngineSection } from '@/features/agents/modals/CreateAgentEngineSection';
import { CreateAgentModal } from '@/features/agents/modals/CreateAgentModal';
import { canOpenHubForHost } from '@/features/hub/HubModal';
import { SidebarBottomDock } from '@/features/sidebar/SidebarBottomDock';
import { TalentPrereqBanner } from '@/features/talent/TalentStatusBanners';
import { WorkspaceIsolationModal } from '@/features/workspace/WorkspaceIsolationModal';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { TeamInviteModeToggle } from './TeamInviteModeToggle';
import { TeamInvitePanel } from './TeamInvitePanel';
import { TeamMembersTab } from './TeamMembersTab';
import {
  flattenApiHostsResponse,
  formatTeamApiError,
  isIsolatedTenantHost,
  isNonOwnerHost,
  isSharedMemberHost,
  isSharedScopeMemberHost,
  normalizeInvitePreview,
  teamApi,
  type TeamMemberDTO,
} from './teamApi';

type AnyEl = ReactElement<Record<string, unknown>>;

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

const OWNER_HOST: Host = {
  id: 'h_owner',
  name: 'Boss Mac',
  os: 'macOS',
  arch: 'arm64',
  kind: 'mac',
  status: 'online',
  accessRole: 'owner',
  usage: {},
  engines: {
    Claude: { logged: true, installed: true, account: 'boss@musedesk.cc' },
    'api-deepseek': { logged: true, installed: true, account: '', kind: 'api_openai', displayName: 'DeepSeek V3', model: 'deepseek-chat', enabled: true },
  },
  engineCatalog: [
    { engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' },
    { engine: 'api-deepseek', loggedIn: true, installed: true, kind: 'api_openai', displayName: 'DeepSeek V3', model: 'deepseek-chat', enabled: true },
    { engine: 'cc-kimi', loggedIn: true, installed: true, kind: 'claude_compat', displayName: 'Kimi CC', enabled: true },
    { engine: 'cli-aider', loggedIn: true, installed: true, kind: 'plugin_cli', displayName: 'Aider', command: 'aider', enabled: true },
  ],
};

const ISOLATED_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_isolated',
  accessRole: 'member',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_01',
};

const SHARED_MEMBER_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_shared',
  accessRole: 'member',
  accessMode: 'shared_scope',
  sharedScope: { scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间' },
};

const WS_ALPHA: WorkspaceInfo = {
  id: 'ws_alpha',
  name: 'Alpha 空间',
  rootPath: '/code/alpha',
  accentColor: '#0071E3',
  sessionCount: 1,
  docCount: 0,
  lastActiveAt: 1000,
};

describe('Wave 6R-2 US-03T3 Web isolated-tenant UX, predicates & safety guardrails', () => {
  beforeEach(() => {
    resetHooks();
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
      hosts: [OWNER_HOST, ISOLATED_HOST, SHARED_MEMBER_HOST],
      activeHostId: ISOLATED_HOST.id,
      wsStatus: 'connected',
      flashText: null,
    });
  });

  afterEach(() => {
    resetHooks();
    vi.restoreAllMocks();
  });

  it('splits 3 predicates cleanly, preserves accessMode/tenantId, normalizes isolated invite previews, and formats errors', () => {
    expect(isNonOwnerHost(OWNER_HOST)).toBe(false);
    expect(isIsolatedTenantHost(OWNER_HOST)).toBe(false);
    expect(isSharedScopeMemberHost(OWNER_HOST)).toBe(false);

    expect(isNonOwnerHost(ISOLATED_HOST)).toBe(true);
    expect(isIsolatedTenantHost(ISOLATED_HOST)).toBe(true);
    expect(isSharedScopeMemberHost(ISOLATED_HOST)).toBe(false);
    expect(isSharedMemberHost(ISOLATED_HOST)).toBe(false);

    expect(isNonOwnerHost(SHARED_MEMBER_HOST)).toBe(true);
    expect(isIsolatedTenantHost(SHARED_MEMBER_HOST)).toBe(false);
    expect(isSharedScopeMemberHost(SHARED_MEMBER_HOST)).toBe(true);
    expect(isSharedMemberHost(SHARED_MEMBER_HOST)).toBe(true);

    // Hub unlocks for isolated_tenant, remains locked for shared_scope
    expect(canOpenHubForHost(OWNER_HOST)).toBe(true);
    expect(canOpenHubForHost(ISOLATED_HOST)).toBe(true);
    expect(canOpenHubForHost(SHARED_MEMBER_HOST)).toBe(false);

    const flat = flattenApiHostsResponse({
      sharedHosts: [
        { id: 'h_iso', name: 'Boss Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online', accessMode: 'isolated_tenant', tenantId: 't_99' },
        { id: 'h_sh', name: 'Team Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online', sharedScope: { scopeType: 'workspace', scopeId: 'ws_1', scopeName: 'WS1' } },
      ],
    });
    expect(flat[0].accessMode).toBe('isolated_tenant');
    expect(flat[0].tenantId).toBe('t_99');
    expect(flat[1].accessMode).toBe('shared_scope');

    // Isolated invite preview without scopeId/scopeName still normalizes validly
    const preview = normalizeInvitePreview({
      valid: true,
      accessMode: 'isolated_tenant',
      hostId: 'h_owner',
      hostName: 'Boss Mac',
      ownerName: 'Boss',
      scopeType: 'workspace',
      scopeId: '',
      scopeName: '',
    });
    expect(preview?.valid).toBe(true);
    expect(preview?.accessMode).toBe('isolated_tenant');

    expect(formatTeamApiError({ status: 400, data: { error: 'isolated_tenant_immutable' } }, true)).toContain('隔离区');
    expect(formatTeamApiError({ status: 429, data: { error: 'tenant_quota_exceeded' } }, true)).toContain('配额');
  });

  it('TeamInvitePanel defaults to isolated_tenant without workspace picker and supports switching to shared_scope', async () => {
    const createSpy = vi.spyOn(teamApi, 'createInvite').mockResolvedValue({
      ok: true,
      status: 200,
      data: { token: 'tok_iso_1' },
    });

    const renderPanel = () =>
      renderHooked(() =>
        TeamInvitePanel({
          host: OWNER_HOST,
          workspaces: [WS_ALPHA],
          workspaceId: WS_ALPHA.id,
          workspaceName: WS_ALPHA.name,
          workspaceColor: '#0071E3',
          scopedGroups: [],
          invites: [],
          busyId: null,
          setBusyId: () => {},
          onError: () => {},
          onReload: async () => {},
          onInviteRevoked: () => {},
        }),
      );

    // Default: isolated_tenant selected, workspace selector hidden
    let tree = renderPanel();
    const toggleEl = findByType<{ value: string; onChange: (next: 'isolated_tenant' | 'shared_scope') => void }>(
      tree,
      TeamInviteModeToggle,
    );
    expect(toggleEl?.props.value).toBe('isolated_tenant');
    expect(findByTestId(tree, 'invite-workspace-select')).toBeNull();

    // Verify TeamInviteModeToggle itself renders both mode cards with aria-pressed
    const toggleTree = renderHooked(() =>
      TeamInviteModeToggle({ value: 'isolated_tenant', onChange: () => {} }),
    );
    expect(findByTestId(toggleTree, 'invite-mode-isolated-tenant')?.props['aria-pressed']).toBe(true);
    expect(findByTestId(toggleTree, 'invite-mode-shared-scope')?.props['aria-pressed']).toBe(false);

    await (findByTestId(tree, 'create-team-invite-btn')?.props.onClick as () => Promise<void>)();
    expect(createSpy).toHaveBeenLastCalledWith({
      hostId: OWNER_HOST.id,
      accessMode: 'isolated_tenant',
      expiresInHours: 72,
      maxUses: 1,
    });

    // Switch to shared_scope -> workspace picker appears & sends shared_scope payload
    toggleEl?.props.onChange('shared_scope');
    tree = renderPanel();
    expect(findByTestId(tree, 'invite-workspace-select')?.props.value).toBe('ws_alpha');

    await (findByTestId(tree, 'create-team-invite-btn')?.props.onClick as () => Promise<void>)();
    expect(createSpy).toHaveBeenLastCalledWith({
      hostId: OWNER_HOST.id,
      accessMode: 'shared_scope',
      scopeType: 'workspace',
      scopeId: 'ws_alpha',
      scopeName: 'Alpha 空间',
      expiresInHours: 72,
      maxUses: 1,
    });
  });

  it('TeamMembersTab hides Edit Scope for isolated_tenant and passes wipeTenantData only when explicitly checked', async () => {
    const removeSpy = vi.spyOn(teamApi, 'removeMember').mockResolvedValue({ ok: true, status: 200, data: { ok: true } });
    const members: TeamMemberDTO[] = [
      { id: 'mem_iso', hostId: OWNER_HOST.id, memberUserId: 'u_iso', memberDisplayName: 'Alice Iso', accessMode: 'isolated_tenant', tenantId: 'ten_1', scopeType: 'workspace', scopeId: '', role: 'member', status: 'active' },
      { id: 'mem_sh', hostId: OWNER_HOST.id, memberUserId: 'u_sh', memberDisplayName: 'Bob Shared', accessMode: 'shared_scope', scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间', role: 'member', status: 'active' },
    ];

    const renderMembers = () =>
      renderHooked(() =>
        TeamMembersTab({
          host: OWNER_HOST,
          workspaces: [WS_ALPHA],
          workspaceId: WS_ALPHA.id,
          workspaceName: WS_ALPHA.name,
          workspaceColor: '#0071E3',
          threads: [],
          scopedGroups: [],
          loading: false,
          unsupportedCloud: false,
          error: null,
          invites: [],
          members,
          maxMembers: 10,
          onReload: async () => {},
          onMemberUpdated: () => {},
          onMemberRemoved: () => {},
          onInviteRevoked: () => {},
          onSwitchToAgents: () => {},
        }),
      );

    let tree = renderMembers();
    // Isolated member hides "调整范围", shared member keeps it
    expect(findByTestId(tree, 'member-edit-scope-btn-mem_iso')).toBeNull();
    expect(findByTestId(tree, 'member-edit-scope-btn-mem_sh')).toBeTruthy();

    // Open confirm remove on isolated member -> wipe checkbox defaults to false
    (findByTestId(tree, 'member-remove-btn-mem_iso')?.props.onClick as () => void)();
    tree = renderMembers();
    expect(findByTestId(tree, 'member-wipe-tenant-checkbox-mem_iso')?.props.checked).toBe(false);
    expect(findByTestId(tree, 'member-wipe-warning-mem_iso')).toBeNull();

    // Confirm without checking -> wipeTenantData NOT passed
    await (findByTestId(tree, 'member-confirm-remove-btn-mem_iso')?.props.onClick as () => Promise<void>)();
    expect(removeSpy).toHaveBeenLastCalledWith('mem_iso');
    tree = renderMembers();

    // Re-open, check wipe box -> red irreversible warning appears & wipeTenantData: true passed
    (findByTestId(tree, 'member-remove-btn-mem_iso')?.props.onClick as () => void)();
    tree = renderMembers();
    (findByTestId(tree, 'member-wipe-tenant-checkbox-mem_iso')?.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    tree = renderMembers();
    expect(findByTestId(tree, 'member-wipe-warning-mem_iso')).toBeTruthy();
    await (findByTestId(tree, 'member-confirm-remove-btn-mem_iso')?.props.onClick as () => Promise<void>)();
    expect(removeSpy).toHaveBeenLastCalledWith('mem_iso', { wipeTenantData: true });
  });

  it('filters built-in CLI engines, hides rootPath/host-only dock items for isolated_tenant, and handles tenant_quota_exceeded + host.state', () => {
    // 1. CreateAgentEngineSection shows ONLY host proxy API group (zero built-in CLI / CC / plugin CLI)
    const engTree = renderHooked(() =>
      CreateAgentEngineSection({
        host: ISOLATED_HOST,
        isSimple: false,
        engine: 'api-deepseek',
        resolvedEngine: 'api-deepseek',
        logged: true,
        isConnecting: false,
        hostOnline: true,
        probingEngines: false,
        onSelectEngine: () => {},
      }),
    );
    expect(findByTestId(engTree, 'create-agent-isolated-engine-section')).toBeTruthy();
    expect(findByTestId(engTree, 'create-agent-tenant-api-group')).toBeTruthy();
    expect(findByTestId(engTree, 'create-agent-claude-compat-group')).toBeNull();
    expect(findByTestId(engTree, 'create-agent-plugin-cli-group')).toBeNull();

    // When isolated host has zero API engines -> contact-owner notice appears
    resetHooks();
    const emptyApiHost: Host = { ...ISOLATED_HOST, engineCatalog: [{ engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' }] };
    const noApiTree = renderHooked(() =>
      CreateAgentEngineSection({
        host: emptyApiHost,
        isSimple: false,
        engine: 'Antigravity',
        resolvedEngine: 'Antigravity',
        logged: false,
        isConnecting: false,
        hostOnline: true,
        probingEngines: false,
        onSelectEngine: () => {},
      }),
    );
    expect(findByTestId(noApiTree, 'tenant-no-api-engine-notice')).toBeTruthy();

    // 2. WorkspaceIsolationModal hides rootPath & allowedRoots when isIsolatedTenant=true
    resetHooks();
    const wsTree = renderHooked(() =>
      WorkspaceIsolationModal({
        open: true,
        mode: 'create',
        onModeChange: () => {},
        onClose: () => {},
        activeWorkspace: null,
        realWorkspaces: [],
        engines: [{ id: 'api-deepseek', label: 'DeepSeek V3' }],
        isIsolatedTenant: true,
        onUpdateWorkspace: () => {},
        onCreateWorkspace: () => {},
      }),
    );
    (findByTestId(wsTree, 'workspace-advanced-toggle')?.props.onClick as () => void)();
    const wsTreeExpanded = renderHooked(() =>
      WorkspaceIsolationModal({
        open: true,
        mode: 'create',
        onModeChange: () => {},
        onClose: () => {},
        activeWorkspace: null,
        realWorkspaces: [],
        engines: [{ id: 'api-deepseek', label: 'DeepSeek V3' }],
        isIsolatedTenant: true,
        onUpdateWorkspace: () => {},
        onCreateWorkspace: () => {},
      }),
    );
    expect(findByTestId(wsTreeExpanded, 'workspace-rootpath-input')).toBeNull();
    expect(findByTestId(wsTreeExpanded, 'workspace-allowed-roots-input')).toBeNull();

    // 3. SidebarBottomDock unlocks schedules for isolated_tenant while hiding host E2EE memory sync & IM channels
    resetHooks();
    const dockTree = renderHooked(() =>
      SidebarBottomDock({
        user: { id: 'u_iso', email: 'iso@musedesk.cc', displayName: 'Iso Member' },
        activeHost: ISOLATED_HOST,
        uiMode: 'geek',
        isSimple: false,
        enabledSkillsCount: 3,
        userInitial: 'I',
        onOpenSkills: () => {},
        onOpenMemorySync: () => {},
        onOpenSchedules: () => {},
        onOpenChannels: () => {},
        onChangeUIMode: () => {},
        onOpenAccount: () => {},
      }),
    );
    expect(findByTestId(dockTree, 'sidebar-schedules-btn')).toBeTruthy();
    expect(findByTestId(dockTree, 'sidebar-memory-sync-btn')).toBeNull();
    expect(findByTestId(dockTree, 'sidebar-channels-btn')).toBeNull();

    // 4. WS error tenant_quota_exceeded flashes clear Chinese message & host.state syncs accessMode/tenantId while skipping genesis
    const wsSendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'error',
      hostId: ISOLATED_HOST.id,
      body: { code: 'tenant_quota_exceeded', message: 'quota exceeded' },
    });
    expect(useWorkspaceStore.getState().flashText).toContain('配额');

    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'host.state',
      hostId: SHARED_MEMBER_HOST.id,
      body: { accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 'ten_synced', agents: [], threads: [], workspaces: [] },
    });
    const syncedHost = useWorkspaceStore.getState().hosts.find((h) => h.id === SHARED_MEMBER_HOST.id);
    expect(syncedHost?.accessMode).toBe('isolated_tenant');
    expect(syncedHost?.tenantId).toBe('ten_synced');
    expect(wsSendSpy).not.toHaveBeenCalledWith('agent.genesis.status', expect.anything(), expect.anything(), expect.anything());
    expect(wsSendSpy).toHaveBeenCalledWith('engines.list', '', '', {});
  });

  it('P0-1 E2E: isolated_tenant host without engines triggers engines.list, hydrates Node customEngines (id field, zero builtin), and unlocks CreateAgentModal', () => {
    const wsSendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const bareIsoHost: Host = {
      ...ISOLATED_HOST,
      id: 'h_bare_iso',
      name: 'Owner Mac (Isolated)',
      tenantId: 'ten_e2e_1',
      engines: {
        Claude: { logged: false, installed: false, account: '' },
        Codex: { logged: false, installed: false, account: '' },
        Antigravity: { logged: false, installed: false, account: '' },
      },
      engineCatalog: [],
    };
    useWorkspaceStore.setState({ hosts: [bareIsoHost], activeHostId: bareIsoHost.id, probingEngines: true });

    // Before hydration: CreateAgentModal submit button is disabled and triggers engines.list refresh
    resetHooks();
    const onCreateSpy = vi.fn();
    const modalBefore = renderHooked(() =>
      CreateAgentModal({
        open: true,
        onClose: () => {},
        host: bareIsoHost,
        existingCount: 0,
        wsStatus: 'connected',
        probingEngines: false,
        onCreate: onCreateSpy,
      }),
    );
    expect(findByTestId(modalBefore, 'create-agent-submit-btn')?.props.disabled).toBe(true);
    expect(wsSendSpy).toHaveBeenCalledWith('engines.list', '', '', {});

    // host.state also requests engines.list (and never agent.genesis.status)
    wsSendSpy.mockClear();
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'host.state',
      hostId: bareIsoHost.id,
      body: { accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 'ten_e2e_1', agents: [], threads: [], workspaces: [] },
    });
    expect(wsSendSpy).toHaveBeenCalledWith('engines.list', '', '', {});
    expect(wsSendSpy).not.toHaveBeenCalledWith('agent.genesis.status', expect.anything(), expect.anything(), expect.anything());

    // Consume real Node engines.list.result (note `id` field instead of `engine`, plus ignored `builtinEngines`)
    useWorkspaceStore.getState().handleEnvelope({
      v: 1,
      type: 'engines.list.result',
      hostId: bareIsoHost.id,
      body: {
        ok: true,
        configPath: '',
        builtinEngines: [{ engine: 'claude', loggedIn: true, installed: true, kind: 'builtin_cli' }],
        customEngines: [
          {
            id: 'api-kimi',
            displayName: 'Kimi K2',
            kind: 'api_openai',
            provider: 'moonshot',
            model: 'kimi-k2',
            enabled: true,
            loggedIn: true,
            source: 'host_proxy',
          },
        ],
      },
    });

    const hydratedHost = useWorkspaceStore.getState().hosts.find((h) => h.id === bareIsoHost.id)!;
    expect(useWorkspaceStore.getState().probingEngines).toBe(false);
    expect(hydratedHost.engineCatalog?.filter((e) => e.loggedIn).map((e) => e.engine)).toEqual(['api-kimi']);
    expect(hydratedHost.engines['api-kimi']?.logged).toBe(true);
    expect(hydratedHost.engines.Claude?.logged).toBe(false);

    // After hydration: CreateAgentModal unlocks and submits with api-kimi
    resetHooks();
    const modalAfter = renderHooked(() =>
      CreateAgentModal({
        open: true,
        onClose: () => {},
        host: hydratedHost,
        existingCount: 0,
        wsStatus: 'connected',
        probingEngines: false,
        onCreate: onCreateSpy,
      }),
    );
    const submitBtn = findByTestId(modalAfter, 'create-agent-submit-btn');
    expect(submitBtn?.props.disabled).toBe(false);
    (submitBtn?.props.onClick as () => void)();
    expect(onCreateSpy).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'api-kimi', undefined, expect.anything());
  });

  it('P1-1 & P2: DocsDrawer redacts host physical paths for non-owners and TalentPrereqBanner hides host engine button', () => {
    const secretPath = '/Users/owner_secret/.musedesk/tenants/ten_1/workspaces/ws_1/spec.md';
    const doc = {
      id: 'doc_1',
      workspaceId: 'ws_1',
      workspaceName: '空间 1',
      title: '团队计划',
      summary: '',
      sourceEngine: 'musedesk' as const,
      sourcePath: secretPath,
      mirrorPath: secretPath,
      pinned: true,
      updatedAt: 1735550000,
    };

    // 1. Non-owner list view: never falls back to sourcePath
    resetHooks();
    const listTree = renderHooked(() =>
      DocsDrawer({
        open: true,
        onClose: () => {},
        workspaces: [WS_ALPHA],
        activeWorkspaceId: 'all',
        docs: [doc],
        reader: { docId: '', doc: null, loading: false, content: '' },
        isNonOwner: true,
        onRead: () => {},
        onClearReader: () => {},
        onPin: () => {},
        onSave: () => true,
      }),
    );
    expect(findByTestId(listTree, 'doc-list-subtitle-doc_1')).toBeNull();

    // 2. Non-owner reader view: hides physical path, copy-path button, and strips paths passed to DocumentPreviewFrame
    resetHooks();
    const readerTree = renderHooked(() =>
      DocsDrawer({
        open: true,
        onClose: () => {},
        workspaces: [WS_ALPHA],
        activeWorkspaceId: 'all',
        docs: [doc],
        reader: { docId: 'doc_1', loading: false, content: '# Plan', doc },
        isNonOwner: true,
        onRead: () => {},
        onClearReader: () => {},
        onPin: () => {},
        onSave: () => true,
        onOpenLocalFile: () => {},
      }),
    );
    expect(findByTestId(readerTree, 'doc-reader-physical-path')).toBeNull();
    expect(findByTestId(readerTree, 'doc-copy-path-btn')).toBeNull();
    const previewEl = findByType<{ currentFilePath?: string; workspaceRoot?: string; onOpenLocalFile?: unknown }>(
      readerTree,
      DocumentPreviewFrame,
    );
    expect(previewEl?.props.currentFilePath).toBeUndefined();
    expect(previewEl?.props.workspaceRoot).toBeUndefined();
    expect(previewEl?.props.onOpenLocalFile).toBeUndefined();

    // 3. P2: TalentPrereqBanner hides configure-engine button for non-owner
    const bannerTree = TalentPrereqBanner({
      prereqReady: false,
      hostOnline: true,
      isNonOwner: true,
      variant: 'modal',
      onClose: () => {},
      onOpenWizard: () => {},
      onOpenEngines: () => {},
    });
    const collectButtonCount = (node: ReactNode): number => {
      if (!node || typeof node !== 'object') return 0;
      if (Array.isArray(node)) return node.reduce((n, item) => n + collectButtonCount(item), 0);
      if (isValidElement(node)) {
        const self = node.type === 'button' ? 1 : 0;
        return self + collectButtonCount((node.props as { children?: ReactNode }).children);
      }
      return 0;
    };
    expect(collectButtonCount(bannerTree)).toBe(0);
  });
});
