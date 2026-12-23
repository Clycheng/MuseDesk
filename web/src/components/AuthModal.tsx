import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { api } from '@/lib/api';
import { APPLE_SPRING } from '@/lib/constants';
import type { User } from '@/types/musedesk';

interface AuthModalProps {
  defaultMode: 'login' | 'register';
  onSuccess: (user: User) => Promise<void>;
}

export function AuthModal({ defaultMode, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(defaultMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || password.length < 8) {
      setError('请输入有效邮箱和至少 8 位密码');
      return;
    }
    setBusy(true);
    setError('');
    const res =
      mode === 'register'
        ? await api.register(email.trim(), password, displayName.trim())
        : await api.login(email.trim(), password);
    setBusy(false);
    if (!res.ok || !res.data.user) {
      setError(res.data.message || '操作失败，请检查邮箱或密码');
      return;
    }
    await onSuccess(res.data.user);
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
          <h1 className="mt-3.5 text-[22px] font-bold tracking-tight">
            {mode === 'register' ? '注册 MuseDesk 账号' : '登录 MuseDesk'}
          </h1>
          <p className="mt-1.5 max-w-[34ch] text-sm text-[var(--ink-2)]">
            {mode === 'register'
              ? '注册后将进入干净的工作台，并引导你 3 步接入第一台电脑。'
              : '登录后即可管理你的远程主机、Agent 与全局技能。'}
          </p>
        </div>

        <div className="mt-5 space-y-3.5">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
                昵称（可选）
              </label>
              <input
                id="auth-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如：lucno"
                className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none transition focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
              邮箱
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none transition focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="auth-pass" className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
              密码（至少 8 位）
            </label>
            <input
              id="auth-pass"
              type="password"
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none transition focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
        </div>

        {error && <p className="mt-3 text-xs font-medium text-red-500">{error}</p>}

        <div className="mt-6 flex gap-2.5">
          <button
            type="button"
            onClick={() => {
              setMode((m) => (m === 'login' ? 'register' : 'login'));
              setError('');
            }}
            className="h-11 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold transition hover:bg-[var(--fill-strong)] active:scale-95"
          >
            {mode === 'register' ? '已有账号去登录' : '注册新账号'}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="h-11 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110 active:scale-95 disabled:opacity-60"
          >
            {busy ? '连接中…' : mode === 'register' ? '注册并进入' : '登录'}
          </button>
        </div>

        <div className="mt-5 flex items-center justify-center gap-3 text-xs text-[var(--ink-2)]">
          <Link to="/" className="hover:text-[var(--accent)]">
            返回官网
          </Link>
          <span>·</span>
          <Link to="/demo" className="hover:text-[var(--accent)]">
            先体验交互演示
          </Link>
        </div>
      </motion.form>
    </div>
  );
}
