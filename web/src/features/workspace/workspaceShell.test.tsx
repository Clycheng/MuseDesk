import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isEmptyDmConversation, WorkspacePage } from '@/pages/WorkspacePage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, User } from '@/types/musedesk';
import { WorkspaceMainColumn, clearCopiedStartTimer, scheduleCopiedStartReset, type CopiedStartTimerRef } from './WorkspaceMainColumn';
import { WorkspaceModalsHost } from './WorkspaceModalsHost';
import { useChatFeedScrollAndJump } from './useChatFeedScrollAndJump';
import { useWorkspaceAttentionEffects } from './useWorkspaceAttentionEffects';
import { useWorkspaceChatActions } from './useWorkspaceChatActions';
import { useWorkspaceModalsAndNav } from './useWorkspaceModalsAndNav';

vi.mock('@/stores/useWorkspaceStore', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/stores/useWorkspaceStore')>();
  const orig = mod.useWorkspaceStore;
  const wrapped = Object.assign(
    (selector?: (state: ReturnType<typeof orig.getState>) => unknown) => {
      const state = orig.getState();
      return selector ? selector(state) : state;
    },
    orig,
  );
  return { ...mod, useWorkspaceStore: wrapped };
});

const USER: User = { id: 'u1', email: 'owner@musedesk.cc', displayName: 'Owner' };
const HOST: Host = {
  id: 'h1',
  name: 'Mac Studio',
  os: 'macOS',
  arch: 'arm64',
  kind: 'mac',
  status: 'online',
  usage: {},
  engines: { claude: { logged: true, installed: true, account: 'owner@musedesk.cc' } },
};
const AGENT: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: 'Muse Engineer',
  role: 'Frontend',
  engine: 'claude',
  workspace: '/code/app',
  grad: 1,
  status: 'idle',
  permissionMode: 'auto',
};
const THREAD: Thread = {
  id: 'h1:dm-a1',
  rawId: 'dm-a1',
  hostId: 'h1',
  type: 'dm',
  name: 'Muse Engineer',
  agentId: 'h1:a1',
  members: ['h1:a1'],
  lead: 'h1:a1',
  workspace: '/code/app',
  workspaceId: 'ws_app',
  writer: null,
  changes: 0,
  typing: [],
  messages: [
    { id: 'm0', from: 'user', text: 'Hi Muse Engineer', ts: 900 },
    { id: 'm1', from: 'h1:a1', text: 'Ready to help with Wave 6O.', ts: 1000 },
  ],
};

describe('Wave 6O US-03L10 WorkspacePage shell decomposition & zero-regression mount (AC-1)', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      initialized: true,
      booted: true,
      user: USER,
      hosts: [HOST],
      activeHostId: HOST.id,
      agents: [AGENT],
      threads: [THREAD],
      activeThreadId: THREAD.id,
      workspaces: [{ id: 'ws_app', name: 'App', rootPath: '/code/app', sessionCount: 0, docCount: 0, lastActiveAt: 0 }],
      selectedWorkspaceId: 'all',
      sharedDocs: [{ id: 'd1', workspaceId: 'ws_app', sourceEngine: 'claude', title: 'Spec', sourcePath: '/code/app/spec.md', mirrorPath: '/tmp/spec.md', pinned: false, summary: 'Wave 6O', updatedAt: 1000 }],
      wsStatus: 'connected',
      readState: {},
      flashText: null,
    });
  });

  it('preserves WorkspacePage, isEmptyDmConversation, and all 6 decomposed workspace module exports', () => {
    expect(typeof WorkspacePage).toBe('function');
    expect(typeof isEmptyDmConversation).toBe('function');
    expect(typeof WorkspaceMainColumn).toBe('function');
    expect(typeof WorkspaceModalsHost).toBe('function');
    expect(typeof useWorkspaceModalsAndNav).toBe('function');
    expect(typeof useWorkspaceAttentionEffects).toBe('function');
    expect(typeof useChatFeedScrollAndJump).toBe('function');
    expect(typeof useWorkspaceChatActions).toBe('function');
  });

  it('evaluates isEmptyDmConversation accurately for empty vs active DM threads', () => {
    expect(isEmptyDmConversation({ ...THREAD, messages: [] })).toBe(true);
    expect(isEmptyDmConversation(THREAD)).toBe(false);
    expect(isEmptyDmConversation({ ...THREAD, type: 'group', messages: [] })).toBe(false);
  });

  it('renders WorkspacePage shell end-to-end with sidebar, main column, chat feed, and composer', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app']}>
        <WorkspacePage />
      </MemoryRouter>,
    );
    expect(html).toContain('Mac Studio');
    expect(html).toContain('Muse Engineer');
    expect(html).toContain('Ready to help with Wave 6O.');
    expect(html).toContain('<main');
    expect(html).toContain('<textarea');
  });

  it('renders logged-out AccessGateModal cleanly when booted without user', () => {
    useWorkspaceStore.setState({ user: null, hosts: [], activeHostId: '', threads: [], activeThreadId: null });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app']}>
        <WorkspacePage />
      </MemoryRouter>,
    );
    expect(html).toContain('<main');
  });

  it('renders OfflineHostState with start command and clears copiedStart timer on repeat clicks & unmount (Wave 6P P2-1)', () => {
    useWorkspaceStore.setState({
      hosts: [{ ...HOST, status: 'offline' }],
      activeHostId: HOST.id,
      threads: [],
      activeThreadId: null,
    });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app']}>
        <WorkspacePage />
      </MemoryRouter>,
    );
    expect(html).toContain('~/.musedesk/bin/musedesk-node start');

    vi.useFakeTimers();
    try {
      const timerRef: CopiedStartTimerRef = { current: null };
      const setCopiedStart = vi.fn();

      // Repeated click clears prior timer so it does not prematurely reset copiedStart to false
      scheduleCopiedStartReset(timerRef, setCopiedStart);
      expect(setCopiedStart).toHaveBeenLastCalledWith(true);
      vi.advanceTimersByTime(1000);
      scheduleCopiedStartReset(timerRef, setCopiedStart);
      vi.advanceTimersByTime(1000);
      expect(setCopiedStart).not.toHaveBeenCalledWith(false);
      vi.advanceTimersByTime(800);
      expect(setCopiedStart).toHaveBeenCalledWith(false);
      expect(timerRef.current).toBeNull();

      // Unmount cleanup cancels pending timer and never invokes setCopiedStart(false)
      setCopiedStart.mockClear();
      scheduleCopiedStartReset(timerRef, setCopiedStart);
      expect(timerRef.current).not.toBeNull();
      clearCopiedStartTimer(timerRef);
      expect(timerRef.current).toBeNull();
      vi.advanceTimersByTime(5000);
      expect(setCopiedStart).not.toHaveBeenCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
