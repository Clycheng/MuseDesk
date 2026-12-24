import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { APPLE_SPRING, fmtCountdown } from '@/lib/constants';
import type { PairCodeResponse, User } from '@/types/musedesk';

interface OnboardingGuideProps {
  user: User;
  onHostDetected: () => Promise<void>;
}

export function OnboardingGuide({ user, onHostDetected }: OnboardingGuideProps) {
  const [pair, setPair] = useState<PairCodeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState('10:00');

  const fetchPairCode = useCallback(async () => {
    setLoading(true);
    setError('');
    const r = await api.createPairCode();
    setLoading(false);
    if (!r.ok || !r.data.code) {
      setError(r.data.message || '获取配对码失败，请点击重试');
      return;
    }
    setPair(r.data);
    setCountdown(fmtCountdown(r.data.expiresAt));
  }, []);

  useEffect(() => {
    void fetchPairCode();
  }, [fetchPairCode]);

  useEffect(() => {
    if (!pair) return;
    let ticks = 0;
    let polling = false;
    const id = window.setInterval(async () => {
      ticks += 1;
      setCountdown(fmtCountdown(pair.expiresAt));
      if (ticks % 2 === 0 && !polling) {
        polling = true;
        try {
          const hs = await api.listHosts();
          if (hs.ok && Array.isArray(hs.data.hosts) && hs.data.hosts.length > 0) {
            window.clearInterval(id);
            await onHostDetected();
          }
        } finally {
          polling = false;
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [pair, onHostDetected]);

  const handleCopy = () => {
    if (!pair) return;
    navigator.clipboard?.writeText(pair.command).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={APPLE_SPRING}
      className="mx-auto flex w-full max-w-[680px] flex-col gap-4.5 pt-4"
    >
      <div className="flex flex-col items-center gap-2 pb-1 text-center">
        <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
          新账号引导 · 0 预设脏数据
        </span>
        <h1 className="text-[clamp(24px,3.2vw,32px)] font-bold tracking-tight">
          欢迎，{user.displayName || user.email}
        </h1>
        <p className="max-w-[48ch] text-[15px] text-[var(--ink-2)]">
          你的工作台已干净就绪。只需 3 步把你的电脑接进来，就能在任意浏览器统一指挥 Claude Code、Codex 与Antigravity。
        </p>
      </div>

      {/* Step 1: Live Real Pair Code */}
      <div className="rounded-[26px] border border-[var(--accent)]/35 bg-[var(--surface-solid)] p-6 shadow-[0_24px_54px_-22px_rgba(0,0,0,0.18)]">
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-bold text-white shadow-[0_6px_14px_-6px_var(--accent)]">
            1
          </span>
          <div>
            <h2 className="text-[16.5px] font-bold tracking-tight">在你的电脑上运行一行配对命令</h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              打开 Mac 或 Linux「终端」粘贴运行，自动下载 6MB 单文件客户端并建立加密通道。
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-3 sm:pl-11">
          {loading ? (
            <div className="flex items-center gap-2.5 rounded-2xl bg-[#14161f] px-4 py-3.5 font-mono text-xs text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> 正在生成一次性配对命令…
            </div>
          ) : error ? (
            <div className="flex items-center justify-between rounded-2xl bg-red-500/10 px-4 py-3 text-xs text-red-500">
              <span>{error}</span>
              <button
                type="button"
                onClick={fetchPairCode}
                className="rounded-full bg-[var(--accent)] px-3 py-1 font-semibold text-white"
              >
                重试
              </button>
            </div>
          ) : (
            pair && (
              <>
                <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-3.5 font-mono text-[12.5px] leading-relaxed text-zinc-100 shadow-md">
                  <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                    <span className="text-zinc-500">$ </span>
                    {pair.command}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold transition ${
                      copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                    }`}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
                  <span className="inline-flex items-center gap-2 font-medium text-[var(--accent)]">
                    <Loader2 size={13} className="animate-spin" />
                    正在等待主机上线（每 2 秒自动检测）
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="font-mono">
                      配对码 <b>{pair.code}</b> · {countdown} 后失效
                    </span>
                    <button
                      type="button"
                      onClick={fetchPairCode}
                      className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                    >
                      <RefreshCw size={11} /> 换一个
                    </button>
                  </span>
                </div>
              </>
            )
          )}
          <p className="text-xs text-[var(--ink-2)]">
            仅需 443 端口出站，无需端口映射或 VPN；源代码与三家 AI 登录凭证 100% 留在你本机。
          </p>
        </div>
      </div>

      {/* Step 2 */}
      <div className="rounded-[24px] border border-[var(--sep)] bg-[var(--surface)] p-5 opacity-85">
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-sm font-bold text-[var(--ink-2)]">
            2
          </span>
          <div>
            <h2 className="text-[16px] font-bold">自动识别本机三个终端与真实额度</h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              主机上线后自动探测本机已登录状态，顶部灵动岛实时展示真实余量，无需填任何 API Key。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {['Claude Code', 'OpenAI Codex', 'Antigravity'].map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-2 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--ink-3)]" />
                  {name}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Step 3 */}
      <div className="rounded-[24px] border border-[var(--sep)] bg-[var(--surface)] p-5 opacity-85">
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-sm font-bold text-[var(--ink-2)]">
            3
          </span>
          <div>
            <h2 className="text-[16px] font-bold">创建第一个 Agent，或拉群协同写代码</h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              随时切换底层引擎且继承共享上下文；在左下角「全局技能」装一次 Skill，三个终端同时生效。
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 py-2 text-xs text-[var(--ink-2)]">
        <span>想先看看接好之后的效果？</span>
        <Link to="/demo" className="font-semibold text-[var(--accent)] hover:underline">
          打开交互演示 →
        </Link>
        <span>·</span>
        <Link to="/" className="font-semibold text-[var(--accent)] hover:underline">
          返回官网介绍
        </Link>
      </div>
    </motion.div>
  );
}
