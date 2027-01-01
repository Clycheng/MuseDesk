import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import type { SessionIdentity } from '@musedesk/core';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { AccessGateModal } from '@/plugins/edition';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { InviteAcceptPreviewCard } from './InviteAcceptPreviewCard';
import { resolveAcceptedInviteHostId, resolveInvitePreviewCopy, resolveInvitePreviewError } from './inviteAcceptHelpers';
import { normalizeInvitePreview, teamApi, type TeamInvitePreviewDTO } from './teamApi';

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
        const [invRes, session] = await Promise.all([teamApi.previewInvite(token), api.checkSession().catch(() => null)]);
        if (!active) return;
        setIdentity(session);
        const parsed = invRes.ok ? normalizeInvitePreview(invRes.data) : null;
        const previewError = resolveInvitePreviewError(invRes, parsed, isZhLocale);
        if (previewError) {
          setError(previewError);
          setPreview(null);
        } else {
          setPreview(parsed);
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
    await useWorkspaceStore.getState().syncServer(resolveAcceptedInviteHostId(res.data, preview?.hostId) || undefined);
    navigate('/app', { replace: true });
  }, [token, preview?.hostId, navigate, pick]);

  const handleAuthSuccess = async (nextIdentity: SessionIdentity) => {
    setIdentity(nextIdentity);
    setShowAuth(false);
    await handleAccept();
  };

  const copy = resolveInvitePreviewCopy(preview, isZh);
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
            {copy.badge}
          </div>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-[var(--ink-2)]">{pick('正在核验邀请链接…', 'Verifying invite link…')}</div>
        ) : error && !preview ? (
          <div className="mt-6 space-y-4 text-center">
            <p className="rounded-2xl bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-300">{error}</p>
            <Link
              to="/app"
              className="inline-flex h-10 items-center justify-center rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
            >
              {pick('返回工作台', 'Back to Workspace')}
            </Link>
          </div>
        ) : preview ? (
          InviteAcceptPreviewCard({
            preview,
            copy,
            error,
            accepted,
            identity,
            accepting,
            pick,
            onAccept: () => void handleAccept(),
            onOpenAuth: () => setShowAuth(true),
          })
        ) : null}
      </div>
      {showAuth && <AccessGateModal defaultMode="login" onSuccess={handleAuthSuccess} />}
    </div>
  );
}
