import { describe, expect, it } from 'vitest';
import {
  findBestMatchingWorkspace,
  GENERAL_WORKSPACE_ID,
  isPathWithinWorkspaceRoot,
  isRealNamedWorkspace,
  matchesSelectedWorkspace,
  normalizeWorkspacePath,
  reconcileSelectedWorkspaceId,
  selectedWorkspaceStorageKey,
} from '@/features/sidebar/workspaceScope';
import type { WorkspaceInfo } from '@/types/musedesk';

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
});
