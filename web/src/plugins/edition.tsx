import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { KeyRound } from 'lucide-react';
import { getMuseDeskPlugins, type SessionIdentity } from '@musedesk/core';
import { APPLE_SPRING } from '@/lib/constants';

export const EDITION: 'oss' | 'cloud' = 'oss';

export interface AccessGateProps {
  defaultMode?: 'login' | 'register';
  onSuccess: (identity: SessionIdentity) => Promise<void>;
}

/**
 * Open-Source Self-Hosted Access Gate.
 * Zero user accounts, zero registration, zero billing — just paste the
 * MUSEDESK_ACCESS_TOKEN printed by your self-hosted relay.
 *
 * Commercial deployments (musedesk-cloud) overlay this file at build time
 * to inject proprietary multi-tenant authentication & subscription billing.
 */
export function AccessGateModal({ onSuccess }: AccessGateProps) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) {
      setError('请输入自托管中继终端输出的访问令牌');
      return;
    }
    setBusy(true);
    setError('');
    const auth = getMuseDeskPlugins().auth;
    const res = auth.signInWithToken
      ? await auth.signInWithToken(token.trim())
      : { ok: false, error: '当前版本未启用访问令牌认证' };
    setBusy(false);
    if (!res.ok || !res.identity) {
      setError(res.error || '访问令牌无效，请检查后重试');
      return;
    }
    await onSuccess(res.identity);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-5 backdrop-blur-md">
      <motion.form
        onSubmit={submit}
        initial={{ opacity: 0, y: 24, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={APPLE_SPRING}
        className="w-full max-w-[410px] rounded-[28px] bg-[var(--surface-solid)] p-7 shadow-[0_32px_70px_-16px_rgba(0,0,0,0.28)] ring-1 ring-black/5 dark:ring-white/10"
      >
        <div className="flex flex-col items-center text-center">
          <img
            src="/logo.svg"
            alt="MuseDesk"
            width={64}
            height={64}
            className="rounded-2xl shadow-[0_12px_26px_-10px_rgba(10,132,255,0.55)]"
          />
          <h1 className="mt-3.5 text-[22px] font-bold tracking-tight">连接自托管 MuseDesk</h1>
          <p className="mt-1.5 max-w-[34ch] text-sm text-[var(--ink-2)]">
            开源自托管模式无需注册账号。输入你的 <code className="font-mono text-xs">MUSEDESK_ACCESS_TOKEN</code> 即可进入工作台。
          </p>
        </div>

        <div className="mt-5">
          <label htmlFor="oss-token" className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-2)]">
            <KeyRound size={12} /> 访问令牌（Access Token）
          </label>
          <input
            id="oss-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="粘贴终端打印的访问令牌…"
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-sm outline-none transition focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        {error && <p className="mt-3 text-xs font-medium text-red-500">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="mt-6 h-11 w-full rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110 active:scale-95 disabled:opacity-60"
        >
          {busy ? '验证中…' : '解锁工作台'}
        </button>

        <div className="mt-5 flex items-center justify-center gap-3 text-xs text-[var(--ink-2)]">
          <Link to="/" className="hover:text-[var(--accent)]">
            返回首页
          </Link>
          <span>·</span>
          <Link to="/demo" className="hover:text-[var(--accent)]">
            体验交互演示
          </Link>
        </div>
      </motion.form>
    </div>
  );
}

/**
 * Open-source builds render no paywall, pricing, or commercial overlays.
 * Commercial deployments overlay this module via web-pro/ at build time.
 */
export function BillingSlot(_props: { identity: SessionIdentity | null }) {
  return null;
}

export function LandingExtensionSlot() {
  return null;
}

export function SidebarFooterSlot(_props: { identity: SessionIdentity | null }) {
  return null;
}

export function WorkspaceOverlaySlot(_props: {
  identity: SessionIdentity | null;
  onRefreshIdentity?: () => Promise<void> | void;
}) {
  return null;
}
