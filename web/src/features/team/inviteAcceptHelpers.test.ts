import { describe, expect, it } from 'vitest';
import {
  resolveAcceptedInviteHostId,
  resolveInvitePreviewCopy,
  resolveInvitePreviewError,
} from './inviteAcceptHelpers';
import type { TeamInvitePreviewDTO } from './teamApi';

const BASE_PREVIEW: TeamInvitePreviewDTO = {
  valid: true,
  hostId: 'hst_1',
  hostName: 'MacBook-Pro',
  ownerName: 'cxltop',
  scopeType: 'workspace',
  scopeId: 'ws_1',
  scopeName: '通用空间',
  status: 'active',
};

describe('inviteAcceptHelpers', () => {
  it('resolves HTTP errors and status-specific invalid invite reasons in zh/en', () => {
    expect(resolveInvitePreviewError({ ok: false, data: { error: 'backend err' } }, null, true)).toBe('backend err');
    expect(resolveInvitePreviewError({ ok: false, data: { message: 'msg err' } }, null, false)).toBe('msg err');
    expect(resolveInvitePreviewError({ ok: false }, null, true)).toContain('邀请链接无效');
    expect(resolveInvitePreviewError({ ok: false }, null, false)).toBe('Invite link is invalid or expired');

    const revoked: TeamInvitePreviewDTO = { ...BASE_PREVIEW, valid: false, status: 'revoked' };
    const expired: TeamInvitePreviewDTO = { ...BASE_PREVIEW, valid: false, status: 'expired' };
    const exhausted: TeamInvitePreviewDTO = { ...BASE_PREVIEW, valid: false, status: 'exhausted' };

    expect(resolveInvitePreviewError({ ok: true }, revoked, true)).toContain('撤销');
    expect(resolveInvitePreviewError({ ok: true }, revoked, false)).toContain('revoked');
    expect(resolveInvitePreviewError({ ok: true }, expired, true)).toContain('已过期');
    expect(resolveInvitePreviewError({ ok: true }, exhausted, false)).toContain('usage limit');
    expect(resolveInvitePreviewError({ ok: true }, null, true)).toBe('该邀请已失效');
    expect(resolveInvitePreviewError({ ok: true, data: { error: 'custom_reason' } }, expired, true)).toBe(
      'custom_reason',
    );
    expect(resolveInvitePreviewError({ ok: true }, BASE_PREVIEW, true)).toBeNull();
  });

  it('resolves accepted invite hostId with 4-tier fallback order', () => {
    expect(
      resolveAcceptedInviteHostId(
        { sharedHost: { id: 'h_shared' }, hostId: 'h_top', membership: { hostId: 'h_mem' } },
        'h_preview',
      ),
    ).toBe('h_shared');
    expect(resolveAcceptedInviteHostId({ hostId: 'h_top', membership: { hostId: 'h_mem' } }, 'h_preview')).toBe(
      'h_top',
    );
    expect(resolveAcceptedInviteHostId({ membership: { hostId: 'h_mem' } }, 'h_preview')).toBe('h_mem');
    expect(resolveAcceptedInviteHostId({}, 'h_preview')).toBe('h_preview');
    expect(resolveAcceptedInviteHostId(undefined, undefined)).toBeUndefined();
  });

  it('builds localized preview copy for team collaboration and isolated_tenant invites', () => {
    const teamZh = resolveInvitePreviewCopy(BASE_PREVIEW, true);
    expect(teamZh.badge).toBe('团队工作区协作邀请');
    expect(teamZh.title).toBe('通用空间');
    expect(teamZh.subtitle).toBe('cxltop 邀请你加入协作');
    expect(teamZh.scopeLabel).toContain('通用空间');
    expect(teamZh.securityNote).toContain('Owner');

    const teamNoOwnerEn = resolveInvitePreviewCopy({ ...BASE_PREVIEW, ownerName: '' }, false);
    expect(teamNoOwnerEn.badge).toBe('Team Collaboration Invite');
    expect(teamNoOwnerEn.subtitle).toBe('You were invited to collaborate on MuseDesk');

    const isoZh = resolveInvitePreviewCopy({ ...BASE_PREVIEW, accessMode: 'isolated_tenant' }, true);
    expect(isoZh.badge).toBe('独立零知情隔离区邀请');
    expect(isoZh.title).toBe('独立零知情隔离区');
    expect(isoZh.subtitle).toBe('cxltop 邀请你开通独立隔离工作区');
    expect(isoZh.scopeLabel).toContain('完全空白工作区');
    expect(isoZh.securityNote).toContain('互不可见');

    const isoEn = resolveInvitePreviewCopy({ ...BASE_PREVIEW, accessMode: 'isolated_tenant' }, false);
    expect(isoEn.badge).toBe('Zero-Knowledge Isolated Invite');
    expect(isoEn.title).toBe('Zero-Knowledge Isolated Workspace');
    expect(isoEn.subtitle).toBe('cxltop invited you to an isolated workspace');
    expect(isoEn.scopeLabel).toBe('Zero-Knowledge Isolated Tenant');

    const emptyCopy = resolveInvitePreviewCopy(null, true);
    expect(emptyCopy.badge).toBe('团队工作区协作邀请');
    expect(emptyCopy.title).toBe('');
    expect(emptyCopy.scopeLabel).toBe('');
  });
});
