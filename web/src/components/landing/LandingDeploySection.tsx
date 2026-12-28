import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Github, Mail, Terminal, X } from 'lucide-react';
import { CONTACT_EMAIL, copyTextWithFallback } from '@/lib/contact';
import {
  buildFallbackWindowsCommand,
  detectDefaultInstallPlatform,
  type InstallPlatform,
} from '@/lib/installPlatform';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { useT } from '@/lib/i18n';

export interface LandingDeploySectionProps {
  installTab: 'host' | 'selfhost';
  onSelectInstallTab: (tab: 'host' | 'selfhost') => void;
  deployHighlight: boolean;
  onOpenWaitlist: () => void;
}

export function LandingDeploySection({
  installTab,
  onSelectInstallTab,
  deployHighlight,
  onOpenWaitlist,
}: LandingDeploySectionProps) {
  const { pick } = useT();
  const [installPlatform, setInstallPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://musedesk.cc';

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setCopyFallback(false);
  }, []);

  const installCmd =
    installTab === 'host'
      ? installPlatform === 'windows'
        ? buildFallbackWindowsCommand(origin, 'YOUR_PAIR_CODE')
        : `curl -fsSL ${origin}/install.sh | sh -s -- --pair YOUR_PAIR_CODE`
      : 'git clone https://github.com/Clycheng/MuseDesk.git && cd MuseDesk/deploy && cp .env.example .env && docker compose up -d';

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(installCmd);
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

  const changelog = [
    {
      ver: 'v0.6.9',
      date: '2026-12-28',
      items: [
        pick('上线自驱运转引擎与两层组织权限水位，群聊支持连续接力推进并在关键一步等你拍板。', 'Shipped autonomous group execution, role-based approval levels, and zero-token health checks.'),
        pick('升级侧栏人圆群方视觉定锚、限额熔断保护与长任务自动恢复，减少重复沟通成本。', 'Improved sidebar visual hierarchy, quota circuit breakers, and resilient long-task recovery.'),
      ],
    },
    {
      ver: 'v0.6.7 – v0.6.8',
      date: '2026-12-27',
      items: [
        pick('上线多空间硬隔离，一台电脑里公私项目的记忆、共享文档与跨会话通知严格分开，互不串味。', 'Added hard multi-workspace isolation so memories, docs, and cross-thread alerts stay strictly separated.'),
        pick('升级本地 SQLite FTS5 双通道中文检索，支持在侧栏直接查看、筛选与删除已存工作记忆。', 'Upgraded local SQLite FTS5 search with a sidebar to inspect, filter, and delete saved memories.'),
      ],
    },
    {
      ver: 'v0.6.0 – v0.6.6',
      date: '2026-12-25 – 12-27',
      items: [
        pick('上线平台秘书与 AI 员工创生，经你确认卡片即可批量搭好专属 AI 团队与项目群。', 'Launched Platform Secretary and AI agent onboarding behind explicit confirmation cards.'),
        pick('支持 Claude / Codex / Antigravity / DeepSeek / Kimi 与全平台网页一键原地升级。', 'Added multi-model support alongside native macOS, Linux, and Windows one-click upgrades.'),
      ],
    },
  ];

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
                  type="button"
                  role="tab"
                  aria-selected={installTab === 'host'}
                  onClick={() => {
                    onSelectInstallTab('host');
                    resetCopyState();
                  }}
                  className="md-seg"
                >
                  {pick('连接本机', 'Connect Host')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={installTab === 'selfhost'}
                  onClick={() => {
                    onSelectInstallTab('selfhost');
                    resetCopyState();
                  }}
                  className="md-seg"
                >
                  {pick('开源自部署', 'Self-Host')}
                </button>
              </div>

              {installTab === 'host' ? (
                <InstallPlatformTabs
                  variant="landing"
                  value={installPlatform}
                  onChange={(nextPlatform) => {
                    setInstallPlatform(nextPlatform);
                    resetCopyState();
                  }}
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
                  className={`select-none ${installTab === 'host' && installPlatform === 'windows' ? 'text-sky-400' : 'text-zinc-400'}`}
                >
                  {installTab === 'host' && installPlatform === 'windows' ? 'PS> ' : '$ '}
                </span>
                {installCmd}
              </code>
              <button
                type="button"
                data-testid="install-command-copy"
                onClick={handleCopy}
                className={`absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-sans text-[12px] font-semibold transition ${
                  copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
              </button>
            </div>
            <span className="sr-only" aria-live="polite">
              {copyAnnouncement}
            </span>

            {installTab === 'host' && installPlatform === 'windows' && (
              <p
                data-testid="install-windows-hint"
                className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-[var(--ink-2)]"
              >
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
                ? pick(
                    '仅通过 443 端口加密出站连接，不开启任何公网入站端口。',
                    'Uses outbound HTTPS :443 only—no public ports or inbound firewall rules.',
                  )
                : pick(
                    '包含中继服务与网页工作台，支持 MUSEDESK_ACCESS_TOKEN 独立鉴权，无需注册账号。',
                    'Includes the Go relay server and React UI, secured by MUSEDESK_ACCESS_TOKEN with zero signup.',
                  )}
            </p>

            <div className="mt-4 border-t border-black/6 pt-3.5 dark:border-white/10">
              <button
                type="button"
                onClick={onOpenWaitlist}
                className="inline-flex items-center text-[13px] font-semibold hover:underline"
                style={{ color: 'var(--mood-accent)' }}
              >
                {pick('不想折腾本机？登记免装云端版 / 企业需求 →', 'Prefer zero local setup? Join cloud waitlist →')}
              </button>
            </div>
          </div>
        </div>

        {/* Compact Recent Changelog */}
        <div className="mt-16 border-t border-black/8 pt-12 dark:border-white/10">
          <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
            <h3 className="text-[22px] font-bold tracking-tight">{pick('近期更新', 'Recent Releases')}</h3>
            <a
              href="https://github.com/Clycheng/MuseDesk/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13.5px] font-semibold hover:underline"
              style={{ color: 'var(--mood-accent)' }}
            >
              {pick('查看完整记录 →', 'Full release history →')}
            </a>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {changelog.map((rel) => (
              <article key={rel.ver} className="rounded-[24px] p-5" style={{ background: 'var(--mood-surface)' }}>
                <div className="flex items-center justify-between">
                  <span
                    className="rounded-full px-2.5 py-0.5 font-mono text-[12px] font-bold"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    {rel.ver}
                  </span>
                  <span className="font-mono text-[12px] text-[var(--ink-2)]">{rel.date}</span>
                </div>
                <ul className="mt-3.5 space-y-2 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                  {rel.items.map((line) => (
                    <li key={line} className="flex gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--mood-accent)' }} />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function OssWaitlistFallbackModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(CONTACT_EMAIL);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={pick('免装云端版登记说明', 'Cloud Waitlist Info')}
    >
      <div
        className="w-full max-w-[440px] rounded-[28px] p-6 shadow-2xl ring-1 ring-black/8 dark:ring-white/12"
        style={{ background: 'var(--mood-surface)' }}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[19px] font-bold text-[var(--ink)]">{pick('免装云端版与企业部署登记', 'Cloud & Enterprise Setup')}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]"
            style={{ background: 'var(--mood-block)' }}
          >
            <X size={16} />
          </button>
        </div>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--ink-2)]">
          {pick(
            '当前为开源自托管版本。如需登记官方免装云端版或企业私有部署，请访问 musedesk.cc 提交站内登记，或直接复制下方联系邮箱与我们沟通。',
            'You are viewing the open-source self-hosted build. Visit musedesk.cc for managed cloud registration or copy our contact email below.',
          )}
        </p>
        <div
          className="mt-4 flex items-center justify-between gap-2 rounded-2xl px-4 py-3 text-[13.5px]"
          style={{ background: 'var(--mood-block)' }}
        >
          <span className="inline-flex items-center gap-2 font-mono font-semibold text-[var(--ink)]">
            <Mail size={14} style={{ color: 'var(--mood-accent)' }} />
            {CONTACT_EMAIL}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-semibold text-white"
            style={{ background: 'var(--mood-accent)' }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? pick('已复制', 'Copied') : pick('复制邮箱', 'Copy')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
