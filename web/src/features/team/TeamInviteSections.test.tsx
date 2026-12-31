import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Thread } from '@/types/musedesk';
import type { TeamInviteDTO } from './teamApi';
import {
  formatInviteExpiry,
  renderActiveInvitesList,
  renderSharedScopeSelector,
} from './TeamInviteSections';

const pickZh = (zh: string) => zh;
const NOOP = () => {};

const GROUP: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: '核心群',
  agentId: '',
  members: ['h1:a1'],
  lead: 'h1:a1',
  workspace: '/repo',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

const ISO_INVITE: TeamInviteDTO = {
  id: 'inv_iso',
  hostId: 'h1',
  accessMode: 'isolated_tenant',
  scopeType: 'workspace',
  scopeId: 'ws_tenant',
  scopeName: 'Tenant',
  maxUses: 1,
  usedCount: 0,
  status: 'active',
  expiresAt: '2026-12-31T10:05:00Z',
};

const SHARED_GROUP_INVITE: TeamInviteDTO = {
  id: 'inv_grp',
  hostId: 'h1',
  accessMode: 'shared_scope',
  scopeType: 'group',
  scopeId: 'g1',
  scopeName: '核心群',
  maxUses: 5,
  usedCount: 2,
  status: 'active',
  expiresAt: 'invalid-date',
};

describe('Wave 8I: TeamInviteSections pure render functions & expiry formatting', () => {
  it('formats invite expiry for empty, invalid, and valid timestamps', () => {
    expect(formatInviteExpiry(undefined)).toBe('—');
    expect(formatInviteExpiry('')).toBe('—');
    expect(formatInviteExpiry('not-a-date')).toBe('not-a-date');
    const formatted = formatInviteExpiry(new Date(2026, 11, 31, 9, 5).getTime());
    expect(formatted).toBe('12/31 09:05');
  });

  it('renders shared scope selector for workspace mode, group mode, and empty-group warning', () => {
    const wsHtml = renderToStaticMarkup(
      renderSharedScopeSelector({
        pick: pickZh,
        scopeType: 'workspace',
        setScopeType: NOOP,
        workspaceOptions: [{ id: 'ws_alpha', name: 'Alpha 空间', color: '#0071e3' }],
        chosenWorkspace: { id: 'ws_alpha', name: 'Alpha 空间', color: '#0071e3' },
        setSelectedWorkspaceId: NOOP,
        creating: false,
        onCreateWorkspace: async () => ({ ok: true }),
        onWorkspaceCreated: NOOP,
        scopedGroups: [GROUP],
        selectedGroupId: 'g1',
        setSelectedGroupId: NOOP,
      }),
    );
    expect(wsHtml).toContain('data-testid="invite-scope-workspace"');
    expect(wsHtml).toContain('data-testid="invite-scope-group"');
    expect(wsHtml).toContain('data-testid="invite-workspace-select"');
    expect(wsHtml).toContain('Alpha 空间');
    expect(wsHtml).toContain('data-testid="inline-quick-ws-open-btn"');

    const emptyGroupHtml = renderToStaticMarkup(
      renderSharedScopeSelector({
        pick: pickZh,
        scopeType: 'group',
        setScopeType: NOOP,
        workspaceOptions: [],
        chosenWorkspace: undefined,
        setSelectedWorkspaceId: NOOP,
        creating: false,
        onWorkspaceCreated: NOOP,
        scopedGroups: [],
        selectedGroupId: '',
        setSelectedGroupId: NOOP,
      }),
    );
    expect(emptyGroupHtml).toContain('当前工作区暂无群聊');
  });

  it('renders active invites list with isolated_tenant vs shared_scope badges and revoke testids', () => {
    expect(renderActiveInvitesList({ pick: pickZh, activeInvites: [], busyId: null, onRevokeInvite: NOOP })).toBeNull();

    const html = renderToStaticMarkup(
      renderActiveInvitesList({
        pick: pickZh,
        activeInvites: [ISO_INVITE, SHARED_GROUP_INVITE],
        busyId: null,
        onRevokeInvite: NOOP,
      })!,
    );
    expect(html).toContain('有效邀请链接 (2)');
    expect(html).toContain('data-testid="team-invite-row-inv_iso"');
    expect(html).toContain('[独立隔离区] 零知情空白工作区');
    expect(html).toContain('data-testid="revoke-invite-btn-inv_iso"');
    expect(html).toContain('data-testid="team-invite-row-inv_grp"');
    expect(html).toContain('[共享群聊] 核心群');
    expect(html).toContain('已用 2/5 · 过期 invalid-date');
    expect(html).toContain('data-testid="revoke-invite-btn-inv_grp"');
  });
});
