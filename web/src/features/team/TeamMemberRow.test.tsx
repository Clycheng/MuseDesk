import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Thread } from '@/types/musedesk';
import type { TeamMemberDTO } from './teamApi';
import {
  renderSelfHostedNotice,
  renderTeamMemberRow,
  type TeamMemberRowRenderArgs,
} from './TeamMemberRow';

const pickZh = (zh: string) => zh;
const NOOP = () => {};

const SHARED_MEMBER: TeamMemberDTO = {
  id: 'mem_shared',
  hostId: 'h1',
  memberUserId: 'u2',
  memberDisplayName: '王工程师',
  memberEmail: 'wang@musedesk.cc',
  accessMode: 'shared_scope',
  scopeType: 'workspace',
  scopeId: 'ws_alpha',
  scopeName: 'Alpha 空间',
  role: 'member',
  status: 'active',
};

const ISOLATED_MEMBER: TeamMemberDTO = {
  id: 'mem_iso',
  hostId: 'h1',
  memberUserId: 'u3',
  memberDisplayName: '李同事',
  memberEmail: 'li@musedesk.cc',
  accessMode: 'isolated_tenant',
  tenantId: 'ten_1',
  scopeType: 'workspace',
  scopeId: 'ws_tenant',
  role: 'member',
  status: 'active',
};

const GROUP_THREAD: Thread = {
  id: 'g_core',
  rawId: 'g_core',
  hostId: 'h1',
  type: 'group',
  name: '核心研发群',
  agentId: '',
  members: ['a1'],
  lead: 'a1',
  workspace: '/repo',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

function makeArgs(overrides: Partial<TeamMemberRowRenderArgs> = {}): TeamMemberRowRenderArgs {
  return {
    member: SHARED_MEMBER,
    pick: pickZh,
    busyId: null,
    editingMemberId: null,
    editScopeType: 'workspace',
    editScopeId: 'ws_alpha',
    confirmRemoveId: null,
    wipeTenantData: false,
    workspaceOptions: [{ id: 'ws_alpha', name: 'Alpha 空间' }],
    hostGroups: [GROUP_THREAD],
    onStartEditScope: NOOP,
    onCloseEditScope: NOOP,
    onSwitchEditScopeType: NOOP,
    onChangeEditScopeId: NOOP,
    onSaveScope: NOOP,
    onRequestRemove: NOOP,
    onCancelRemove: NOOP,
    onConfirmRemove: NOOP,
    onToggleWipeTenantData: NOOP,
    ...overrides,
  };
}

describe('Wave 8E: TeamMemberRow pure render functions & test anchor parity', () => {
  it('renders self-hosted notice with expected testid and action button', () => {
    const html = renderToStaticMarkup(renderSelfHostedNotice(pickZh, NOOP));
    expect(html).toContain('data-testid="team-members-selfhosted-notice"');
    expect(html).toContain('查看本机 AI 员工班底');
  });

  it('hides scope edit button for isolated tenant and shows irreversible wipe warning when checked', () => {
    const html = renderToStaticMarkup(
      renderTeamMemberRow(
        makeArgs({
          member: ISOLATED_MEMBER,
          editingMemberId: ISOLATED_MEMBER.id,
          confirmRemoveId: ISOLATED_MEMBER.id,
          wipeTenantData: true,
        }),
      ),
    );

    expect(html).toContain('data-testid="team-member-row-mem_iso"');
    expect(html).toContain('data-testid="member-mode-badge-mem_iso"');
    expect(html).toContain('独立隔离区 · 零知情');
    expect(html).not.toContain('data-testid="member-edit-scope-btn-mem_iso"');
    expect(html).not.toContain('data-testid="member-scope-editor-mem_iso"');
    expect(html).toContain('data-testid="member-confirm-remove-btn-mem_iso"');
    expect(html).toContain('data-testid="member-confirm-remove-panel-mem_iso"');
    expect(html).toContain('data-testid="member-wipe-tenant-checkbox-mem_iso"');
    expect(html).toContain('data-testid="member-wipe-warning-mem_iso"');
    expect(html).toContain('不可逆警示');
  });

  it('renders shared-scope member with scope editor controls and all action testids', () => {
    const html = renderToStaticMarkup(
      renderTeamMemberRow(
        makeArgs({
          member: SHARED_MEMBER,
          editingMemberId: SHARED_MEMBER.id,
          editScopeType: 'group',
          editScopeId: 'g_core',
        }),
      ),
    );

    expect(html).toContain('data-testid="team-member-row-mem_shared"');
    expect(html).toContain('data-testid="member-mode-badge-mem_shared"');
    expect(html).toContain('共享空间 · Alpha 空间');
    expect(html).toContain('data-testid="member-edit-scope-btn-mem_shared"');
    expect(html).toContain('data-testid="member-remove-btn-mem_shared"');
    expect(html).toContain('data-testid="member-scope-editor-mem_shared"');
    expect(html).toContain('data-testid="edit-scope-type-workspace-mem_shared"');
    expect(html).toContain('data-testid="edit-scope-type-group-mem_shared"');
    expect(html).toContain('data-testid="member-scope-select-mem_shared"');
    expect(html).toContain('data-testid="member-save-scope-btn-mem_shared"');
    expect(html).toContain('核心研发群');
  });
});
