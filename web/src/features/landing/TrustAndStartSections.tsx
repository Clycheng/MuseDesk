import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Download, ExternalLink, Github, ShieldCheck, Smartphone, Terminal } from 'lucide-react';
import type { SeoLocale } from '@/content/seoRegistry';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { buildFallbackWindowsCommand, detectDefaultInstallPlatform, type InstallPlatform } from '@/lib/installPlatform';
import { LandingExtensionSlot } from '@/plugins/edition';
import {
  ANDROID_APK_URL,
  GITHUB_RELEASES_URL,
  GITHUB_REPO_URL,
  PRIVACY_FACT_ROWS,
} from './landingStageData';

export interface TrustAndStartSectionsProps {
  locale?: SeoLocale;
  onOpenWaitlist: (scene?: 'cloud_managed' | 'enterprise' | 'extra_hosts') => void;
}

export function TrustAndStartSections({ locale, onOpenWaitlist }: TrustAndStartSectionsProps) {
  const { locale: storeLocale } = useT();
  const isZh = (locale ?? (storeLocale === 'zh-CN' ? 'zh-CN' : 'en')) === 'zh-CN';
  const pick = (zh: string, en: string) => (isZh ? zh : en);
  const [platform, setPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://musedesk.cc';

  const installCmd =
    platform === 'windows'
      ? buildFallbackWindowsCommand(origin, 'YOUR_PAIR_CODE')
      : `curl -fsSL ${origin}/install.sh | sh -s -- --pair YOUR_PAIR_CODE`;

  const handleCopyCmd = async () => {
    const ok = await copyTextWithFallback(installCmd);
    if (!ok) return;
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopied(true);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  return (
    <>
      {/* SCREEN 4: Privacy Fact Table */}
      <section
        id="privacy"
        data-testid="landing-screen-4"
        className="border-t border-[var(--sep)] py-16 sm:py-20"
      >
        <div className="mx-auto max-w-[960px] px-5 sm:px-6">
          <div className="mx-auto max-w-[640px] text-center">
            <h2 className="text-[clamp(30px,3.8vw,46px)] leading-[1.12] font-extrabold tracking-[-0.038em] text-[var(--ink)]">
              {pick('代码和聊天，一个字都不上云', 'Code and chats never leave your machine')}
            </h2>
            <p className="mt-3 text-[15.5px] text-[var(--ink-2)]">
              {pick('文件、聊天和密钥全留本机，手机只走加密通道。', 'Files, chats, and keys stay local; mobile connects over an encrypted tunnel.')}
            </p>
          </div>

          <div
            data-testid="privacy-fact-table"
            className="mt-8 overflow-hidden rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.14)]"
          >
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--sep)] bg-[var(--sidebar)] text-xs font-semibold text-[var(--ink-2)]">
                    <th className="px-5 py-3.5">{pick('数据内容', 'Data')}</th>
                    <th className="px-5 py-3.5 text-[var(--ink)]">{pick('你的电脑', 'Your Computer')}</th>
                    <th className="px-5 py-3.5">{pick('中继服务器', 'Tunnel Server')}</th>
                    <th className="px-5 py-3.5">{pick('第三方云', 'Third-Party Cloud')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sep)]">
                  {PRIVACY_FACT_ROWS.map((row) => (
                    <tr key={row.item.en}>
                      <td className="px-5 py-4 font-semibold text-[var(--ink)]">{pick(row.item.zh, row.item.en)}</td>
                      <td className="px-5 py-4 font-semibold text-emerald-700 dark:text-emerald-300">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck size={14} className="shrink-0" />
                          <span>{pick(row.local.zh, row.local.en)}</span>
                        </span>
                      </td>
                      <td className="px-5 py-4 text-[var(--ink-2)]">{pick(row.tunnel.zh, row.tunnel.en)}</td>
                      <td className="px-5 py-4 text-[var(--ink-3)]">{pick(row.thirdParty.zh, row.thirdParty.en)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* SCREEN 5: Two-Card Quick Start + Commercial Extension Slot */}
      <section
        id="start"
        data-testid="landing-screen-5"
        className="border-t border-[var(--sep)] py-16 sm:py-20"
      >
        <div className="mx-auto max-w-[1120px] px-5 sm:px-6">
          <div className="mx-auto max-w-[640px] text-center">
            <h2 className="text-[clamp(30px,3.8vw,46px)] leading-[1.12] font-extrabold tracking-[-0.038em] text-[var(--ink)]">
              {pick('连上已有 AI 账号，立即开始', 'Connect your AI accounts and start')}
            </h2>
            <p className="mt-3 text-[15.5px] text-[var(--ink-2)]">
              {pick(
                '电脑一条命令配对，手机装好 App 或用网页/微信就能随时审批。',
                'Pair your computer in one command and approve runs from Android, iPhone Safari Web/PWA, or WeChat.',
              )}
            </p>
          </div>

          <div className="mt-8 grid gap-5 md:grid-cols-2">
            {/* Left Card: Computer 1-Command Pairing */}
            <div
              data-testid="start-card-desktop"
              className="flex flex-col justify-between rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] p-6 shadow-xs"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-base font-bold text-[var(--ink)]">
                    <Terminal size={17} className="text-[var(--accent)]" />
                    <span>{pick('电脑 1 条命令接入', 'Pair computer in 1 command')}</span>
                  </div>
                  <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setPlatform('unix')}
                      className={`rounded-full px-2.5 py-1 transition ${
                        platform !== 'windows'
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-2)]'
                      }`}
                    >
                      macOS / Linux
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlatform('windows')}
                      className={`rounded-full px-2.5 py-1 transition ${
                        platform === 'windows'
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-2)]'
                      }`}
                    >
                      Windows
                    </button>
                  </div>
                </div>

                <p className="mt-2 text-xs text-[var(--ink-2)]">
                  {pick('自动识别本机已装的 Claude Code、Codex 或国产模型 Key。', 'Detects local Claude Code, Codex, or API keys automatically.')}
                </p>

                <div className="mt-4 rounded-2xl bg-[#12141c] p-3.5 text-zinc-100">
                  <div className="flex items-start justify-between gap-2">
                    <code className="min-w-0 break-all font-mono text-[12px] leading-relaxed text-zinc-100">
                      {installCmd}
                    </code>
                    <button
                      type="button"
                      data-testid="landing-copy-install-cmd"
                      onClick={() => void handleCopyCmd()}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-white/12 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/20"
                    >
                      {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{copied ? pick('已复制', 'Copied') : pick('复制命令', 'Copy')}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3 text-xs font-semibold">
                <Link
                  to="/app"
                  data-track="cta_start_app"
                  className="inline-flex h-9 items-center rounded-full bg-[var(--ink)] px-4 text-[var(--surface-solid)] transition hover:opacity-90"
                >
                  {pick('打开工作台', 'Open App')}
                </Link>
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                >
                  <Github size={14} />
                  <span>{pick('查看 GitHub 源码', 'GitHub Repo')}</span>
                </a>
              </div>
            </div>

            {/* Right Card: Mobile Access (ZH keeps Android APK; EN stays platform-honest without APK push) */}
            <div
              data-testid="start-card-mobile"
              className="flex flex-col justify-between rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] p-6 shadow-xs"
            >
              <div>
                <div className="inline-flex items-center gap-2 text-base font-bold text-[var(--ink)]">
                  <Smartphone size={17} className="text-[#0055E5]" />
                  <span>{pick('手机随时管团队', 'Approve from your phone')}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '支持 Android APK、iPhone Safari 网页/PWA 与微信语音；暂无原生 iOS App。',
                    'Android APK · iPhone Safari Web/PWA · WeChat. No native iOS app yet.',
                  )}
                </p>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  {isZh ? (
                    <a
                      href={ANDROID_APK_URL}
                      download="MuseDesk-android.apk"
                      data-testid="landing-start-apk-download"
                      data-track="cta_start_android_apk"
                      className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0055E5] px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
                    >
                      <Download size={15} />
                      <span>下载 Android App</span>
                    </a>
                  ) : (
                    <Link
                      to="/app"
                      data-testid="landing-start-web-app"
                      className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0055E5] px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
                    >
                      <span>Open Web Workbench</span>
                    </Link>
                  )}
                  <a
                    href={GITHUB_RELEASES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="landing-github-release-link"
                    className="inline-flex h-11 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--bg)]/60 px-4 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
                  >
                    <span>{pick('GitHub Release 备用镜像', 'GitHub Releases')}</span>
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)] pt-3.5 text-xs text-[var(--ink-2)]">
                <span>{pick('不想配本机？可登记免装云端或私有部署', 'Need managed cloud or private hosting?')}</span>
                <button
                  type="button"
                  data-track="cta_hero_waitlist"
                  onClick={() => onOpenWaitlist('cloud_managed')}
                  className="font-semibold text-[var(--accent)] hover:underline underline-offset-4"
                >
                  {pick('登记需求 →', 'Join waitlist →')}
                </button>
              </div>
            </div>
          </div>

          {/* Commercial Edition Compact Strip (Cloud) / Empty in OSS */}
          <div className="mt-5">
            <LandingExtensionSlot />
          </div>
        </div>
      </section>
    </>
  );
}
