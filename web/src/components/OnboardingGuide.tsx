import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Check, Copy, Loader2, RefreshCw, ShieldCheck, Terminal } from 'lucide-react';
import { api } from '@/lib/api';
import { APPLE_SPRING, fmtCountdown } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { detectDefaultInstallPlatform, resolveInstallCommand, type InstallPlatform } from '@/lib/installPlatform';
import type { UIMode } from '@/lib/uiMode';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import type { PairCodeResponse, User } from '@/types/musedesk';

interface OnboardingGuideProps {
  user: User;
  uiMode?: UIMode;
  onHostDetected: () => Promise<void>;
}

export function OnboardingGuide({ user, uiMode = 'geek', onHostDetected }: OnboardingGuideProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [pair, setPair] = useState<PairCodeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [platform, setPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [countdown, setCountdown] = useState('10:00');
  const copyTimerRef = useRef<number | null>(null);

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setCopyFallback(false);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchPairCode = useCallback(async () => {
    setLoading(true);
    setError('');
    resetCopyState();
    const r = await api.createPairCode();
    setLoading(false);
    if (!r.ok || !r.data.code) {
      setError(r.data.message || pickRef.current('获取配对码失败', 'Failed to generate pair code'));
      return;
    }
    setPair(r.data);
    setCountdown(fmtCountdown(r.data.expiresAt));
  }, [resetCopyState]);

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

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://musedesk.cc';

  const activeCommand = pair
    ? resolveInstallCommand(platform, pair.command, pair.windowsCommand, origin, pair.code)
    : '';

  const handlePlatformChange = (next: InstallPlatform) => {
    setPlatform(next);
    resetCopyState();
  };

  const handleCopy = async () => {
    if (!activeCommand) return;
    const ok = await copyTextWithFallback(activeCommand);
    if (!ok) {
      setCopyFallback(true);
      return;
    }
    setCopyFallback(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopied(true);
    setCopyAnnouncement(pick('已复制安装命令', 'Install command copied'));
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  const displayName = user.displayName || user.email;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={APPLE_SPRING}
      className="mx-auto flex w-full max-w-[680px] flex-col gap-4.5 pt-4"
    >
      <div className="flex flex-col items-center gap-2 pb-1 text-center">
        <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
          {pick('快速接入本机', 'Quick Host Setup')}
        </span>
        <h1 className="text-[clamp(24px,3.2vw,32px)] font-bold tracking-tight">
          {pick(`欢迎，${displayName}`, `Welcome, ${displayName}`)}
        </h1>
        <p className="max-w-[48ch] text-[15px] text-[var(--ink-2)]">
          {pick(
            '你的工作台已就绪。按下面 3 步把电脑接进来，就能在任意浏览器统一管理 Claude Code、Codex 与 Antigravity。',
            'Your workbench is ready. Connect your computer in 3 steps to run Claude Code, Codex, and Antigravity from any browser.',
          )}
        </p>
      </div>

      {/* Step 1: Live Real Pair Code */}
      <div
        data-testid="onboarding-pair-card"
        className="rounded-[26px] border border-[var(--accent)]/35 bg-[var(--surface-solid)] p-6 shadow-[0_24px_54px_-22px_rgba(0,0,0,0.18)]"
      >
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-bold text-white shadow-[0_6px_14px_-6px_var(--accent)]">
            1
          </span>
          <div>
            <h2 className="text-[16.5px] font-bold tracking-tight">
              {pick('在你的电脑上运行一行配对命令', 'Run one pairing command on your computer')}
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              {pick(
                '支持 macOS、Linux 与 Windows，自动下载本机节点程序并建立加密通道。',
                'Supports macOS, Linux, and Windows. Downloads the local node binary and opens an encrypted channel.',
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-3 sm:pl-11">
          {loading ? (
            <div className="flex items-center gap-2.5 rounded-2xl bg-[#14161f] px-4 py-3.5 font-mono text-xs text-zinc-400">
              <Loader2 size={14} className="animate-spin" />{' '}
              {pick('正在生成一次性配对命令…', 'Generating a one-time pairing command…')}
            </div>
          ) : error ? (
            <div className="flex items-center justify-between rounded-2xl bg-red-500/10 px-4 py-3 text-xs text-red-500">
              <span>{error}</span>
              <button
                type="button"
                onClick={fetchPairCode}
                className="rounded-full bg-[var(--accent)] px-3 py-1 font-semibold text-white"
              >
                {pick('重试', 'Retry')}
              </button>
            </div>
          ) : (
            pair && (
              <>
                <div>
                  <InstallPlatformTabs variant="app" value={platform} onChange={handlePlatformChange} />
                </div>

                <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-3.5 font-mono text-[12.5px] leading-relaxed text-zinc-100 shadow-md">
                  <code
                    data-testid="install-command-code"
                    data-platform={platform}
                    className="min-w-0 flex-1 break-all whitespace-pre-wrap"
                  >
                    {platform === 'windows' ? (
                      <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-sky-400">
                        {'PS> '}
                      </span>
                    ) : (
                      <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-zinc-400">
                        {'$ '}
                      </span>
                    )}
                    {activeCommand}
                  </code>
                  <button
                    type="button"
                    data-testid="install-command-copy"
                    onClick={handleCopy}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 font-sans text-xs font-semibold transition ${
                      copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                    }`}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    {copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
                  </button>
                </div>
                <span className="sr-only" aria-live="polite">
                  {copyAnnouncement}
                </span>

                {platform === 'windows' ? (
                  <p
                    data-testid="install-windows-hint"
                    className="flex items-start gap-1.5 text-xs leading-relaxed text-[var(--ink-2)]"
                  >
                    <Terminal size={13} className="mt-0.5 shrink-0" />
                    <span>
                      {pick(
                        '按 Win + X 打开「终端」或「PowerShell」粘贴运行（请勿使用旧版 CMD）。',
                        'Press Win + X, open Terminal or PowerShell, then paste and run (not Command Prompt).',
                      )}
                    </span>
                  </p>
                ) : (
                  <p className="flex items-start gap-1.5 text-xs leading-relaxed text-[var(--ink-2)]">
                    <Terminal size={13} className="mt-0.5 shrink-0" />
                    <span>
                      {pick('打开「终端」粘贴并按回车运行。', 'Open Terminal, paste the command, and press Enter.')}
                    </span>
                  </p>
                )}

                {copyFallback && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    {pick(
                      '当前浏览器限制自动复制，请手动选中上方命令复制。',
                      'Clipboard access is unavailable here. Please select and copy the command above manually.',
                    )}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
                  <span className="inline-flex items-center gap-2 font-medium text-[var(--accent)]">
                    <Loader2 size={13} className="animate-spin" />
                    {pick('正在等待主机上线（每 2 秒自动检测）', 'Waiting for host to come online (checking every 2s)')}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="font-mono">
                      {pick('配对码 ', 'Pair code ')}
                      <b>{pair.code}</b>
                      {' · '}
                      {pick(`${countdown} 后失效`, `expires in ${countdown}`)}
                    </span>
                    <button
                      type="button"
                      onClick={fetchPairCode}
                      className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                    >
                      <RefreshCw size={11} /> {pick('换一个', 'Refresh')}
                    </button>
                  </span>
                </div>
              </>
            )
          )}
          <p className="text-xs text-[var(--ink-2)]">
            {pick(
              '只需 443 端口出站，不用配端口映射或 VPN；代码和各家 AI 的登录凭证都留在本机。',
              'Uses outbound port 443 only—no port forwarding or VPN needed. Code and AI logins stay on your machine.',
            )}
          </p>
          <div
            data-testid="onboarding-upgrade-notice"
            className="flex min-w-0 items-start gap-1.5 rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-2)] break-words"
          >
            <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#0f766e] dark:text-[#5eead4]" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              {isSimple ? (
                pick(
                  '此命令用于首次连接新电脑；后续更新只需在电脑详情点「一键升级」，无需解绑，不会清除本地聊天记录。',
                  'This command is for first-time computer setup. Later, update from Computer Details — no unlinking needed and local chat history stays intact.',
                )
              ) : (
                <>
                  {pick('本命令用于首次接入新主机；后续升级请使用主机详情「一键升级」或终端 ', 'This command is for first-time host setup. Later, update via Host Details or ')}
                  <code className="inline-block max-w-full rounded bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] break-words dark:bg-white/10">
                    musedesk-node upgrade
                  </code>
                  {pick('，无需解绑，不会清除本地记录。', ' — no unbinding needed and local history stays intact.')}
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Step 2 */}
      <div className="rounded-[24px] border border-[var(--sep)] bg-[var(--surface)] p-5 opacity-85">
        <div className="flex items-start gap-3.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-sm font-bold text-[var(--ink-2)]">
            2
          </span>
          <div>
            <h2 className="text-[16px] font-bold">
              {pick('自动识别本机 AI 终端与真实额度', 'Auto-detect local AI CLIs and live quotas')}
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              {pick(
                '主机上线后自动检测已登录状态，顶部状态栏实时展示余量，无需填写 API Key。',
                'Detects signed-in CLIs automatically once connected and displays live usage without storing API keys.',
              )}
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
            <h2 className="text-[16px] font-bold">
              {pick('创建第一个 Agent，或建群协作处理任务', 'Create your first Agent or start a group chat')}
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--ink-2)]">
              {pick(
                '支持随时切换引擎并保留共享上下文；在左下角「全局技能」安装一次，所有终端同步生效。',
                'Switch engines anytime while keeping shared context; install global skills once to sync across terminals.',
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 py-2 text-xs text-[var(--ink-2)]">
        <span>{pick('想先看看接好之后的效果？', 'Want a preview first?')}</span>
        <Link to="/demo" className="font-semibold text-[var(--accent)] hover:underline">
          {pick('打开交互演示 →', 'Open Live Demo →')}
        </Link>
        <span>·</span>
        <Link to="/" className="font-semibold text-[var(--accent)] hover:underline">
          {pick('返回官网介绍', 'Back to Homepage')}
        </Link>
      </div>
    </motion.div>
  );
}
