import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Copy, Loader2, Terminal } from 'lucide-react';
import { api } from '@/lib/api';
import { APPLE_SPRING, fmtCountdown } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { detectDefaultInstallPlatform, resolveInstallCommand, type InstallPlatform } from '@/lib/installPlatform';
import type { UIMode } from '@/lib/uiMode';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { OnboardingDesktopInstallerCard } from '@/components/OnboardingDesktopInstallerCard';
import type { PairCodeResponse, User } from '@/types/musedesk';
import { OnboardingFollowupSteps, OnboardingGuideHeader, OnboardingPairFooter, OnboardingStepOneHeader, OnboardingUpgradeNotice } from './OnboardingGuideSteps';

export interface OnboardingGuideProps {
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
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  };
  const resetCopyState = useCallback(() => {
    clearCopyTimer();
    setCopied(false);
    setCopyFallback(false);
  }, []);
  useEffect(() => () => clearCopyTimer(), []);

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

  useEffect(() => { void fetchPairCode(); }, [fetchPairCode]);

  useEffect(() => {
    if (!pair) return;
    let ticks = 0;
    let polling = false;
    const id = setInterval(async () => {
      ticks += 1;
      setCountdown(fmtCountdown(pair.expiresAt));
      if (ticks % 2 === 0 && !polling) {
        polling = true;
        try {
          const hs = await api.listHosts();
          if (hs.ok && Array.isArray(hs.data.hosts) && hs.data.hosts.length > 0) {
            clearInterval(id);
            await onHostDetected();
          }
        } finally {
          polling = false;
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [pair, onHostDetected]);

  const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http') ? window.location.origin : 'https://musedesk.cc';
  const activeCommand = pair ? resolveInstallCommand(platform, pair.command, pair.windowsCommand, origin, pair.code) : '';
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
    clearCopyTimer();
    setCopied(true);
    setCopyAnnouncement(pick('已复制安装命令', 'Install command copied'));
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={APPLE_SPRING}
      className="mx-auto flex w-full max-w-[680px] flex-col gap-4.5 pt-4"
    >
      <OnboardingGuideHeader displayName={user.displayName || user.email} pick={pick} />

      <OnboardingDesktopInstallerCard origin={origin} pairCode={pair?.code} pick={pick} />

      <details
        data-testid="onboarding-pair-card"
        className="group rounded-[26px] border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-[0_14px_34px_-22px_rgba(0,0,0,0.16)]"
      >
        <summary className="cursor-pointer list-none select-none">
          <OnboardingStepOneHeader pick={pick} />
          <p className="mt-1 text-xs font-semibold text-[var(--accent)] sm:pl-11">
            {pick('展开开发者命令行安装（macOS / Linux / Windows PowerShell）▾', 'Expand Developer CLI Install (macOS / Linux / Windows PowerShell) ▾')}
          </p>
        </summary>

        <div className="mt-4 space-y-3 sm:pl-11">
          {loading ? (
            <div className="flex items-center gap-2.5 rounded-2xl bg-[#14161f] px-4 py-3.5 font-mono text-xs text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> {pick('正在生成一次性配对命令…', 'Generating a one-time pairing command…')}
            </div>
          ) : error ? (
            <div className="flex items-center justify-between rounded-2xl bg-red-500/10 px-4 py-3 text-xs text-red-500">
              <span>{error}</span>
              <button type="button" onClick={fetchPairCode} className="rounded-full bg-[var(--accent)] px-3 py-1 font-semibold text-white">
                {pick('重试', 'Retry')}
              </button>
            </div>
          ) : (
            pair && (
              <>
                <div><InstallPlatformTabs variant="app" value={platform} onChange={handlePlatformChange} /></div>
                <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-3.5 font-mono text-[12.5px] leading-relaxed text-zinc-100 shadow-md">
                  <code data-testid="install-command-code" data-platform={platform} className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                    <span data-testid="install-command-prompt" aria-hidden="true" className={`select-none ${platform === 'windows' ? 'text-sky-400' : 'text-zinc-400'}`}>
                      {platform === 'windows' ? 'PS> ' : '$ '}
                    </span>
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
                <span className="sr-only" aria-live="polite">{copyAnnouncement}</span>

                <p
                  data-testid={platform === 'windows' ? 'install-windows-hint' : undefined}
                  className="flex items-start gap-1.5 text-xs leading-relaxed text-[var(--ink-2)]"
                >
                  <Terminal size={13} className="mt-0.5 shrink-0" />
                  <span>
                    {platform === 'windows'
                      ? pick('按 Win + X 打开「终端」或「PowerShell」粘贴运行（请勿使用旧版 CMD）。', 'Press Win + X, open Terminal or PowerShell, then paste and run (not Command Prompt).')
                      : pick('打开「终端」粘贴并按回车运行。', 'Open Terminal, paste the command, and press Enter.')}
                  </span>
                </p>

                {copyFallback && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    {pick('当前浏览器限制自动复制，请手动选中上方命令复制。', 'Clipboard access is unavailable here. Please select and copy the command above manually.')}
                  </p>
                )}

                <OnboardingPairFooter code={pair.code} countdown={countdown} pick={pick} onRefresh={fetchPairCode} />
              </>
            )
          )}
          <OnboardingUpgradeNotice isSimple={isSimple} pick={pick} />
        </div>
      </details>

      <OnboardingFollowupSteps pick={pick} />
    </motion.div>
  );
}
