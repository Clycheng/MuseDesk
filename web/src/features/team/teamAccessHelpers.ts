import type { ApiHostDTO } from '@/lib/api';
import type { ChatMessage, Host, SharedHostScope, TeamAccessMode, TeamScopeType } from '@/types/musedesk';
import type { TeamInviteDTO, TeamInvitePreviewDTO } from './teamApi';

export function normalizeTeamAccessMode(raw: unknown): TeamAccessMode {
  return raw === 'isolated_tenant' ? 'isolated_tenant' : 'shared_scope';
}

export function isNonOwnerHost(host: Pick<Host, 'accessRole'> | null | undefined): boolean {
  return host?.accessRole === 'member';
}

export function isIsolatedTenantHost(host: Pick<Host, 'accessRole' | 'accessMode'> | null | undefined): boolean {
  return host?.accessRole === 'member' && host?.accessMode === 'isolated_tenant';
}

export function isSharedScopeMemberHost(host: Pick<Host, 'accessRole' | 'accessMode'> | null | undefined): boolean {
  return host?.accessRole === 'member' && host?.accessMode !== 'isolated_tenant';
}

export const isSharedMemberHost = isSharedScopeMemberHost;

function normalizeSharedScope(raw: unknown): SharedHostScope | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.scopeType === 'string' ? obj.scopeType : typeof obj.type === 'string' ? obj.type : '';
  const scopeType: TeamScopeType = rawType === 'group' ? 'group' : 'workspace';
  const scopeId = String(obj.scopeId ?? obj.id ?? '').trim();
  const scopeName = String(obj.scopeName ?? obj.name ?? scopeId).trim();
  if (!scopeId && !scopeName) return undefined;
  return { scopeType, scopeId, scopeName };
}

export function flattenApiHostsResponse(data?: {
  hosts?: ApiHostDTO[];
  sharedHosts?: ApiHostDTO[];
}): ApiHostDTO[] {
  const seen = new Set<string>();
  const out: ApiHostDTO[] = [];
  const pushHost = (raw: ApiHostDTO, defaultRole: 'owner' | 'member') => {
    if (!raw?.id || seen.has(raw.id)) return;
    seen.add(raw.id);
    const accessRole = raw.accessRole === 'member' || defaultRole === 'member' ? 'member' : 'owner';
    const rawRec = raw as unknown as Record<string, unknown>;
    const sharedScope = normalizeSharedScope(rawRec.sharedScope);
    const accessMode: TeamAccessMode | undefined =
      accessRole === 'member'
        ? rawRec.accessMode === 'isolated_tenant' || rawRec.isIsolatedTenant === true
          ? 'isolated_tenant'
          : 'shared_scope'
        : undefined;
    const tenantId = typeof rawRec.tenantId === 'string' && rawRec.tenantId.trim() ? rawRec.tenantId.trim() : undefined;
    const ownerName =
      typeof rawRec.ownerName === 'string' && rawRec.ownerName.trim()
        ? rawRec.ownerName
        : typeof rawRec.ownerDisplayName === 'string' && rawRec.ownerDisplayName.trim()
          ? rawRec.ownerDisplayName
          : undefined;
    out.push({
      ...raw,
      accessRole,
      ...(accessMode ? { accessMode } : {}),
      ...(tenantId ? { tenantId } : {}),
      ...(sharedScope ? { sharedScope } : {}),
      ...(ownerName ? { ownerName } : {}),
    });
  };
  if (Array.isArray(data?.hosts)) {
    for (const h of data.hosts) pushHost(h, 'owner');
  }
  if (Array.isArray(data?.sharedHosts)) {
    for (const sh of data.sharedHosts) pushHost(sh, 'member');
  }
  return out;
}

export function formatSharedScopeLabel(scope?: SharedHostScope, isZh = true): string {
  if (!scope) return isZh ? '共享协作' : 'Shared';
  const kind =
    scope.scopeType === 'group'
      ? isZh
        ? '共享群聊'
        : 'Shared Group'
      : isZh
        ? '共享工作区'
        : 'Shared Workspace';
  return scope.scopeName ? `${kind} · ${scope.scopeName}` : kind;
}

export function formatSenderIdentityBadge(
  msg: Pick<ChatMessage, 'senderRole' | 'senderName'>,
  isZh = true,
): { label: string; isMember: boolean } | null {
  if (msg.senderRole === 'member') {
    const name = msg.senderName?.trim();
    return {
      label: name ? `${isZh ? '团队成员' : 'Member'} · ${name}` : isZh ? '团队成员' : 'Member',
      isMember: true,
    };
  }
  if (msg.senderRole === 'owner') {
    const name = msg.senderName?.trim();
    return {
      label: name ? `Owner · ${name}` : 'Owner',
      isMember: false,
    };
  }
  return null;
}

export function buildInviteShareUrl(token: string, origin?: string): string {
  const clean = token.trim();
  const base = origin || (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}/invite/${encodeURIComponent(clean)}`;
}

export function filterActiveTeamInvites(invites: TeamInviteDTO[]): TeamInviteDTO[] {
  return invites.filter((inv) => {
    const status = typeof inv.status === 'string' ? inv.status.trim().toLowerCase() : '';
    if (status) return status === 'active';
    return !inv.revokedAt;
  });
}

export function normalizeInvitePreview(raw: Record<string, unknown>): TeamInvitePreviewDTO | null {
  const src = raw.invite && typeof raw.invite === 'object' ? (raw.invite as Record<string, unknown>) : raw;
  const accessMode = normalizeTeamAccessMode(src.accessMode ?? raw.accessMode);
  const tenantId =
    typeof src.tenantId === 'string' && src.tenantId.trim()
      ? src.tenantId.trim()
      : typeof raw.tenantId === 'string' && raw.tenantId.trim()
        ? raw.tenantId.trim()
        : undefined;
  const scopeType: TeamScopeType = src.scopeType === 'group' ? 'group' : 'workspace';
  const scopeId = String(src.scopeId || '').trim();
  const scopeName = String(src.scopeName || scopeId || '').trim();
  if (accessMode !== 'isolated_tenant' && !scopeId && !scopeName) return null;
  const rawStatus =
    typeof src.status === 'string'
      ? src.status.trim().toLowerCase()
      : typeof raw.status === 'string'
        ? raw.status.trim().toLowerCase()
        : undefined;
  const statusValid = !rawStatus || rawStatus === 'active';
  return {
    valid: raw.valid !== false && src.valid !== false && statusValid,
    status: rawStatus,
    accessMode,
    ...(tenantId ? { tenantId } : {}),
    hostId: typeof src.hostId === 'string' ? src.hostId : undefined,
    hostName: typeof src.hostName === 'string' ? src.hostName : typeof raw.hostName === 'string' ? raw.hostName : undefined,
    ownerName:
      typeof src.ownerName === 'string'
        ? src.ownerName
        : typeof src.ownerDisplayName === 'string'
          ? src.ownerDisplayName
          : typeof raw.ownerName === 'string'
            ? raw.ownerName
            : typeof raw.ownerDisplayName === 'string'
              ? raw.ownerDisplayName
              : undefined,
    scopeType,
    scopeId,
    scopeName,
    expiresAt: (src.expiresAt as string | number | undefined) ?? (raw.expiresAt as string | number | undefined),
    maxUses: typeof src.maxUses === 'number' ? src.maxUses : undefined,
    usedCount: typeof src.usedCount === 'number' ? src.usedCount : undefined,
    remainingUses: typeof src.remainingUses === 'number' ? src.remainingUses : typeof raw.remainingUses === 'number' ? raw.remainingUses : undefined,
  };
}
