import { describe, expect, it } from 'vitest';
import type { Agent, Host, SharedDoc, Thread, User, WorkspaceInfo } from '@/types/musedesk';
import {
  buildLightboxState,
  countVisibleSharedDocs,
  filterNamedWorkspaces,
  isActiveThreadGitRepo,
  resolveActiveThreadTitle,
  resolveExampleSendState,
  resolveMemoryHealthBadge,
  resolveUserInitial,
  selectLightboxStateIndex,
} from './workspaceModalsNavHelpers';

const makeThread = (overrides: Partial<Thread> = {}): Thread => ({
  id: 't1', rawId: 't1', hostId: 'h1', type: 'dm', name: 'Chat', agentId: 'a1',
  members: [], lead: '', workspace: '/ws', writer: null, typing: [], messages: [], changes: 0, ...overrides,
});

describe('workspaceModalsNavHelpers (pure Node)', () => {
  it('builds lightbox state and protects index selection against out-of-bounds', () => {
    const lb = buildLightboxState('b.png', ['a.png', 'b.png', 'c.png']);
    expect(lb).toEqual({ url: 'b.png', urls: ['a.png', 'b.png', 'c.png'], index: 1 });
    expect(buildLightboxState('x.png', ['a.png', 'b.png'], 0)).toEqual({ url: 'a.png', urls: ['a.png', 'b.png'], index: 0 });
    expect(selectLightboxStateIndex(lb, 2)).toEqual({ url: 'c.png', urls: ['a.png', 'b.png', 'c.png'], index: 2 });
    expect(selectLightboxStateIndex(lb, 9)).toBe(lb);
    expect(selectLightboxStateIndex(null, 0)).toBeNull();
  });

  it('resolves thread titles and git repo flags accurately', () => {
    const agents = [{ id: 'a1', name: '前端' }] as Agent[];
    expect(resolveActiveThreadTitle(null, agents)).toBeUndefined();
    expect(resolveActiveThreadTitle(makeThread({ type: 'group', name: '项目群' }), agents)).toBe('项目群');
    expect(resolveActiveThreadTitle(makeThread({ type: 'dm', agentId: 'a1' }), agents)).toBe('前端');

    expect(isActiveThreadGitRepo(null, {})).toBe(false);
    expect(isActiveThreadGitRepo(makeThread({ isGitRepo: false }), {})).toBe(false);
    expect(isActiveThreadGitRepo(makeThread({ id: 't1' }), { threadId: 't1', branch: 'none' })).toBe(false);
    expect(isActiveThreadGitRepo(makeThread({ id: 't1' }), { threadId: 't1', branch: 'main' })).toBe(true);
  });

  it('counts shared docs per workspace scope and filters named workspaces', () => {
    const docs = [
      { id: 'd1', workspaceId: '' },
      { id: 'd2', workspaceId: '__general__' },
      { id: 'd3', workspaceId: 'ws_shared' },
      { id: 'd4', workspaceId: 'ws_alpha' },
    ] as SharedDoc[];
    expect(countVisibleSharedDocs(docs, 'all')).toBe(4);
    expect(countVisibleSharedDocs(docs, '__general__')).toBe(3);
    expect(countVisibleSharedDocs(docs, 'ws_shared')).toBe(3);
    expect(countVisibleSharedDocs(docs, 'ws_alpha')).toBe(1);

    const wss = [
      { id: 'ws_shared', name: 'Shared', rootPath: '/a' },
      { id: 'ws_gen', name: '通用', rootPath: '/u/.musedesk/general' },
      { id: 'ws_tmp', name: 'Codex 任务区', rootPath: '/tmp/c' },
      { id: 'ws_real', name: '核心产品', rootPath: '/code/app' },
    ] as WorkspaceInfo[];
    expect(filterNamedWorkspaces(wss).map((w) => w.id)).toEqual(['ws_real']);
  });

  it('derives 3-tier memory health badges, example send states, and user initials', () => {
    expect(resolveMemoryHealthBadge({ health: { usedPercent: 50, softThreshold: 70, hardThreshold: 80 } }).memBadgeClass).toContain('emerald');
    expect(resolveMemoryHealthBadge({ health: { usedPercent: 72, softThreshold: 70, hardThreshold: 80 } }).memBadgeClass).toContain('amber');
    const clamped = resolveMemoryHealthBadge({ health: { usedPercent: 140, softThreshold: 80, hardThreshold: 70 } });
    expect(clamped.memPct).toBe(100);
    expect(clamped.memBadgeClass).toContain('rose');

    const onlineHost = { id: 'h1', status: 'online' } as Host;
    expect(resolveExampleSendState(onlineHost, 'disconnected', makeThread()).exampleDisabledReason).toBe('offline');
    expect(resolveExampleSendState(onlineHost, 'connected', makeThread({ typing: ['a1'] })).exampleDisabledReason).toBe('busy');
    expect(resolveExampleSendState(onlineHost, 'connected', makeThread()).canDirectSendExample).toBe(true);

    expect(resolveUserInitial({ displayName: 'alice' } as User)).toBe('A');
    expect(resolveUserInitial(null)).toBe('M');
  });
});
