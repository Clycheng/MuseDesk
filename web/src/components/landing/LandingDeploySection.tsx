import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Github, Terminal } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/contact';
import { buildFallbackWindowsCommand, detectDefaultInstallPlatform, type InstallPlatform } from '@/lib/installPlatform';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { useT } from '@/lib/i18n';
import { LandingRecentChangelog } from './LandingChangelogAndWaitlist';

export interface LandingDeploySectionProps {
  installTab: 'host' | 'selfhost';
  onSelectInstallTab: (tab: 'host' | 'selfhost') => void;
  deployHighlight: boolean;
  onOpenWaitlist: () => void;
}

export function LandingDeploySection({ installTab, onSelectInstallTab, deployHighlight, onOpenWaitlist }: LandingDeploySectionProps) {
  const { pick } = useT();
  const [installPlatform, setInstallPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http') ? window.location.origin : 'https://musedesk.cc';

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) { window.clearTimeout(copyTimerRef.current); copyTimerRef.current = null; }
    setCopied(false);
    setCopyFallback(false);
  }, []);

  const isHostWindows = installTab === 'host' && installPlatform === 'windows';
  const installCmd =
    installTab === 'host'
      ? isHostWindows
        ? buildFallbackWindowsCommand(origin, 'YOUR_PAIR_CODE')
        : `curl -fsSL ${origin}/install.sh | sh -s -- --pair YOUR_PAIR_CODE`
      : 'git clone https://github.com/Clycheng/MuseDesk.git && cd MuseDesk/deploy && cp .env.example .env && docker compose up -d';

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(installCmd);
    if (!ok) { setCopyFallback(true); return; }
    setCopyFallback(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopied(true);
    setCopyAnnouncement(pick('已复制安装命令', 'Install command copied'));
    copyTimerRef.current = window.setTimeout(() => { setCopied(false); copyTimerRef.current = null; }, 1600);
  };

  return (
    <section id="deploy" data-mood="blue" data-chapter="deploy" className="py-20 sm:py-26">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
        <div className="grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
          <div>
            <span
              className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
              style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
            >
              {pick('本机接入与开源自部署', 'Local Pairing & Self-Hosting')}
            </span>
            <h2 className="mt-4 text-[clamp(28px,3.6vw,44px)] leading-[1.14] font-extrabold tracking-[-0.035em]">
              {pick('一条命令连本机，', 'One command to pair your computer,')}
              <br />
              {pick('也支持开源完整自部署。', 'or self-host the open-source stack.')}
            </h2>
            <p className="mt-3 max-w-[44ch] text-[15.5px] leading-relaxed text-[var(--ink-2)]">
              {pick(
                '在 macOS、Linux 或 Windows 运行一条命令即可连上工作台，所有文件与密钥都留在你本机；技术团队也可用 Docker Compose 部署到自有服务器。',
                'Link your macOS, Linux, or Windows machine with one command while keeping files and keys local, or self-host via Docker Compose.',
              )}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                to="/app"
                className="tactile-pill inline-flex h-11 items-center px-5 text-[14.5px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
                style={{ background: 'var(--mood-accent)' }}
              >
                {pick('获取配对码并进入', 'Get Pair Code')}
              </Link>
              <a
                href="https://github.com/Clycheng/MuseDesk"
                target="_blank"
                rel="noopener noreferrer"
                className="tactile-pill inline-flex h-11 items-center gap-2 px-5 text-[14.5px] font-semibold text-[var(--ink)]"
                style={{ background: 'var(--mood-block)' }}
              >
                <Github size={16} />
                <span>{pick('查看开源仓库', 'View on GitHub')}</span>
              </a>
            </div>
          </div>

          <div
            data-testid="landing-deploy-card"
            className={`rounded-[28px] p-5 shadow-[0_24px_60px_-28px_rgba(12,18,34,0.2)] transition-shadow duration-300 motion-reduce:transition-none sm:p-6 ${
              deployHighlight ? 'ring-2 ring-[var(--mood-accent)]' : ''
            }`}
            style={{ background: 'var(--mood-surface)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="md-segs" role="tablist" aria-label={pick('部署方式', 'Install mode')}>
                <button
                  type="button" role="tab" aria-selected={installTab === 'host'} className="md-seg"
                  onClick={() => { onSelectInstallTab('host'); resetCopyState(); }}
                >
                  {pick('连接本机', 'Connect Host')}
                </button>
                <button
                  type="button" role="tab" aria-selected={installTab === 'selfhost'} className="md-seg"
                  onClick={() => { onSelectInstallTab('selfhost'); resetCopyState(); }}
                >
                  {pick('开源自部署', 'Self-Host')}
                </button>
              </div>
              {installTab === 'host' ? (
                <InstallPlatformTabs
                  variant="landing" value={installPlatform}
                  onChange={(nextPlatform) => { setInstallPlatform(nextPlatform); resetCopyState(); }}
                />
              ) : (
                <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[var(--ink-2)]">
                  <Terminal size={13} />
                  Docker Compose
                </span>
              )}
            </div>

            <div className="relative mt-4 rounded-2xl bg-[#0d1018] p-4 pr-22 font-mono text-[13px] leading-relaxed text-slate-100">
              <code
                data-testid="install-command-code"
                data-platform={installTab === 'host' ? installPlatform : 'unix'}
                className="block break-all whitespace-pre-wrap"
              >
                <span
                  data-testid="install-command-prompt"
                  aria-hidden="true"
                  className={`select-none ${isHostWindows ? 'text-sky-400' : 'text-zinc-400'}`}
                >
                  {isHostWindows ? 'PS> ' : '$ '}
                </span>
                {installCmd}
              </code>
              <button
                type="button" data-testid="install-command-copy" onClick={handleCopy}
                className={`absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-sans text-[12px] font-semibold transition ${
                  copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
              </button>
            </div>
            <span className="sr-only" aria-live="polite">{copyAnnouncement}</span>

            {isHostWindows && (
              <p data-testid="install-windows-hint" className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                <Terminal size={13} className="mt-0.5 shrink-0" />
                <span>
                  {pick(
                    '按 Win + X 打开「终端」或「PowerShell」粘贴运行（请勿使用旧版 CMD）。',
                    'Press Win + X, open Terminal or PowerShell, then paste and run (not Command Prompt).',
                  )}
                </span>
              </p>
            )}
            {copyFallback && (
              <p className="mt-2 text-[12.5px] text-amber-600 dark:text-amber-400">
                {pick('当前浏览器限制自动复制，请手动选中上方命令复制。', 'Please select and copy the command above manually.')}
              </p>
            )}
            <p className="mt-3.5 text-[13px] leading-relaxed text-[var(--ink-2)]">
              {installTab === 'host'
                ? pick('仅通过 443 端口加密出站连接，不开启任何公网入站端口。', 'Uses outbound HTTPS :443 only—no public ports or inbound firewall rules.')
                : pick('包含中继服务与网页工作台，支持 MUSEDESK_ACCESS_TOKEN 独立鉴权，无需注册账号。', 'Includes the Go relay server and React UI, secured by MUSEDESK_ACCESS_TOKEN with zero signup.')}
            </p>
            <div className="mt-4 border-t border-black/6 pt-3.5 dark:border-white/10">
              <button
                type="button" onClick={onOpenWaitlist}
                className="inline-flex items-center text-[13px] font-semibold hover:underline"
                style={{ color: 'var(--mood-accent)' }}
              >
                {pick('不想折腾本机？登记免装云端版 / 企业需求 →', 'Prefer zero local setup? Join cloud waitlist →')}
              </button>
            </div>
          </div>
        </div>
        <LandingRecentChangelog />
      </div>
    </section>
  );
}

export { OssWaitlistFallbackModal } from './LandingChangelogAndWaitlist';
