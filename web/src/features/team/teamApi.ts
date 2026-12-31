import { type ApiResult, request } from '@/lib/api';
import type { TeamAccessMode, TeamScopeType } from '@/types/musedesk';

export type { TeamAccessMode };
export {
  buildInviteShareUrl,
  filterActiveTeamInvites,
  flattenApiHostsResponse,
  formatSenderIdentityBadge,
  formatSharedScopeLabel,
  isIsolatedTenantHost,
  isNonOwnerHost,
  isSharedMemberHost,
  isSharedScopeMemberHost,
  normalizeInvitePreview,
  normalizeTeamAccessMode,
} from './teamAccessHelpers';

export interface TeamInviteDTO {
  id: string;
  hostId: string;
  accessMode?: TeamAccessMode;
  scopeType: TeamScopeType;
  scopeId: string;
  scopeName: string;
  maxUses: number;
  usedCount: number;
  status?: 'active' | 'revoked' | 'expired' | 'exhausted' | string;
  expiresAt: string | number;
  revokedAt?: string | number | null;
  createdAt?: string | number;
}

export interface TeamMemberDTO {
  id: string;
  hostId: string;
  memberUserId: string;
  memberName?: string;
  memberDisplayName?: string;
  memberEmail?: string;
  accessMode?: TeamAccessMode;
  tenantId?: string;
  scopeType: TeamScopeType;
  scopeId: string;
  scopeName?: string;
  role: 'member';
  status: 'active' | 'revoked';
  createdAt?: string | number;
}

export interface TeamAccessResponse {
  invites: TeamInviteDTO[];
  members: TeamMemberDTO[];
  maxMembers?: number;
}

export interface CreateTeamInviteInput {
  hostId: string;
  accessMode?: TeamAccessMode;
  scopeType?: TeamScopeType;
  scopeId?: string;
  scopeName?: string;
  expiresInHours?: number;
  maxUses?: number;
}

export interface CreateTeamInviteResponse {
  invite?: TeamInviteDTO;
  token?: string;
  inviteUrl?: string;
}

export interface TeamInvitePreviewDTO {
  valid?: boolean;
  status?: 'active' | 'revoked' | 'expired' | 'exhausted' | string;
  hostId?: string;
  hostName?: string;
  ownerName?: string;
  accessMode?: TeamAccessMode;
  tenantId?: string;
  scopeType: TeamScopeType;
  scopeId: string;
  scopeName: string;
  expiresAt?: string | number;
  maxUses?: number;
  usedCount?: number;
  remainingUses?: number;
  error?: string;
}

export interface AcceptTeamInviteResponse {
  ok?: boolean;
  hostId?: string;
  accessMode?: TeamAccessMode;
  tenantId?: string;
  scopeType?: TeamScopeType;
  scopeId?: string;
  scopeName?: string;
  membership?: TeamMemberDTO;
  sharedHost?: { id?: string; name?: string };
  error?: string;
}

export interface UpdateTeamMemberScopeInput {
  scopeType: TeamScopeType;
  scopeId: string;
  scopeName: string;
}

export interface UpdateTeamMemberScopeResponse {
  ok: boolean;
  member?: TeamMemberDTO;
  disconnected?: number;
}

export const teamApi = {
  createInvite: (input: CreateTeamInviteInput): Promise<ApiResult<CreateTeamInviteResponse>> =>
    request<CreateTeamInviteResponse>('/api/team/invites', { method: 'POST', body: JSON.stringify(input) }),

  listAccess: (hostId: string): Promise<ApiResult<TeamAccessResponse>> =>
    request<TeamAccessResponse>(`/api/team/access?hostId=${encodeURIComponent(hostId)}`),

  revokeInvite: (inviteId: string): Promise<ApiResult<{ ok: boolean }>> =>
    request<{ ok: boolean }>(`/api/team/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' }),

  removeMember: (memberId: string, opts?: { wipeTenantData?: boolean }): Promise<ApiResult<{ ok: boolean }>> => {
    const qs = opts?.wipeTenantData ? '?wipeTenantData=true' : '';
    return request<{ ok: boolean }>(`/api/team/members/${encodeURIComponent(memberId)}${qs}`, { method: 'DELETE' });
  },

  updateMemberScope: (
    membershipId: string,
    input: UpdateTeamMemberScopeInput,
  ): Promise<ApiResult<UpdateTeamMemberScopeResponse>> =>
    request<UpdateTeamMemberScopeResponse>(`/api/team/members/${encodeURIComponent(membershipId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  previewInvite: (token: string): Promise<ApiResult<Record<string, unknown>>> =>
    request<Record<string, unknown>>(`/api/team/invites/${encodeURIComponent(token.trim())}`),

  acceptInvite: (token: string): Promise<ApiResult<AcceptTeamInviteResponse>> =>
    request<AcceptTeamInviteResponse>(`/api/team/invites/${encodeURIComponent(token.trim())}/accept`, {
      method: 'POST',
      body: '{}',
    }),
};

export const updateTeamMemberScope = teamApi.updateMemberScope;

export function isTeamAccessUnsupported(res: { status?: number; data?: { error?: string } }): boolean {
  return res.status === 404 || res.status === 405 || res.status === 501 || res.data?.error === 'not_implemented';
}

export function formatTeamApiError(
  res: { status?: number; data?: { error?: string; message?: string } },
  isZh = true,
): string {
  const code = (res.data?.error || '').trim().toLowerCase();
  if (code === 'isolated_tenant_immutable') return isZh ? '独立零知情隔离区成员不支持调整共享范围' : 'Isolated tenant members cannot change shared scope';
  if (code === 'tenant_quota_exceeded') return isZh ? '独立隔离区额度或配额已达上限，请联系主机拥有者' : 'Isolated tenant quota exceeded. Contact the host owner.';
  if (res.status === 403 || code === 'forbidden') return isZh ? '仅主机拥有者可执行此协作管理操作' : 'Only the host owner can manage team access';
  if (res.status === 404 || code === 'not_found' || code === 'membership_not_found') return isZh ? '该协作成员记录不存在或已被移出' : 'Collaborator record not found or already removed';
  if (res.status === 409 || code === 'duplicate_scope' || code === 'scope_conflict') return isZh ? '该成员已拥有此空间或群聊的活跃授权，无需重复分配' : 'Member already has active access to this scope';
  if (res.status === 400 || code === 'invalid_scope') return isZh ? '授权范围不合法，请选择具体的空间或群聊' : 'Invalid scope: select a concrete workspace or group';
  return res.data?.message || res.data?.error || (isZh ? '协作操作失败，请稍后重试' : 'Team operation failed');
}
