import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostSocketClient, reconcileCommittedUserMessages, WS_CLOSE_MEMBERSHIP_REVOKED } from '@musedesk/core';
import type { ApiHostDTO } from '@/lib/api';
import { hostWS } from '@/lib/ws';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { mapWireMessage } from '@/stores/slices/wireMappers';
import {
  buildInviteShareUrl,
  filterActiveTeamInvites,
  flattenApiHostsResponse,
  formatSenderIdentityBadge,
  formatSharedScopeLabel,
  isSharedMemberHost,
  normalizeInvitePreview,
  teamApi,
} from './teamApi';

describe('US-03T1 team collaboration helpers, wire mapping, and REST client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('merges owned hosts and sharedHosts with member accessRole and scope metadata', () => {
    const merged = flattenApiHostsResponse({
      hosts: [
        { id: 'h_own', name: 'Owner Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online' },
      ],
      sharedHosts: [
        {
          id: 'h_shared',
          name: 'Team Mac',
          kind: 'mac',
          os: 'darwin',
          arch: 'arm64',
          status: 'online',
          sharedScope: { scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间' },
          ownerName: '小磊',
        },
        // Duplicate host id should not appear twice
        { id: 'h_own', name: 'Dup', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online' },
      ],
    });

    expect(merged).toHaveLength(2);
    expect(merged[0].accessRole).toBe('owner');
    expect(isSharedMemberHost(merged[0])).toBe(false);
    expect(merged[1].accessRole).toBe('member');
    expect(isSharedMemberHost(merged[1])).toBe(true);
    expect(formatSharedScopeLabel(merged[1].sharedScope, true)).toBe('共享工作区 · Alpha 空间');
    expect(
      formatSharedScopeLabel({ scopeType: 'group', scopeId: 'grp_1', scopeName: '研发群' }, true),
    ).toBe('共享群聊 · 研发群');

    // Cloud wire compatibility: sharedScope { type, id, name } & ownerDisplayName
    const cloudWire = flattenApiHostsResponse({
      sharedHosts: [
        {
          id: 'h_cloud_wire',
          name: 'Cloud Host',
          kind: 'mac',
          os: 'darwin',
          arch: 'arm64',
          status: 'online',
          sharedScope: { type: 'workspace', id: 'ws_beta', name: 'Beta 空间' } as unknown as {
            scopeType: 'workspace';
            scopeId: string;
            scopeName: string;
          },
          ownerDisplayName: '小磊',
        } as unknown as ApiHostDTO,
      ],
    });
    expect(cloudWire[0].sharedScope).toEqual({
      scopeType: 'workspace',
      scopeId: 'ws_beta',
      scopeName: 'Beta 空间',
    });
    expect(cloudWire[0].ownerName).toBe('小磊');
    expect(
      normalizeInvitePreview({
        invite: {
          scopeType: 'workspace',
          scopeId: 'ws_beta',
          scopeName: 'Beta 空间',
          ownerDisplayName: '小磊',
        },
      })?.ownerName,
    ).toBe('小磊');
  });

  it('distinguishes Owner vs Team Member sender badges and preserves sender fields across wire sync', () => {
    expect(formatSenderIdentityBadge({ senderRole: 'member', senderName: '张三' }, true)).toEqual({
      label: '团队成员 · 张三',
      isMember: true,
    });
    expect(formatSenderIdentityBadge({ senderRole: 'owner', senderName: '小磊' }, true)).toEqual({
      label: 'Owner · 小磊',
      isMember: false,
    });
    expect(formatSenderIdentityBadge({}, true)).toBeNull();

    const mapped = mapWireMessage(
      'h_shared',
      'grp_1',
      {
        id: 88,
        from: 'user',
        text: '请帮我核对接口',
        senderUserId: 'u_mem_1',
        senderName: '张三',
        senderRole: 'member',
        ts: 1700000000000,
      },
      0,
    );
    expect(mapped.senderUserId).toBe('u_mem_1');
    expect(mapped.senderName).toBe('张三');
    expect(mapped.senderRole).toBe('member');

    const reconciled = reconcileCommittedUserMessages(
      [],
      [],
      [
        {
          id: 89,
          clientMsgId: 'cm_1',
          text: '来自成员的新消息',
          senderUserId: 'u_mem_1',
          senderName: '张三',
          senderRole: 'member',
          ts: 1700000001000,
        },
      ],
    );
    expect(reconciled.messagesChanged).toBe(true);
    expect(reconciled.nextMessages[0].senderRole).toBe('member');
    expect(reconciled.nextMessages[0].senderName).toBe('张三');
  });

  it('normalizes invite preview payloads and invokes the 5 Cloud team REST endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        invite: {
          hostId: 'h_1',
          hostName: 'Mac mini',
          ownerName: '小磊',
          scopeType: 'workspace',
          scopeId: 'ws_alpha',
          scopeName: 'Alpha 空间',
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await teamApi.createInvite({
      hostId: 'h_1',
      scopeType: 'workspace',
      scopeId: 'ws_alpha',
      scopeName: 'Alpha 空间',
      expiresInHours: 72,
      maxUses: 5,
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/team/invites',
      expect.objectContaining({ method: 'POST' }),
    );

    await teamApi.listAccess('h_1');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/team/access?hostId=h_1', expect.any(Object));

    await teamApi.revokeInvite('inv_1');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/team/invites/inv_1', expect.objectContaining({ method: 'DELETE' }));

    await teamApi.removeMember('mem_1');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/team/members/mem_1', expect.objectContaining({ method: 'DELETE' }));

    const previewRes = await teamApi.previewInvite('tok_abc');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/team/invites/tok_abc', expect.any(Object));
    const parsed = normalizeInvitePreview(previewRes.data);
    expect(parsed).toMatchObject({
      scopeType: 'workspace',
      scopeId: 'ws_alpha',
      scopeName: 'Alpha 空间',
      ownerName: '小磊',
    });

    await teamApi.acceptInvite('tok_abc');
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/team/invites/tok_abc/accept',
      expect.objectContaining({ method: 'POST' }),
    );

    expect(buildInviteShareUrl('tok_abc', 'https://musedesk.cc')).toBe('https://musedesk.cc/invite/tok_abc');
  });

  it('marks revoked/expired/exhausted invite previews invalid and filters non-active invites (CR P1-1 & P1-3)', () => {
    for (const status of ['revoked', 'expired', 'exhausted']) {
      const parsed = normalizeInvitePreview({
        invite: {
          scopeType: 'workspace',
          scopeId: 'ws_alpha',
          scopeName: 'Alpha 空间',
          status,
        },
      });
      expect(parsed?.valid).toBe(false);
      expect(parsed?.status).toBe(status);
    }
    const activeParsed = normalizeInvitePreview({
      invite: { scopeType: 'workspace', scopeId: 'ws_alpha', scopeName: 'Alpha 空间', status: 'active' },
    });
    expect(activeParsed?.valid).toBe(true);

    const filtered = filterActiveTeamInvites([
      { id: 'i_1', hostId: 'h_1', scopeType: 'workspace', scopeId: 'ws_a', scopeName: 'A', maxUses: 1, usedCount: 0, status: 'active', expiresAt: 9999999999999 },
      { id: 'i_2', hostId: 'h_1', scopeType: 'workspace', scopeId: 'ws_a', scopeName: 'A', maxUses: 1, usedCount: 0, status: 'revoked', revokedAt: 1000, expiresAt: 9999999999999 },
      { id: 'i_3', hostId: 'h_1', scopeType: 'workspace', scopeId: 'ws_a', scopeName: 'A', maxUses: 1, usedCount: 1, status: 'exhausted', expiresAt: 9999999999999 },
      { id: 'i_4', hostId: 'h_1', scopeType: 'workspace', scopeId: 'ws_a', scopeName: 'A', maxUses: 1, usedCount: 0, status: 'expired', expiresAt: 1 },
    ]);
    expect(filtered.map((x) => x.id)).toEqual(['i_1']);
  });

  it('skips agent.genesis.status on member host.state and halts reconnect on WS close 4003 (CR P1-2)', () => {
    const sendSpy = vi.spyOn(hostWS, 'send').mockReturnValue(true);
    const mockState = {
      activeHostId: 'h_shared',
      hosts: [{ id: 'h_shared', name: 'Shared', kind: 'mac', status: 'online', accessRole: 'member' }],
      user: { id: 'u_mem' },
      threads: [],
      agents: [],
      skills: [],
      workspaces: [],
      activeThreadId: null,
      pendingSelectThreadId: null,
      selectedWorkspaceId: 'ws_a',
      readState: {},
      readStateHydratedHostKey: null,
      pendingDraftsByHost: {},
      runtimeRecoveryByThread: {},
      threadMessagePages: {},
      threadMessageLoading: {},
      threadMessageHasMore: {},
      fetchThreadMessages: vi.fn(),
      flash: vi.fn(),
    };
    const setMock = vi.fn();
    handleHostStateEnvelope(
      'h_shared',
      { accessRole: 'member', agents: [], threads: [], workspaces: [], skills: [] },
      setMock as never,
      () => mockState as never,
    );
    expect(sendSpy).not.toHaveBeenCalledWith('agent.genesis.status', expect.anything(), expect.anything(), expect.anything());

    vi.useFakeTimers();
    try {
      const createdSockets: Array<{ onclose?: (ev: { code: number; reason: string }) => void; close: () => void }> = [];
      class FakeWS {
        static OPEN = 1;
        readyState = 1;
        onopen?: () => void;
        onmessage?: (ev: { data: string }) => void;
        onclose?: (ev: { code: number; reason: string }) => void;
        onerror?: () => void;
        constructor(_url: string) {
          createdSockets.push(this);
        }
        send() {}
        close() {}
      }
      vi.stubGlobal('WebSocket', FakeWS);
      const statuses: string[] = [];
      const revokedReasons: string[] = [];
      const client = new HostSocketClient();
      client.connect('h_shared', () => {}, (st) => statuses.push(st), {
        serverUrl: 'https://musedesk.cc',
        onRevoked: (reason) => revokedReasons.push(reason),
      });
      expect(createdSockets).toHaveLength(1);
      createdSockets[0].onclose?.({ code: WS_CLOSE_MEMBERSHIP_REVOKED, reason: 'membership_revoked' });
      vi.advanceTimersByTime(10000);
      expect(createdSockets).toHaveLength(1);
      expect(statuses[statuses.length - 1]).toBe('disconnected');
      expect(revokedReasons).toEqual(['membership_revoked']);
    } finally {
      vi.useRealTimers();
    }
  });
});
