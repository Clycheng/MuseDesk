import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ShieldCheck, Users } from 'lucide-react';
import type { SessionIdentity } from '@musedesk/core';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { AccessGateModal } from '@/plugins/edition';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import {
  formatSharedScopeLabel,
  normalizeInvitePreview,
  teamApi,
  type TeamInvitePreviewDTO,
} from './teamApi';

export function InviteAcceptPage() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { pick, locale } = useT();
  const isZh = locale !== 'en';

  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<TeamInvitePreviewDTO | null>(null);
  const [identity, setIdentity] = useState<SessionIdentity | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const isZhLocale = locale !== 'en';
    const msg = (zh: string, en: string) => (isZhLocale ? zh : en);
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [invRes, session] = await Promise.all([
          teamApi.previewInvite(token),
          api.checkSession().catch(() => null),
        ]);
        if (!active) return;
        setIdentity(session);
        if (!invRes.ok) {
          setError(
            invRes.data?.error ||
              invRes.data?.message ||
              msg('邀请链接无效、已撤销或已过期', 'Invite link is invalid or expired'),
          );
          setPreview(null);
        } else {
          const parsed = normalizeInvitePreview(invRes.data);
          if (!parsed || parsed.valid === false) {
            const reasonByStatus =
              parsed?.status === 'revoked'
                ? msg('该邀请链接已被主机拥有者撤销', 'This invite link was revoked by the host owner')
                : parsed?.status === 'expired'
                  ? msg('该邀请链接已过期', 'This invite link has expired')
                  : parsed?.status === 'exhausted'
                    ? msg('该邀请链接名额已用完', 'This invite link has reached its usage limit')
                    : msg('该邀请已失效', 'This invite is no longer valid');
            setError(
              (typeof invRes.data?.error === 'string' && invRes.data.error) || reasonByStatus,
            );
            setPreview(null);
          } else {
            setPreview(parsed);
          }
        }
      } catch {
        if (!active) return;
        setPreview(null);
        setError(msg('网络异常，无法核验邀请链接，请刷新重试', 'Network error while verifying invite link. Please retry.'));
      } finally {
        if (active) setLoading(false);
      }
    };
    if (token.trim()) {
      void load();
    } else {
      setLoading(false);
      setError(msg('缺少邀请令牌', 'Missing invite token'));
    }
    return () => {
      active = false;
    };
  }, [token, locale]);

  const handleAccept = useCallback(async () => {
    if (!token.trim()) return;
    setAccepting(true);
    setError(null);
    const res = await teamApi.acceptInvite(token);
    setAccepting(false);
    if (!res.ok) {
      if (res.status === 401) {
        setShowAuth(true);
        return;
      }
      setError(res.data?.error || res.data?.message || pick('接受邀请失败，请重试', 'Failed to accept invite'));
      return;
    }
    setAccepted(true);
    const hostId =
      res.data.sharedHost?.id || res.data.hostId || res.data.membership?.hostId || preview?.hostId;
    await useWorkspaceStore.getState().syncServer(hostId || undefined);
    navigate('/app', { replace: true });
  }, [token, preview?.hostId, navigate, pick]);

  const handleAuthSuccess = async (nextIdentity: SessionIdentity) => {
    setIdentity(nextIdentity);
    setShowAuth(false);
    await handleAccept();
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-5">
      <div
        data-testid="invite-accept-card"
        className="w-full max-w-[440px] rounded-[28px] border border-[var(--sep)] bg-[var(--surface-solid)] p-7 shadow-[0_28px_70px_-20px_rgba(0,0,0,0.22)]"
      >
        <div className="flex flex-col items-center text-center">
          <img src="/logo.svg" alt="MuseDesk" width={56} height={56} className="rounded-2xl shadow-sm" />
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
            <Users size={13} />
            {preview?.accessMode === 'isolated_tenant'
              ? pick('独立零知情隔离区邀请', 'Zero-Knowledge Isolated Invite')
              : pick('团队工作区协作邀请', 'Team Collaboration Invite')}
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-[var(--ink-2)]">
            {pick('正在核验邀请链接…', 'Verifying invite link…')}
          </div>
        ) : error && !preview ? (
          <div className="mt-6 space-y-4 text-center">
            <p className="rounded-2xl bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-300">
              {error}
            </p>
            <Link
              to="/app"
              className="inline-flex h-10 items-center justify-center rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
            >
              {pick('返回工作台', 'Back to Workspace')}
            </Link>
          </div>
        ) : preview ? (
          <div className="mt-5 space-y-4">
            <div className="text-center">
              <h1 className="text-xl font-bold text-[var(--ink)]">
                {preview.accessMode === 'isolated_tenant'
                  ? pick('独立零知情隔离区', 'Zero-Knowledge Isolated Workspace')
                  : preview.scopeName}
              </h1>
              <p className="mt-1 text-sm text-[var(--ink-2)]">
                {preview.ownerName
                  ? preview.accessMode === 'isolated_tenant'
                    ? pick(`${preview.ownerName} 邀请你开通独立隔离工作区`, `${preview.ownerName} invited you to an isolated workspace`)
                    : pick(`${preview.ownerName} 邀请你加入协作`, `${preview.ownerName} invited you to collaborate`)
                  : pick('你收到一份 MuseDesk 团队协作邀请', 'You were invited to collaborate on MuseDesk')}
              </p>
            </div>

            <div className="space-y-2 rounded-2xl bg-[var(--fill-2)]/70 p-4 text-xs text-[var(--ink-2)]">
              <div className="flex items-center justify-between">
                <span>{pick('授权模式', 'Access Mode')}</span>
                <span className="font-semibold text-[var(--ink)]" data-testid="invite-preview-scope-label">
                  {preview.accessMode === 'isolated_tenant'
                    ? pick('独立零知情隔离区（完全空白工作区）', 'Zero-Knowledge Isolated Tenant')
                    : formatSharedScopeLabel(preview, isZh)}
                </span>
              </div>
              {preview.hostName && (
                <div className="flex items-center justify-between">
                  <span>{pick('所属主机', 'Host')}</span>
                  <span className="font-semibold text-[var(--ink)]">{preview.hostName}</span>
                </div>
              )}
              <div className="flex items-start gap-1.5 pt-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                <ShieldCheck size={14} className="mt-0.5 shrink-0" />
                <span>
                  {preview.accessMode === 'isolated_tenant'
                    ? pick(
                        '你将拥有完全独立的数据库、工作区与 AI 员工班底：与主机拥有者及其他成员数据互不可见，可自由建空间、雇员工与建群。',
                        'You get a fully isolated blank workspace and private DB. Data is mutually invisible between you and the host owner.',
                      )
                    : pick(
                        '仅开放授权范围内的群聊与文档，对话额度计入主机 Owner，无需额外付费。',
                        'Scoped strictly to authorized chats & docs. Quota is covered by the host owner.',
                      )}
                </span>
              </div>
            </div>

            {error && (
              <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300">
                {error}
              </p>
            )}

            {accepted ? (
              <div className="flex items-center justify-center gap-2 py-2 text-sm font-semibold text-emerald-600">
                <CheckCircle2 size={16} />
                {pick('已加入协作，正在进入工作台…', 'Joined! Opening workspace…')}
              </div>
            ) : identity ? (
              <button
                type="button"
                data-testid="accept-invite-btn"
                disabled={accepting}
                onClick={() => void handleAccept()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
              >
                <span>{accepting ? pick('加入中…', 'Joining…') : pick('接受邀请并进入协作', 'Accept & Open Workspace')}</span>
                <ArrowRight size={15} />
              </button>
            ) : (
              <button
                type="button"
                data-testid="invite-login-btn"
                onClick={() => setShowAuth(true)}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <span>{pick('登录 / 注册并加入协作', 'Sign in to Join')}</span>
                <ArrowRight size={15} />
              </button>
            )}

            <div className="text-center text-xs text-[var(--ink-3)]">
              <Link to="/" className="hover:text-[var(--accent)]">
                {pick('返回首页', 'Home')}
              </Link>
            </div>
          </div>
        ) : null}
      </div>

      {showAuth && <AccessGateModal defaultMode="login" onSuccess={handleAuthSuccess} />}
    </div>
  );
}
