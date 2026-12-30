import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

function resetHooks() {
  for (const c of hookState.cells) c.cleanup?.();
  hookState.cells = [];
  hookState.cursor = 0;
  hookState.pendingEffects = [];
}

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
      if (!hookState.cells[idx]) {
        hookState.cells[idx] = { value: { current: initial } };
      }
      return hookState.cells[idx].value;
    },
    useMemo: (factory: () => unknown, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: factory(), deps };
      }
      return hookState.cells[idx].value;
    },
    useCallback: (fn: unknown, deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx] || depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.cells[idx] = { value: fn, deps };
      }
      return hookState.cells[idx].value;
    },
    useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
      const idx = hookState.cursor++;
      if (!hookState.cells[idx]) hookState.cells[idx] = { value: null };
      if (depsChanged(hookState.cells[idx].deps, deps)) {
        hookState.pendingEffects.push({ idx, fn, deps });
      }
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useT: () => ({
    locale: 'zh-CN',
    t: (k: string) => k,
    pick: (zh: string, _en: string) => zh,
  }),
}));

vi.mock('@/components/ModalShell', () => ({
  ModalShell: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));

import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import { TeamAgentsTab } from './TeamAgentsTab';
import { TeamCenterTrigger } from './TeamCenterTrigger';
import { TeamInvitePanel } from './TeamInvitePanel';
import { TeamManagementModal } from './TeamManagementModal';
import { TeamMembersTab } from './TeamMembersTab';
import { formatTeamApiError, teamApi, updateTeamMemberScope, type TeamMemberDTO } from './teamApi';

function renderHooked<T>(fn: () => T): T {
  hookState.cursor = 0;
  hookState.pendingEffects = [];
  const tree = fn();
  for (const eff of hookState.pendingEffects) {
    hookState.cells[eff.idx].cleanup?.();
    hookState.cells[eff.idx].deps = eff.deps;
    const cleanup = eff.fn();
    hookState.cells[eff.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
  return tree;
}

function findByTestId(node: ReactNode, testId: string): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findByTestId(child, testId);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-testid'] === testId) return node as ReactElement<Record<string, unknown>>;
    return findByTestId(props.children as ReactNode, testId);
  }
  return null;
}

function extractText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node)) {
    return extractText((node.props as Record<string, unknown>).children as ReactNode);
  }
  return '';
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

const OWNER_HOST: Host = {
  id: 'h_owner',
  name: 'Owner Mac mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  accessRole: 'owner',
  engines: { Claude: { logged: true, account: 'owner@musedesk.cc' } },
  usage: {},
  engineCatalog: [
    { engine: 'claude', installed: true, loggedIn: true, displayName: 'Claude Code', provider: 'claude' },
    { engine: 'codex', installed: true, loggedIn: true, displayName: 'Codex', provider: 'codex' },
  ],
};

const MEMBER_HOST: Host = {
  ...OWNER_HOST,
  id: 'h_shared',
  name: 'Shared Host',
  accessRole: 'member',
  sharedScope: { scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间' },
};

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: 'Alpha 空间', rootPath: '/repo/alpha', accentColor: '#0071e3', sessionCount: 2, docCount: 1, lastActiveAt: 1700000000000 },
  { id: 'ws_beta', name: 'Beta 空间', rootPath: '/repo/beta', accentColor: '#10b981', sessionCount: 1, docCount: 0, lastActiveAt: 1700000000000 },
];

const AGENTS: Agent[] = [
  { id: 'h_owner:ag_alpha', rawId: 'ag_alpha', hostId: 'h_owner', name: 'Alpha 前端', role: '前端工程师', engine: 'Claude', grad: 1, workspace: '/repo/alpha', permissionMode: 'ask', status: 'working' },
  { id: 'h_owner:ag_beta', rawId: 'ag_beta', hostId: 'h_owner', name: 'Beta 后端', role: '后端工程师', engine: 'Codex', grad: 2, workspace: '/repo/beta', permissionMode: 'auto', status: 'idle' },
  { id: 'h_owner:ag_gen', rawId: 'ag_gen', hostId: 'h_owner', name: '全局助手', role: '效率助理', engine: 'Claude', grad: 3, workspace: '/tmp/other', permissionMode: 'readonly', status: 'waiting' },
];

const THREADS: Thread[] = [
  { id: 'h_owner:dm-ag_alpha', rawId: 'dm-ag_alpha', hostId: 'h_owner', type: 'dm', name: 'Alpha 前端', agentId: 'h_owner:ag_alpha', members: ['h_owner:ag_alpha'], lead: '', workspaceId: 'ws_alpha', workspace: '/repo/alpha', changes: 0, writer: null, typing: [], messages: [] },
  { id: 'h_owner:dm-ag_beta', rawId: 'dm-ag_beta', hostId: 'h_owner', type: 'dm', name: 'Beta 后端', agentId: 'h_owner:ag_beta', members: ['h_owner:ag_beta'], lead: '', workspaceId: 'ws_beta', workspace: '/repo/beta', changes: 0, writer: null, typing: [], messages: [] },
  { id: 'h_owner:dm-ag_gen', rawId: 'dm-ag_gen', hostId: 'h_owner', type: 'dm', name: '全局助手', agentId: 'h_owner:ag_gen', members: ['h_owner:ag_gen'], lead: '', workspaceId: GENERAL_WORKSPACE_ID, workspace: '/tmp/other', changes: 0, writer: null, typing: [], messages: [] },
  { id: 'h_owner:grp-alpha', rawId: 'grp-alpha', hostId: 'h_owner', type: 'group', name: 'Alpha 研发群', agentId: '', members: ['h_owner:ag_alpha'], lead: 'h_owner:ag_alpha', workspaceId: 'ws_alpha', workspace: '/repo/alpha', changes: 0, writer: null, typing: [], messages: [] },
];

describe('Wave 6I US-03T2 Team Management Center', () => {
  beforeEach(() => {
    resetHooks();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetHooks();
    vi.restoreAllMocks();
  });

  it('AC-2: renders topbar trigger with active member badge for Owner and fails closed for shared member', async () => {
    const listSpy = vi.spyOn(teamApi, 'listAccess').mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        invites: [],
        maxMembers: 10,
        members: [
          { id: 'mem_1', hostId: 'h_owner', memberUserId: 'u_2', memberDisplayName: '张三', scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间', role: 'member', status: 'active' },
          { id: 'mem_rev', hostId: 'h_owner', memberUserId: 'u_3', memberDisplayName: '旧成员', scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间', role: 'member', status: 'revoked' },
        ],
      },
    });

    const props = { host: OWNER_HOST, topbarWorkspace: WORKSPACES[0], workspaces: WORKSPACES, agents: AGENTS, threads: THREADS };
    let tree = renderHooked(() => TeamCenterTrigger(props));
    expect(findByTestId(tree, 'topbar-team-center-btn')).not.toBeNull();
    expect(listSpy).toHaveBeenCalledTimes(1);

    await flushMicrotasks();
    tree = renderHooked(() => TeamCenterTrigger(props));
    expect(extractText(findByTestId(tree, 'topbar-team-center-badge'))).toBe('1');

    // Member host: fail-closed on both trigger and modal with zero API calls
    resetHooks();
    listSpy.mockClear();
    const memberTrigger = renderHooked(() =>
      TeamCenterTrigger({ ...props, host: MEMBER_HOST }),
    );
    expect(memberTrigger).toBeNull();

    resetHooks();
    const memberModal = renderHooked(() =>
      TeamManagementModal({
        open: true,
        onClose: () => {},
        host: MEMBER_HOST,
        workspaces: WORKSPACES,
        workspaceId: 'ws_alpha',
        workspaceName: 'Alpha 空间',
        workspaceColor: '#0071e3',
        agents: AGENTS,
        threads: THREADS,
        scopedGroups: [THREADS[3]],
      }),
    );
    expect(memberModal).toBeNull();
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('AC-3: handles inline scope update PATCH, 409 conflict message, 2-step remove, and invite create/revoke', async () => {
    const member: TeamMemberDTO = {
      id: 'mem_1',
      hostId: 'h_owner',
      memberUserId: 'u_2',
      memberDisplayName: '李四',
      memberEmail: 'lisi@example.com',
      scopeType: 'workspace',
      scopeId: 'ws_alpha',
      scopeName: 'Alpha 空间',
      role: 'member',
      status: 'active',
    };

    const patchSpy = vi
      .spyOn(teamApi, 'updateMemberScope')
      .mockResolvedValueOnce({ ok: false, status: 409, data: { ok: false, error: 'duplicate_scope' } })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { ok: true, disconnected: 1, member: { ...member, scopeId: 'ws_beta', scopeName: 'Beta 空间' } },
      });
    const removeSpy = vi.spyOn(teamApi, 'removeMember').mockResolvedValue({ ok: true, status: 200, data: { ok: true } });
    const updatedMembers: TeamMemberDTO[] = [];
    const removedIds: string[] = [];

    const renderMembers = () =>
      renderHooked(() =>
        TeamMembersTab({
          host: OWNER_HOST,
          workspaces: WORKSPACES,
          workspaceId: 'ws_alpha',
          workspaceName: 'Alpha 空间',
          workspaceColor: '#0071e3',
          threads: THREADS,
          scopedGroups: [THREADS[3]],
          loading: false,
          unsupportedCloud: false,
          error: null,
          invites: [],
          members: [member],
          maxMembers: 10,
          onReload: async () => {},
          onMemberUpdated: (m) => updatedMembers.push(m),
          onMemberRemoved: (id) => removedIds.push(id),
          onInviteRevoked: () => {},
          onSwitchToAgents: () => {},
        }),
      );

    let tree = renderMembers();
    const editBtn = findByTestId(tree, 'member-edit-scope-btn-mem_1');
    (editBtn?.props.onClick as () => void)();
    tree = renderMembers();

    const selectEl = findByTestId(tree, 'member-scope-select-mem_1');
    (selectEl?.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'ws_beta' } });
    tree = renderMembers();

    // First save hits 409 duplicate_scope -> displays friendly Chinese conflict error
    await (findByTestId(tree, 'member-save-scope-btn-mem_1')?.props.onClick as () => Promise<void>)();
    tree = renderMembers();
    expect(extractText(findByTestId(tree, 'team-members-error'))).toContain('重复分配');

    // Second save succeeds -> calls PATCH with ws_beta and shows reconnect notice
    await (findByTestId(tree, 'member-save-scope-btn-mem_1')?.props.onClick as () => Promise<void>)();
    tree = renderMembers();
    expect(patchSpy).toHaveBeenLastCalledWith('mem_1', {
      scopeType: 'workspace',
      scopeId: 'ws_beta',
      scopeName: 'Beta 空间',
    });
    expect(updatedMembers[0].scopeId).toBe('ws_beta');
    expect(extractText(findByTestId(tree, 'team-members-notice'))).toContain('自动重连');

    // Two-step remove confirmation
    (findByTestId(tree, 'member-remove-btn-mem_1')?.props.onClick as () => void)();
    tree = renderMembers();
    expect(removeSpy).not.toHaveBeenCalled();
    await (findByTestId(tree, 'member-confirm-remove-btn-mem_1')?.props.onClick as () => Promise<void>)();
    expect(removeSpy).toHaveBeenCalledWith('mem_1');
    expect(removedIds).toEqual(['mem_1']);

    // Invite creation & revocation in TeamInvitePanel
    resetHooks();
    const createSpy = vi.spyOn(teamApi, 'createInvite').mockResolvedValue({ ok: true, status: 200, data: { token: 'tok_new_123' } });
    const revokeSpy = vi.spyOn(teamApi, 'revokeInvite').mockResolvedValue({ ok: true, status: 200, data: { ok: true } });
    const revokedIds: string[] = [];
    const renderInvitePanel = () =>
      renderHooked(() =>
        TeamInvitePanel({
          host: OWNER_HOST,
          workspaceId: 'ws_alpha',
          workspaceName: 'Alpha 空间',
          workspaceColor: '#0071e3',
          scopedGroups: [THREADS[3]],
          invites: [
            { id: 'inv_1', hostId: 'h_owner', scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间', maxUses: 5, usedCount: 1, status: 'active', expiresAt: Date.now() + 86400_000 },
          ],
          busyId: null,
          setBusyId: () => {},
          onError: () => {},
          onReload: async () => {},
          onInviteRevoked: (id) => revokedIds.push(id),
        }),
      );

    let invTree = renderInvitePanel();
    await (findByTestId(invTree, 'create-team-invite-btn')?.props.onClick as () => Promise<void>)();
    invTree = renderInvitePanel();
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(String(findByTestId(invTree, 'generated-invite-url')?.props.value || '')).toContain('/invite/tok_new_123');

    await (findByTestId(invTree, 'revoke-invite-btn-inv_1')?.props.onClick as () => Promise<void>)();
    expect(revokeSpy).toHaveBeenCalledWith('inv_1');
    expect(revokedIds).toEqual(['inv_1']);
  });

  it('AC-3: groups AI agents cleanly by N workspaces with zero cross-leakage and degrades calmly on self-hosted 404', async () => {
    vi.spyOn(teamApi, 'listAccess').mockResolvedValue({ ok: false, status: 404, data: { error: 'not_found' } as never });
    const modalProps = {
      open: true,
      onClose: () => {},
      host: OWNER_HOST,
      workspaces: WORKSPACES,
      workspaceId: 'ws_alpha',
      workspaceName: 'Alpha 空间',
      workspaceColor: '#0071e3',
      agents: AGENTS,
      threads: THREADS,
      scopedGroups: [THREADS[3]],
    };

    renderHooked(() => TeamManagementModal(modalProps));
    await flushMicrotasks();
    const modalTree = renderHooked(() => TeamManagementModal(modalProps));
    const tabMembersNode = findByTestId(modalTree, 'team-tab-members');
    const tabAgentsNode = findByTestId(modalTree, 'team-tab-agents');
    expect(tabMembersNode).not.toBeNull();
    expect(tabAgentsNode).not.toBeNull();

    // Verify self-hosted fallback card renders cleanly in TeamMembersTab when unsupportedCloud=true
    resetHooks();
    const fallbackTree = renderHooked(() =>
      TeamMembersTab({
        host: OWNER_HOST,
        workspaces: WORKSPACES,
        workspaceId: 'ws_alpha',
        workspaceName: 'Alpha 空间',
        workspaceColor: '#0071e3',
        threads: THREADS,
        scopedGroups: [THREADS[3]],
        loading: false,
        unsupportedCloud: true,
        error: null,
        invites: [],
        members: [],
        maxMembers: 10,
        onReload: async () => {},
        onMemberUpdated: () => {},
        onMemberRemoved: () => {},
        onInviteRevoked: () => {},
        onSwitchToAgents: () => {},
      }),
    );
    expect(findByTestId(fallbackTree, 'team-members-selfhosted-notice')).not.toBeNull();
    expect(findByTestId(fallbackTree, 'team-members-error')).toBeNull();

    // Verify TeamAgentsTab groups strictly by N workspaces with zero cross-leakage
    resetHooks();
    const selectThreadSpy = vi.spyOn(useWorkspaceStore.getState(), 'selectThread').mockImplementation(() => {});
    const onClose = vi.fn();
    const onOpenHub = vi.fn();
    const agentsTree = renderHooked(() =>
      TeamAgentsTab({
        host: OWNER_HOST,
        workspaces: WORKSPACES,
        agents: AGENTS,
        threads: THREADS,
        onClose,
        onOpenHub,
      }),
    );

    const alphaText = extractText(findByTestId(agentsTree, 'team-agents-workspace-ws_alpha'));
    const betaText = extractText(findByTestId(agentsTree, 'team-agents-workspace-ws_beta'));
    const generalText = extractText(findByTestId(agentsTree, `team-agents-workspace-${GENERAL_WORKSPACE_ID}`));

    expect(alphaText).toContain('Alpha 前端');
    expect(alphaText).toContain('1 个群');
    expect(alphaText).not.toContain('Beta 后端');
    expect(betaText).toContain('Beta 后端');
    expect(betaText).not.toContain('Alpha 前端');
    expect(generalText).toContain('全局助手');

    (findByTestId(agentsTree, 'team-agents-open-hub-btn')?.props.onClick as () => void)();
    expect(onOpenHub).toHaveBeenCalledTimes(1);

    (findByTestId(agentsTree, 'agent-goto-dm-ag_alpha')?.props.onClick as () => void)();
    expect(selectThreadSpy).toHaveBeenCalledWith('h_owner:dm-ag_alpha');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('verifies updateTeamMemberScope REST contract and 403/404/409 error formatting', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, disconnected: 1 }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await updateTeamMemberScope('mem_9', {
      scopeType: 'group',
      scopeId: 'grp-alpha',
      scopeName: 'Alpha 研发群',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/team/members/mem_9',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ scopeType: 'group', scopeId: 'grp-alpha', scopeName: 'Alpha 研发群' }),
      }),
    );

    expect(formatTeamApiError({ status: 403, data: {} }, true)).toContain('拥有者');
    expect(formatTeamApiError({ status: 404, data: {} }, true)).toContain('不存在');
    expect(formatTeamApiError({ status: 409, data: { error: 'duplicate_scope' } }, true)).toContain('重复分配');
  });
});
