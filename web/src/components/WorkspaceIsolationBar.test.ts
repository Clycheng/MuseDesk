import type { WorkspaceInfo } from '@/types/musedesk';
import { describe, expect, it } from 'vitest';
import {
  resolveEffectiveWorkspace,
  resolveWorkspaceAccentColor,
} from './WorkspaceIsolationBar';

describe('WorkspaceIsolationBar workspace resolution & accent color', () => {
  const workspaces: WorkspaceInfo[] = [
    {
      id: 'ws_shared',
      name: '历史共享',
      rootPath: '/tmp/shared',
      sessionCount: 0,
      docCount: 1,
      lastActiveAt: 100,
    },
    {
      id: 'ws_company',
      name: '公司空间',
      rootPath: '/Users/dev/work/company',
      accentColor: '#DC2626',
      sessionCount: 5,
      docCount: 2,
      lastActiveAt: 200,
    },
    {
      id: 'ws_company_sub',
      name: '公司子项目',
      rootPath: '/Users/dev/work/company/subapp',
      accentColor: '#7C3AED',
      sessionCount: 2,
      docCount: 0,
      lastActiveAt: 300,
    },
    {
      id: 'ws_personal',
      name: '个人空间',
      rootPath: '/Users/dev/side',
      sessionCount: 3,
      docCount: 1,
      lastActiveAt: 400,
    },
  ];

  it('prefers explicit selectedWorkspaceId when not "all"', () => {
    const res = resolveEffectiveWorkspace(
      { workspaceId: 'ws_company', workspace: '/Users/dev/work/company' },
      'ws_personal',
      workspaces,
    );
    expect(res?.id).toBe('ws_personal');
  });

  it('resolves activeThread workspace in "all" view instead of falling back to general', () => {
    const byId = resolveEffectiveWorkspace(
      { workspaceId: 'ws_company', workspace: '/some/other/dir' },
      'all',
      workspaces,
    );
    expect(byId?.id).toBe('ws_company');

    const byLongestPath = resolveEffectiveWorkspace(
      { workspace: '/Users/dev/work/company/subapp/packages/api' },
      'all',
      workspaces,
    );
    expect(byLongestPath?.id).toBe('ws_company_sub');
  });

  it('returns null (general badge) for general or ws_shared threads', () => {
    expect(
      resolveEffectiveWorkspace({ workspaceId: '__general__', workspace: '/tmp/general' }, 'all', workspaces),
    ).toBeNull();
    expect(
      resolveEffectiveWorkspace({ workspaceId: 'ws_shared', workspace: '/tmp/shared' }, 'all', workspaces),
    ).toBeNull();
    expect(resolveEffectiveWorkspace(null, 'all', workspaces)).toBeNull();
  });

  it('returns configured hex accent color or deterministic fallback', () => {
    expect(resolveWorkspaceAccentColor(workspaces[1])).toBe('#DC2626');
    expect(resolveWorkspaceAccentColor(null)).toBe('#64748B');
    const c1 = resolveWorkspaceAccentColor(workspaces[3]);
    const c2 = resolveWorkspaceAccentColor(workspaces[3]);
    expect(c1).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(c1).toBe(c2);
  });
});
