import { describe, expect, it } from 'vitest';
import * as directHelpers from './teamAccessHelpers';
import * as apiModule from './teamApi';

describe('teamAccessHelpers re-export contract & isolation predicates (pure Node)', () => {
  it('re-exports all 11 helper functions from teamApi.ts with identical references', () => {
    expect(apiModule.normalizeTeamAccessMode).toBe(directHelpers.normalizeTeamAccessMode);
    expect(apiModule.isNonOwnerHost).toBe(directHelpers.isNonOwnerHost);
    expect(apiModule.isIsolatedTenantHost).toBe(directHelpers.isIsolatedTenantHost);
    expect(apiModule.isSharedScopeMemberHost).toBe(directHelpers.isSharedScopeMemberHost);
    expect(apiModule.isSharedMemberHost).toBe(directHelpers.isSharedMemberHost);
    expect(apiModule.flattenApiHostsResponse).toBe(directHelpers.flattenApiHostsResponse);
    expect(apiModule.formatSharedScopeLabel).toBe(directHelpers.formatSharedScopeLabel);
    expect(apiModule.formatSenderIdentityBadge).toBe(directHelpers.formatSenderIdentityBadge);
    expect(apiModule.buildInviteShareUrl).toBe(directHelpers.buildInviteShareUrl);
    expect(apiModule.filterActiveTeamInvites).toBe(directHelpers.filterActiveTeamInvites);
    expect(apiModule.normalizeInvitePreview).toBe(directHelpers.normalizeInvitePreview);
  });

  it('enforces isolated_tenant vs shared_scope mutual exclusion and owner guard', () => {
    const owner = { accessRole: 'owner' as const, accessMode: 'isolated_tenant' as const };
    const isolated = { accessRole: 'member' as const, accessMode: 'isolated_tenant' as const };
    const shared = { accessRole: 'member' as const, accessMode: 'shared_scope' as const };

    expect(directHelpers.isNonOwnerHost(owner)).toBe(false);
    expect(directHelpers.isIsolatedTenantHost(owner)).toBe(false);
    expect(directHelpers.isSharedScopeMemberHost(owner)).toBe(false);

    expect(directHelpers.isIsolatedTenantHost(isolated)).toBe(true);
    expect(directHelpers.isSharedScopeMemberHost(isolated)).toBe(false);

    expect(directHelpers.isIsolatedTenantHost(shared)).toBe(false);
    expect(directHelpers.isSharedScopeMemberHost(shared)).toBe(true);
  });

  it('deduplicates hosts, downgrades sharedHosts to member, and validates invite previews', () => {
    const hosts = directHelpers.flattenApiHostsResponse({
      hosts: [{ id: 'h1', name: 'Own', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online' }],
      sharedHosts: [
        { id: 'h1', name: 'Dup', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online', accessRole: 'owner' },
        { id: 'h2', name: 'Shared', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online', accessRole: 'owner', accessMode: 'isolated_tenant' },
      ],
    });
    expect(hosts.map((h) => `${h.id}:${h.accessRole}:${h.accessMode ?? 'none'}`)).toEqual([
      'h1:owner:none',
      'h2:member:isolated_tenant',
    ]);

    const isoOk = directHelpers.normalizeInvitePreview({ accessMode: 'isolated_tenant', status: 'active', tenantId: 't1' });
    expect(isoOk?.valid).toBe(true);
    expect(isoOk?.accessMode).toBe('isolated_tenant');

    expect(directHelpers.normalizeInvitePreview({ accessMode: 'shared_scope', status: 'active' })).toBeNull();

    const revoked = directHelpers.normalizeInvitePreview({
      accessMode: 'shared_scope',
      scopeType: 'workspace',
      scopeId: 'ws1',
      status: 'revoked',
    });
    expect(revoked?.valid).toBe(false);
    expect(revoked?.status).toBe('revoked');
  });
});
