import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Download, Mail } from 'lucide-react';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { OssWaitlistFallbackModal } from '@/components/landing/LandingDeploySection';
import { ANDROID_APK_URL, GITHUB_REPO_URL } from '@/features/landing/landingStageData';
import { MobileSecretaryStage } from '@/features/landing/MobileSecretaryStage';
import { RealWorkspaceHeroStage } from '@/features/landing/RealWorkspaceHeroStage';
import { TeamCapabilitiesStage } from '@/features/landing/TeamCapabilitiesStage';
import { TrustAndStartSections } from '@/features/landing/TrustAndStartSections';
import { CONTACT_EMAIL, copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';

export function LandingPage() {
  const { pick } = useT();
  const [ossWaitlistOpen, setOssWaitlistOpen] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.title = pick(
      'MuseDesk — 随时随地，管好你的 AI 团队',
      'MuseDesk — Manage Your AI Team Anywhere',
    );
  }, [pick]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleOpenWaitlist = useCallback(
    (scene: 'cloud_managed' | 'enterprise' | 'extra_hosts' = 'cloud_managed') => {
      const ev = new CustomEvent('musedesk:open-waitlist', {
        cancelable: true,
        detail: { scene },
      });
      const interceptedByCloud = !window.dispatchEvent(ev);
      if (!interceptedByCloud) {
        setOssWaitlistOpen(true);
      }
    },
    [],
  );

  const handleCopyEmail = async () => {
    const ok = await copyTextWithFallback(CONTACT_EMAIL);
    if (!ok) return;
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setEmailCopied(true);
    copyTimerRef.current = window.setTimeout(() => {
      setEmailCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  return (
    <div
      data-testid="landing-page-v2"
      className="min-h-screen bg-[var(--bg)] text-[var(--ink)] antialiased"
    >
      {/* Single-Row Fixed Minimal Topbar (56px) */}
      <header className="sticky top-0 z-50 h-14 border-b border-[var(--sep)] bg-[var(--surface)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6">
          <a href="#top" className="inline-flex shrink-0 items-center gap-2">
            <img src="/logo.svg" alt="" width={24} height={24} className="shrink-0" />
            <span className="text-[15.5px] font-bold tracking-[-0.025em] text-[var(--ink)]">MuseDesk</span>
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-6 text-[13.5px] font-medium text-[var(--ink-2)] md:flex">
            <Link to="/demo" className="transition hover:text-[var(--ink)]">
              {pick('演示', 'Demo')}
            </Link>
            <Link to="/use-cases" className="transition hover:text-[var(--ink)]">
              {pick('场景', 'Use Cases')}
            </Link>
            <Link to="/vs" className="transition hover:text-[var(--ink)]">
              {pick('对比', 'Compare')}
            </Link>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="transition hover:text-[var(--ink)]"
            >
              GitHub
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <LanguageSwitcher iconOnly />
            <a
              href={ANDROID_APK_URL}
              download="MuseDesk-android.apk"
              data-testid="landing-nav-apk-download"
              data-track="cta_nav_android_apk"
              className="hidden h-8.5 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)] sm:inline-flex"
            >
              <Download size={13} />
              <span>{pick('下载 App', 'Get App')}</span>
            </a>
            <Link
              to="/app"
              data-track="cta_nav_app"
              className="inline-flex h-8.5 items-center rounded-full bg-[#0055E5] px-3.5 text-xs font-semibold text-white transition hover:brightness-110"
            >
              {pick('打开工作台', 'Open App')}
            </Link>
          </div>
        </div>
      </header>

      <main id="top">
        {/* SCREEN 1: Centered Hero + Real MuseDesk React Workspace Stage */}
        <section data-testid="landing-screen-1" className="pt-12 pb-16 sm:pt-16 sm:pb-20">
          <div className="mx-auto max-w-[1120px] px-5 text-center sm:px-6">
            <h1 className="mx-auto max-w-[18ch] text-[clamp(36px,4.8vw,58px)] leading-[1.1] font-extrabold tracking-[-0.04em] text-[var(--ink)] [text-wrap:balance]">
              {pick('随时随地，管好你的 AI 团队', 'Manage your AI team anywhere')}
            </h1>
            <p className="mx-auto mt-4 max-w-[36ch] text-[16px] leading-relaxed text-[var(--ink-2)] sm:text-[17px]">
              {pick(
                '手机语音派活、电脑自动干，关键一步你点确认。',
                'Assign by voice on mobile, run on your computer, tap to approve key steps.',
              )}
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <a
                href={ANDROID_APK_URL}
                download="MuseDesk-android.apk"
                data-testid="landing-android-apk-download"
                data-track="cta_hero_android_apk"
                className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[#0055E5] px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Download size={15} />
                <span>{pick('下载 App', 'Get App')}</span>
              </a>
              <a
                href="#start"
                data-track="cta_hero_app"
                className="inline-flex h-11 items-center rounded-full bg-[var(--ink)] px-5 text-sm font-semibold text-[var(--surface-solid)] transition hover:opacity-90"
              >
                {pick('接入电脑', 'Pair Host')}
              </a>
              <Link
                to="/demo"
                data-track="cta_hero_demo"
                className="inline-flex h-11 items-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
              >
                {pick('在线体验', 'Live Demo')}
              </Link>
            </div>

            <p className="mt-3 text-xs text-[var(--ink-3)]">
              {pick('工作台免费，自带主流 AI 账号直连 · 数据留本机', 'Free workbench with your own AI accounts · Local-first data')}
            </p>

            <RealWorkspaceHeroStage />
          </div>
        </section>

        {/* SCREEN 2: Mobile Voice Secretary Split Stage */}
        <MobileSecretaryStage />

        {/* SCREEN 3: 3-Tab Team Capabilities Stage */}
        <TeamCapabilitiesStage />

        {/* SCREEN 4 (Privacy Table) & SCREEN 5 (Two-Card Start + Commercial Extension Slot) */}
        <TrustAndStartSections onOpenWaitlist={handleOpenWaitlist} />
      </main>

      {/* Compact Footer */}
      <footer id="landing-footer" className="border-t border-[var(--sep)] py-8">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 px-5 text-xs text-[var(--ink-2)] sm:px-6">
          <div className="inline-flex items-center gap-2 font-semibold text-[var(--ink)]">
            <img src="/logo.svg" alt="" width={20} height={20} />
            <span>MuseDesk</span>
            <span className="font-normal text-[var(--ink-3)]">
              · {pick('随时随地，管好你的 AI 团队', 'Manage your AI team anywhere')}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link to="/app" className="hover:text-[var(--ink)]">{pick('工作台', 'Workbench')}</Link>
            <Link to="/demo" className="hover:text-[var(--ink)]">{pick('演示', 'Demo')}</Link>
            <Link to="/use-cases" className="hover:text-[var(--ink)]">{pick('场景', 'Use Cases')}</Link>
            <Link to="/vs" className="hover:text-[var(--ink)]">{pick('对比', 'Compare')}</Link>
            <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--ink)]">
              GitHub
            </a>
            <a
              href={`${GITHUB_REPO_URL}/blob/main/LICENSE`}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[var(--ink)]"
            >
              PolyForm 1.0.0
            </a>
            <span className="inline-flex items-center gap-1.5">
              <Mail size={12} className="text-[var(--accent)]" />
              <span className="font-mono text-[var(--ink)]">{CONTACT_EMAIL}</span>
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                aria-label={pick('复制邮箱', 'Copy email')}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
              >
                {emailCopied ? <Check size={11} /> : <Copy size={11} />}
                <span>{emailCopied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
              </button>
            </span>
          </div>
        </div>
      </footer>

      <OssWaitlistFallbackModal open={ossWaitlistOpen} onClose={() => setOssWaitlistOpen(false)} />
    </div>
  );
}
