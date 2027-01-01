import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { SessionIdentity } from '@musedesk/core';
import type { InvitePreviewCopy } from './inviteAcceptHelpers';
import type { TeamInvitePreviewDTO } from './teamApi';

export interface InviteAcceptPreviewCardProps {
  preview: TeamInvitePreviewDTO;
  copy: InvitePreviewCopy;
  error: string | null;
  accepted: boolean;
  identity: SessionIdentity | null;
  accepting: boolean;
  pick: (zh: string, en: string) => string;
  onAccept: () => void;
  onOpenAuth: () => void;
}

export function InviteAcceptPreviewCard({
  preview,
  copy,
  error,
  accepted,
  identity,
  accepting,
  pick,
  onAccept,
  onOpenAuth,
}: InviteAcceptPreviewCardProps) {
  return (
    <div className="mt-5 space-y-4">
      <div className="text-center">
        <h1 className="text-xl font-bold text-[var(--ink)]">{copy.title}</h1>
        <p className="mt-1 text-sm text-[var(--ink-2)]">{copy.subtitle}</p>
      </div>

      <div className="space-y-2 rounded-2xl bg-[var(--fill-2)]/70 p-4 text-xs text-[var(--ink-2)]">
        <div className="flex items-center justify-between">
          <span>{pick('授权模式', 'Access Mode')}</span>
          <span className="font-semibold text-[var(--ink)]" data-testid="invite-preview-scope-label">
            {copy.scopeLabel}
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
          <span>{copy.securityNote}</span>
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
          onClick={onAccept}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
        >
          <span>{accepting ? pick('加入中…', 'Joining…') : pick('接受邀请并进入协作', 'Accept & Open Workspace')}</span>
          <ArrowRight size={15} />
        </button>
      ) : (
        <button
          type="button"
          data-testid="invite-login-btn"
          onClick={onOpenAuth}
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
  );
}
