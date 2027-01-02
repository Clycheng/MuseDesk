import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Laptop, Smartphone } from 'lucide-react';
import { isMobileOnboardingContext } from '@/features/chat/onboardingActivationHelpers';
import { GITHUB_RELEASES_URL } from '@/features/landing/landingStageData';
import { copyTextWithFallback } from '@/lib/contact';

export interface OnboardingDesktopInstallerCardProps {
  origin: string;
  pairCode?: string;
  pick: (zh: string, en: string) => string;
}

export function OnboardingDesktopInstallerCard({ origin, pairCode, pick }: OnboardingDesktopInstallerCardProps) {
  const isMobile = isMobileOnboardingContext();
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const urlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const codeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (urlTimerRef.current !== null) clearTimeout(urlTimerRef.current);
    if (codeTimerRef.current !== null) clearTimeout(codeTimerRef.current);
  }, []);

  const handleCopyUrl = async () => {
    const ok = await copyTextWithFallback(origin);
    if (ok) {
      setCopiedUrl(true);
      if (urlTimerRef.current !== null) clearTimeout(urlTimerRef.current);
      urlTimerRef.current = setTimeout(() => { setCopiedUrl(false); urlTimerRef.current = null; }, 1800);
    }
  };

  const handleCopyCode = async () => {
    if (!pairCode) return;
    const ok = await copyTextWithFallback(pairCode);
    if (ok) {
      setCopiedCode(true);
      if (codeTimerRef.current !== null) clearTimeout(codeTimerRef.current);
      codeTimerRef.current = setTimeout(() => { setCopiedCode(false); codeTimerRef.current = null; }, 1800);
    }
  };

  if (isMobile) {
    return (
      <div
        data-testid="onboarding-mobile-handoff-card"
        className="rounded-[24px] border border-[var(--accent)]/40 bg-[var(--surface-solid)] p-5 shadow-[0_18px_42px_-20px_rgba(0,0,0,0.2)]"
      >
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Smartphone size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-bold tracking-tight text-[var(--ink)]">
              {pick('请在电脑端打开接入本机，手机自动同步接管', 'Open on your computer to pair, then control from phone')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
              {pick(
                'AI 引擎与项目文件都运行在你自己的电脑上。复制下方网址发到电脑浏览器登录并接入主机，手机端刷新即可随时语音/文字远程指挥。',
                'AI engines and files stay on your computer. Open this link on your desktop browser to connect, then refresh here to control remotely.',
              )}
            </p>
          </div>
        </div>
        <div className="mt-3.5 flex items-center gap-2 rounded-2xl bg-[var(--fill-2)] px-3.5 py-2.5">
          <code className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--ink)]">{origin}</code>
          <button
            type="button" data-testid="onboarding-mobile-copy-url" onClick={() => void handleCopyUrl()}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white"
          >
            {copiedUrl ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedUrl ? pick('已复制网址', 'Copied') : pick('一键复制网址', 'Copy URL')}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="onboarding-desktop-installer-card"
      className="rounded-[24px] border border-[var(--accent)]/35 bg-[var(--surface-solid)] p-5 shadow-[0_18px_42px_-20px_rgba(0,0,0,0.16)]"
    >
      <div className="flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Laptop size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-bold tracking-tight text-[var(--ink)]">
              {pick('下载桌面安装包，30 秒一键接入本机', 'Download Desktop Installer (30s Setup)')}
            </h2>
            <span className="rounded-full bg-emerald-500/14 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
              {pick('推荐 · 免敲命令', 'Recommended')}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
            {pick(
              '双击安装后自动常驻托盘并接入你的工作台，数据与代码 100% 留在本机，也支持随时切到手机浏览器远程续聊。',
              'Double-click to install and connect automatically. Data stays 100% local, and your phone syncs seamlessly.',
            )}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:pl-13">
        <a
          href={GITHUB_RELEASES_URL} target="_blank" rel="noreferrer" data-testid="onboarding-download-macos"
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110"
        >
          <Download size={14} />
          <span>{pick('下载 macOS 客户端 / 节点', 'Download for macOS')}</span>
        </a>
        <a
          href={GITHUB_RELEASES_URL} target="_blank" rel="noreferrer" data-testid="onboarding-download-windows"
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
        >
          <Download size={14} />
          <span>{pick('下载 Windows 客户端 / 节点', 'Download for Windows')}</span>
        </a>
        {pairCode && (
          <button
            type="button" data-testid="onboarding-copy-paircode-btn" onClick={() => void handleCopyCode()}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 font-mono text-xs font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            {copiedCode ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
            <span>{pick(`配对码 ${pairCode}`, `Pair code ${pairCode}`)}</span>
          </button>
        )}
      </div>
    </div>
  );
}
