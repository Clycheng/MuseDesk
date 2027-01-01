import { formatSharedScopeLabel, type TeamInvitePreviewDTO } from './teamApi';

export interface InvitePreviewResponseLike {
  ok: boolean;
  data?: { error?: string; message?: string } | null;
}

export interface AcceptedInviteResponseDataLike {
  sharedHost?: { id?: string } | null;
  hostId?: string;
  membership?: { hostId?: string } | null;
}

export interface InvitePreviewCopy {
  badge: string;
  title: string;
  subtitle: string;
  scopeLabel: string;
  securityNote: string;
}

export function resolveInvitePreviewError(
  invRes: InvitePreviewResponseLike,
  parsed: TeamInvitePreviewDTO | null,
  isZh: boolean,
): string | null {
  const msg = (zh: string, en: string) => (isZh ? zh : en);
  if (!invRes.ok) {
    return invRes.data?.error || invRes.data?.message || msg('邀请链接无效、已撤销或已过期', 'Invite link is invalid or expired');
  }
  if (!parsed || parsed.valid === false) {
    const reasonByStatus =
      parsed?.status === 'revoked'
        ? msg('该邀请链接已被主机拥有者撤销', 'This invite link was revoked by the host owner')
        : parsed?.status === 'expired'
          ? msg('该邀请链接已过期', 'This invite link has expired')
          : parsed?.status === 'exhausted'
            ? msg('该邀请链接名额已用完', 'This invite link has reached its usage limit')
            : msg('该邀请已失效', 'This invite is no longer valid');
    return (typeof invRes.data?.error === 'string' && invRes.data.error) || reasonByStatus;
  }
  return null;
}

export function resolveAcceptedInviteHostId(
  resData: AcceptedInviteResponseDataLike | null | undefined,
  previewHostId?: string,
): string | undefined {
  return resData?.sharedHost?.id || resData?.hostId || resData?.membership?.hostId || previewHostId;
}

export function resolveInvitePreviewCopy(preview: TeamInvitePreviewDTO | null, isZh: boolean): InvitePreviewCopy {
  const msg = (zh: string, en: string) => (isZh ? zh : en);
  const isIsolated = preview?.accessMode === 'isolated_tenant';
  return {
    badge: isIsolated ? msg('独立零知情隔离区邀请', 'Zero-Knowledge Isolated Invite') : msg('团队工作区协作邀请', 'Team Collaboration Invite'),
    title: isIsolated ? msg('独立零知情隔离区', 'Zero-Knowledge Isolated Workspace') : preview?.scopeName || '',
    subtitle: preview?.ownerName
      ? isIsolated
        ? msg(`${preview.ownerName} 邀请你开通独立隔离工作区`, `${preview.ownerName} invited you to an isolated workspace`)
        : msg(`${preview.ownerName} 邀请你加入协作`, `${preview.ownerName} invited you to collaborate`)
      : msg('你收到一份 MuseDesk 团队协作邀请', 'You were invited to collaborate on MuseDesk'),
    scopeLabel: isIsolated
      ? msg('独立零知情隔离区（完全空白工作区）', 'Zero-Knowledge Isolated Tenant')
      : preview
        ? formatSharedScopeLabel(preview, isZh)
        : '',
    securityNote: isIsolated
      ? msg(
          '你将拥有完全独立的数据库、工作区与 AI 员工班底：与主机拥有者及其他成员数据互不可见，可自由建空间、雇员工与建群。',
          'You get a fully isolated blank workspace and private DB. Data is mutually invisible between you and the host owner.',
        )
      : msg(
          '仅开放授权范围内的群聊与文档，对话额度计入主机 Owner，无需额外付费。',
          'Scoped strictly to authorized chats & docs. Quota is covered by the host owner.',
        ),
  };
}
