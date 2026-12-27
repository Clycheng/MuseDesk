import { beforeEach, describe, expect, it } from 'vitest';
import { useWorkspaceStore } from './useWorkspaceStore';

describe('useWorkspaceStore workspace isolation & UI state slices', () => {
  beforeEach(() => {
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        value: {
          setTimeout: globalThis.setTimeout.bind(globalThis),
          clearTimeout: globalThis.clearTimeout.bind(globalThis),
        },
        configurable: true,
        writable: true,
      });
    }
    useWorkspaceStore.setState({
      selectedWorkspaceId: 'all',
      flashText: null,
      workspaces: [
        {
          id: 'ws_company',
          name: '公司空间',
          rootPath: '/tmp/company',
          accentColor: '#DC2626',
          sessionCount: 2,
          docCount: 1,
          lastActiveAt: 1000,
        },
        {
          id: 'ws_personal',
          name: '个人空间',
          rootPath: '/tmp/personal',
          accentColor: '#16A34A',
          sessionCount: 1,
          docCount: 0,
          lastActiveAt: 2000,
        },
      ],
    });
  });

  it('switches selectedWorkspaceId cleanly between all and specific workspaces', () => {
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe('all');
    useWorkspaceStore.getState().selectWorkspace('ws_company');
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe('ws_company');
    useWorkspaceStore.getState().selectWorkspace('all');
    expect(useWorkspaceStore.getState().selectedWorkspaceId).toBe('all');
  });

  it('flashes clear Chinese feedback when workspace actions are invoked offline', () => {
    useWorkspaceStore.getState().updateWorkspaceConfig({
      workspaceId: 'ws_company',
      name: '公司空间',
      allowedRoots: [],
      defaultEngine: 'claude',
      gitAuthorName: 'Dev',
      gitAuthorEmail: 'dev@example.com',
      accentColor: '#DC2626',
    });
    expect(useWorkspaceStore.getState().flashText).toContain('主机当前未在线');

    useWorkspaceStore.setState({ flashText: null });
    useWorkspaceStore.getState().copyWorkspaceStyle({
      sourceWorkspaceId: 'ws_company',
      targetWorkspaceId: 'ws_personal',
    });
    expect(useWorkspaceStore.getState().flashText).toContain('主机当前未在线');
  });
});
