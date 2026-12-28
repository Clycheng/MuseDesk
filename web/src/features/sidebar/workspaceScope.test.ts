import { describe, expect, it } from 'vitest';
import {
  filterWorkspaceAgents,
  filterWorkspaceGroups,
  findBestMatchingWorkspace,
  GENERAL_WORKSPACE_ID,
  isPathWithinWorkspaceRoot,
  isRealNamedWorkspace,
  matchesSelectedWorkspace,
  normalizeWorkspacePath,
  reconcileSelectedWorkspaceId,
  selectedWorkspaceStorageKey,
} from '@/features/sidebar/workspaceScope';
import type { Agent, Thread, WorkspaceInfo } from '@/types/musedesk';

const workspaces: WorkspaceInfo[] = [
  { id: 'ws_shared', name: 'Shared', rootPath: '/Users/dev/.musedesk/general', sessionCount: 0, docCount: 0, lastActiveAt: 0 },
  { id: 'ws_app', name: 'App', rootPath: '/code/app', sessionCount: 2, docCount: 1, lastActiveAt: 100 },
  { id: 'ws_app_v2', name: 'App V2', rootPath: '/code/app-v2', sessionCount: 1, docCount: 0, lastActiveAt: 200 },
  { id: 'ws_nested', name: 'App Web', rootPath: '/code/app/web', sessionCount: 1, docCount: 0, lastActiveAt: 300 },
];

describe('workspaceScope isolation helpers', () => {
  it('normalizes paths and avoids sibling prefix false positives', () => {
    expect(normalizeWorkspacePath('/code/app///')).toBe('/code/app');
    expect(normalizeWorkspacePath('/')).toBe('/');
    expect(isPathWithinWorkspaceRoot('/code/app/src', '/code/app')).toBe(true);
    expect(isPathWithinWorkspaceRoot('/code/app-v2/src', '/code/app')).toBe(false);
  });

  it('picks longest matching real workspace root', () => {
    expect(isRealNamedWorkspace(workspaces[0])).toBe(false);
    expect(isRealNamedWorkspace(workspaces[1])).toBe(true);
    expect(findBestMatchingWorkspace('/code/app/web/src', workspaces)?.id).toBe('ws_nested');
    expect(findBestMatchingWorkspace('/code/app-v2/pkg', workspaces)?.id).toBe('ws_app_v2');
    expect(findBestMatchingWorkspace('/Users/dev/.musedesk/general', workspaces)).toBeNull();
  });

  it('enforces strict isolation across all, general, and named spaces', () => {
    expect(matchesSelectedWorkspace('all', workspaces, '/code/app')).toBe(true);

    // General space includes general/ws_shared items and excludes named workspaces
    expect(matchesSelectedWorkspace(GENERAL_WORKSPACE_ID, workspaces, '/Users/dev/.musedesk/general', 'ws_shared')).toBe(true);
    expect(matchesSelectedWorkspace(GENERAL_WORKSPACE_ID, workspaces, '/code/app', 'ws_app')).toBe(false);
    expect(matchesSelectedWorkspace(GENERAL_WORKSPACE_ID, workspaces, '/code/app/src')).toBe(false);

    // Named workspace excludes sibling prefix and general space
    expect(matchesSelectedWorkspace('ws_app', workspaces, '/code/app/src')).toBe(true);
    expect(matchesSelectedWorkspace('ws_app', workspaces, '/code/app-v2/src')).toBe(false);
    expect(matchesSelectedWorkspace('ws_app', workspaces, '/Users/dev/.musedesk/general', GENERAL_WORKSPACE_ID)).toBe(false);
  });

  it('reconciles persisted workspace IDs and generates host-scoped storage keys', () => {
    expect(reconcileSelectedWorkspaceId('ws_app', workspaces)).toBe('ws_app');
    expect(reconcileSelectedWorkspaceId(GENERAL_WORKSPACE_ID, workspaces)).toBe(GENERAL_WORKSPACE_ID);
    expect(reconcileSelectedWorkspaceId('ws_deleted', workspaces)).toBe('all');
    expect(selectedWorkspaceStorageKey('host-1')).toBe('musedesk.selectedWorkspace.v1:host-1');
  });

  it('filters host agents using DM thread workspaceId before path fallback', () => {
    const makeAgent = (id: string, name: string, workspace: string): Agent => ({
      id,
      rawId: id,
      hostId: 'h1',
      name,
      role: 'Engineer',
      engine: 'codex',
      grad: 0,
      workspace,
      status: 'idle',
    });
    const makeDm = (agentId: string, workspaceId: string, workspace: string): Thread => ({
      id: `dm-${agentId}`,
      rawId: `dm-${agentId}`,
      hostId: 'h1',
      type: 'dm',
      name: agentId,
      agentId,
      members: [agentId],
      lead: agentId,
      workspace,
      workspaceId,
      changes: 0,
      writer: null,
      typing: [],
      messages: [],
    });

    const hostAgents = [
      // Agent path points to general, but DM thread is explicitly bound to ws_app
      makeAgent('a_bound', 'Bound App Dev', '/Users/dev/.musedesk/general'),
      // Agent path points to /code/app, but DM thread is explicitly bound to __general__
      makeAgent('a_general', 'General Secretary', '/code/app'),
      // Agent without a DM thread falls back to exact path prefix matching
      makeAgent('a_v2', 'App V2 Dev', '/code/app-v2/src'),
    ];
    const threads = [
      makeDm('a_bound', 'ws_app', '/Users/dev/.musedesk/general'),
      makeDm('a_general', GENERAL_WORKSPACE_ID, '/code/app'),
    ];

    expect(filterWorkspaceAgents(hostAgents, threads, 'ws_app', workspaces, '').map((a) => a.id)).toEqual(['a_bound']);
    expect(filterWorkspaceAgents(hostAgents, threads, GENERAL_WORKSPACE_ID, workspaces, '').map((a) => a.id)).toEqual([
      'a_general',
    ]);
    expect(filterWorkspaceAgents(hostAgents, threads, 'ws_app_v2', workspaces, '').map((a) => a.id)).toEqual(['a_v2']);
    expect(filterWorkspaceAgents(hostAgents, threads, 'all', workspaces, 'secretary').map((a) => a.id)).toEqual([
      'a_general',
    ]);
  });

  it('filters workspace groups case-insensitively by group name and member names', () => {
    const makeAgent = (id: string, name: string): Agent => ({
      id: `h1:${id}`,
      rawId: id,
      hostId: 'h1',
      name,
      role: 'Engineer',
      engine: 'codex',
      grad: 0,
      workspace: '/code/app',
      status: 'idle',
    });
    const makeGroup = (id: string, name: string, workspaceId: string, workspace: string, members: string[]): Thread => ({
      id: `h1:${id}`,
      rawId: id,
      hostId: 'h1',
      type: 'group',
      name,
      agentId: '',
      members,
      lead: members[0] || '',
      workspace,
      workspaceId,
      changes: 0,
      writer: null,
      typing: [],
      messages: [],
    });

    const hostAgents = [
      makeAgent('a_fe', 'MuseDesk前端工程师'),
      makeAgent('a_guyan', '顾言'),
      makeAgent('a_alice', 'Alice Chen'),
    ];
    const threads: Thread[] = [
      makeGroup('g_muse', 'MuseDesk项目', 'ws_app', '/code/app', ['h1:a_fe', 'h1:a_guyan']),
      makeGroup('g_ops', 'Ops Sync', 'ws_app', '/code/app', ['h1:a_alice']),
      makeGroup('g_v2', 'MuseDesk V2', 'ws_app_v2', '/code/app-v2', ['h1:a_guyan']),
    ];

    // Case-insensitive group name match
    expect(filterWorkspaceGroups(threads, 'h1', hostAgents, 'ws_app', workspaces, 'musedesk').map((g) => g.rawId)).toEqual([
      'g_muse',
    ]);
    // Member name match (Chinese and case-insensitive English)
    expect(filterWorkspaceGroups(threads, 'h1', hostAgents, 'ws_app', workspaces, '顾言').map((g) => g.rawId)).toEqual([
      'g_muse',
    ]);
    expect(filterWorkspaceGroups(threads, 'h1', hostAgents, 'ws_app', workspaces, 'alice').map((g) => g.rawId)).toEqual([
      'g_ops',
    ]);
    // Workspace isolation still holds when searching across spaces
    expect(filterWorkspaceGroups(threads, 'h1', hostAgents, 'ws_app_v2', workspaces, '顾言').map((g) => g.rawId)).toEqual([
      'g_v2',
    ]);
  });
});
