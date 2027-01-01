import { describe, expect, it } from 'vitest';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import {
  buildTeamAgentsViewModel,
  getAgentPermissionLabels,
  getAgentStatusBadgeMeta,
  resolveAgentWorkspaceBucketId,
} from './teamAgentsHelpers';

const pickZh = (zh: string, _en: string) => zh;

const HOST: Host = {
  id: 'h1', name: 'Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online',
  engines: {}, usage: {},
  engineCatalog: [{ engine: 'claude', installed: true, loggedIn: true, displayName: 'Claude Code' }],
};

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'ws_alpha', name: 'Alpha', rootPath: '/repo/alpha', accentColor: '#0071e3', sessionCount: 1, docCount: 0, lastActiveAt: 1 },
  { id: 'ws_empty', name: 'Empty', rootPath: '/repo/empty', accentColor: '#10b981', sessionCount: 0, docCount: 0, lastActiveAt: 1 },
];

describe('teamAgentsHelpers', () => {
  it('resolves workspace bucket IDs across general/ws_shared, named workspaces, and path fallback', () => {
    const realIds = new Set(['ws_alpha']);
    const ag = { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: 'A', role: 'Dev', engine: 'Claude', grad: 1, workspace: '/repo/alpha/web', status: 'idle' } as Agent;
    expect(resolveAgentWorkspaceBucketId(ag, 'ws_shared', realIds, WORKSPACES)).toBe(GENERAL_WORKSPACE_ID);
    expect(resolveAgentWorkspaceBucketId(ag, GENERAL_WORKSPACE_ID, realIds, WORKSPACES)).toBe(GENERAL_WORKSPACE_ID);
    expect(resolveAgentWorkspaceBucketId(ag, 'ws_alpha', realIds, WORKSPACES)).toBe('ws_alpha');
    expect(resolveAgentWorkspaceBucketId(ag, undefined, realIds, WORKSPACES)).toBe('ws_alpha');
    expect(resolveAgentWorkspaceBucketId({ ...ag, workspace: '/tmp/other' }, undefined, realIds, WORKSPACES)).toBe(GENERAL_WORKSPACE_ID);
  });

  it('filters by host, buckets isolated workspaces without empty buckets, and deduplicates group counts', () => {
    const agents: Agent[] = [
      { id: 'h1:a1', rawId: 'a1', hostId: 'h1', name: 'Alpha Dev', role: 'FE', engine: 'Claude', grad: 1, workspace: '/repo/alpha', status: 'working' },
      { id: 'h1:a2', rawId: 'a2', hostId: 'h1', name: 'Shared Helper', role: 'Ops', engine: 'Codex', grad: 2, workspace: '/tmp/gen', status: 'idle' },
      { id: 'h2:a3', rawId: 'a3', hostId: 'h2', name: 'Foreign Host', role: 'QA', engine: 'Claude', grad: 3, workspace: '/repo/alpha', status: 'idle' },
    ];
    const threads: Thread[] = [
      { id: 'h1:dm1', rawId: 'dm1', hostId: 'h1', type: 'dm', name: 'Alpha Dev', agentId: 'a1', members: ['h1:a1'], lead: '', workspaceId: 'ws_alpha', workspace: '/repo/alpha', changes: 0, writer: null, typing: [], messages: [] },
      { id: 'h1:dm2', rawId: 'dm2', hostId: 'h1', type: 'dm', name: 'Shared Helper', agentId: 'h1:a2', members: ['h1:a2'], lead: '', workspaceId: 'ws_shared', workspace: '/tmp/gen', changes: 0, writer: null, typing: [], messages: [] },
      { id: 'h1:g1', rawId: 'g1', hostId: 'h1', type: 'group', name: 'Group 1', agentId: '', members: ['h1:a1', 'h1:a1', 'h1:a2', ''], lead: 'h1:a1', workspaceId: 'ws_alpha', workspace: '/repo/alpha', changes: 0, writer: null, typing: [], messages: [] },
      { id: 'h2:g2', rawId: 'g2', hostId: 'h2', type: 'group', name: 'Foreign', agentId: '', members: ['h1:a1'], lead: 'h1:a1', workspaceId: 'ws_alpha', workspace: '/repo/alpha', changes: 0, writer: null, typing: [], messages: [] },
    ];

    const vm = buildTeamAgentsViewModel(HOST, WORKSPACES, agents, threads, '通用空间');
    expect(vm.hostAgents.map((a) => a.id)).toEqual(['h1:a1', 'h1:a2']);
    expect(vm.engineInfoById.get('claude')?.displayName).toBe('Claude Code');
    expect(vm.dmThreadByAgent.get('a1')?.id).toBe('h1:dm1');
    expect(vm.dmThreadByAgent.get('h1:a2')?.id).toBe('h1:dm2');
    expect(vm.groupCountByAgent.get('h1:a1')).toBe(1);
    expect(vm.groupCountByAgent.get('h1:a2')).toBe(1);
    expect(vm.buckets.map((b) => [b.id, b.agents.map((a) => a.id)])).toEqual([
      ['ws_alpha', ['h1:a1']],
      [GENERAL_WORKSPACE_ID, ['h1:a2']],
    ]);
  });

  it('formats all 3 status badges and all 3 permission labels', () => {
    expect(getAgentStatusBadgeMeta('working', pickZh)).toMatchObject({ label: '执行中', dotCls: 'bg-sky-500 animate-pulse' });
    expect(getAgentStatusBadgeMeta('waiting', pickZh)).toMatchObject({ label: '待审批', dotCls: 'bg-amber-500' });
    expect(getAgentStatusBadgeMeta('idle', pickZh)).toMatchObject({ label: '待命', dotCls: 'bg-emerald-500' });

    expect(getAgentPermissionLabels('auto', pickZh)).toBe('自动执行');
    expect(getAgentPermissionLabels('readonly', pickZh)).toBe('只读');
    expect(getAgentPermissionLabels('ask', pickZh)).toBe('需审批');
    expect(getAgentPermissionLabels(undefined, pickZh)).toBe('需审批');
  });
});
