import { beforeEach, describe, expect, it } from 'vitest';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import {
  arrayBufferToBase64,
  base64ToBytes,
  isNodeVersionBelow,
  scopeAgentId,
  scopedThreadKey,
  stripHostScope,
} from '@/stores/slices/storeHelpers';
import type { Agent, Host, Thread } from '@/types/musedesk';

const host: Host = {
  id: 'h1',
  name: 'Local Mac',
  os: 'macOS',
  arch: 'arm64',
  kind: 'mac',
  status: 'online',
  usage: {},
  engines: {
    claude: { logged: true, installed: true, account: 'dev@example.com' },
  },
};

const agent: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: 'Alice',
  role: 'Engineer',
  engine: 'claude',
  workspace: '/code/app',
  grad: 1,
  status: 'idle',
  permissionMode: 'auto',
};

const thread: Thread = {
  id: 'h1:dm-a1',
  rawId: 'dm-a1',
  hostId: 'h1',
  type: 'dm',
  name: 'Alice',
  agentId: 'h1:a1',
  members: ['h1:a1'],
  lead: 'h1:a1',
  workspace: '/code/app',
  writer: null,
  changes: 0,
  typing: [],
  messages: [
    { id: 'm1', from: 'h1:a1', text: 'First update', ts: 1000 },
    { id: 'm2', from: 'h1:a1', text: 'Second update', ts: 2000 },
  ],
};

describe('storeHelpers & store slices', () => {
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
      hosts: [host],
      activeHostId: 'h1',
      agents: [agent],
      threads: [thread],
      activeThreadId: 'h1:dm-a1',
      readState: {},
      selectedWorkspaceId: 'all',
      workspaces: [{ id: 'ws_app', name: 'App', rootPath: '/code/app', sessionCount: 0, docCount: 0, lastActiveAt: 0 }],
      flashText: null,
    });
  });

  it('scopes and strips host prefixes idempotently', () => {
    expect(scopedThreadKey('h1', 'dm-a1')).toBe('h1:dm-a1');
    expect(scopedThreadKey('h1', 'h1:dm-a1')).toBe('h1:dm-a1');
    expect(scopeAgentId('h1', 'a1')).toBe('h1:a1');
    expect(scopeAgentId('h1', 'h1:a1')).toBe('h1:a1');
    expect(stripHostScope('h1', 'h1:dm-a1')).toBe('dm-a1');
    expect(stripHostScope('h1', 'dm-a1')).toBe('dm-a1');
  });

  it('compares node semver versions and round-trips base64 binary payloads', () => {
    expect(isNodeVersionBelow('v0.5.9', 0, 6, 0)).toBe(true);
    expect(isNodeVersionBelow('0.6.0', 0, 6, 0)).toBe(false);
    expect(isNodeVersionBelow('0.6.7', 0, 6, 7)).toBe(false);
    expect(isNodeVersionBelow('0.6.6', 0, 6, 7)).toBe(true);
    expect(isNodeVersionBelow(undefined, 0, 6, 0)).toBe(false);

    const src = new Uint8Array([0, 1, 2, 127, 128, 255]);
    const b64 = arrayBufferToBase64(src.buffer);
    const decoded = base64ToBytes(b64);
    expect(Array.from(decoded)).toEqual(Array.from(src));
  });

  it('updates read cursors via markThreadRead, markThreadsRead, and markAllThreadsRead', () => {
    useWorkspaceStore.getState().markThreadRead('h1:dm-a1');
    expect(useWorkspaceStore.getState().readState['h1:dm-a1']?.countableCount).toBe(2);

    useWorkspaceStore.setState({ readState: {} });
    const cleared = useWorkspaceStore.getState().markThreadsRead(['h1:dm-a1']);
    expect(cleared).toBe(1);
    expect(useWorkspaceStore.getState().readState['h1:dm-a1']?.lastTs).toBe(2000);

    // Calling again when already read should return 0
    expect(useWorkspaceStore.getState().markThreadsRead(['h1:dm-a1'])).toBe(0);

    useWorkspaceStore.setState({ readState: {} });
    useWorkspaceStore.getState().markAllThreadsRead();
    expect(useWorkspaceStore.getState().readState['h1:dm-a1']?.countableCount).toBe(2);
  });

  it('selects threads cleanly and updates agent permission optimistically', () => {
    useWorkspaceStore.getState().selectThread('h1:dm-a1');
    expect(useWorkspaceStore.getState().activeThreadId).toBe('h1:dm-a1');

    useWorkspaceStore.getState().setAgentPermission('h1:a1', 'readonly');
    expect(useWorkspaceStore.getState().agents[0].permissionMode).toBe('readonly');

    useWorkspaceStore.getState().updateAgentProfile('h1:a1', 'Alice Pro', 'Lead');
    expect(useWorkspaceStore.getState().agents[0].name).toBe('Alice Pro');
    expect(useWorkspaceStore.getState().agents[0].role).toBe('Lead');
  });
});
