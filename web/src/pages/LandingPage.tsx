import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Github } from 'lucide-react';
import { PublicSiteFooter, PublicSiteTopbar } from '@/components/PublicSiteChrome';
import { OssWaitlistFallbackModal } from '@/components/landing/LandingDeploySection';
import type { SeoLocale } from '@/content/seoRegistry';
import { ANDROID_APK_URL, GITHUB_REPO_URL } from '@/features/landing/landingStageData';
import { MobileSecretaryStage } from '@/features/landing/MobileSecretaryStage';
import { RealWorkspaceHeroStage } from '@/features/landing/RealWorkspaceHeroStage';
import { TeamCapabilitiesStage } from '@/features/landing/TeamCapabilitiesStage';
import { TrustAndStartSections } from '@/features/landing/TrustAndStartSections';
import { useI18nStore, useT } from '@/lib/i18n';

export interface LandingPageProps {
  locale?: SeoLocale;
}

export function LandingPage({ locale }: LandingPageProps = {}) {
  const { locale: storeLocale } = useT();
  const effectiveLocale: SeoLocale = locale ?? (storeLocale === 'zh-CN' ? 'zh-CN' : 'en');
  const isZh = effectiveLocale === 'zh-CN';
  const [ossWaitlistOpen, setOssWaitlistOpen] = useState(false);

  if (typeof window === 'undefined' && locale && useI18nStore.getState().locale !== locale) {
    useI18nStore.setState({ locale });
  }

  useEffect(() => {
    if (locale && useI18nStore.getState().locale !== locale) {
      useI18nStore.getState().setLocale(locale);
    }
  }, [locale]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = isZh
      ? 'MuseDesk — 把复杂工作，交给本地 AI 团队自动跑'
      : 'MuseDesk — Run your local AI team on autopilot';
    document.documentElement.lang = effectiveLocale;
  }, [effectiveLocale, isZh]);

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

  return (
    <div
      data-testid="landing-page-v2"
      data-seo-locale={effectiveLocale}
      className="min-h-screen bg-[var(--bg)] text-[var(--ink)] antialiased"
    >
      <PublicSiteTopbar locale={effectiveLocale} currentRoute="home" />

      <main id="top">
        {/* SCREEN 1: Centered Hero + Real MuseDesk React Workspace Stage */}
        <section data-testid="landing-screen-1" className="pt-12 pb-16 sm:pt-16 sm:pb-20">
          <div className="mx-auto max-w-[1120px] px-5 text-center sm:px-6">
            <h1
              className={`mx-auto text-[clamp(34px,4.6vw,56px)] leading-[1.1] font-extrabold tracking-[-0.04em] text-[var(--ink)] [text-wrap:balance] ${
                isZh ? 'max-w-[18ch]' : 'max-w-[24ch]'
              }`}
            >
              {isZh
                ? '把复杂工作，交给本地 AI 团队自动跑'
                : 'Run your local AI team on autopilot.'}
            </h1>
            <p
              className={`mx-auto mt-4 text-[16px] leading-relaxed text-[var(--ink-2)] sm:text-[17px] ${
                isZh ? 'max-w-[44ch]' : 'max-w-[56ch]'
              }`}
            >
              {isZh
                ? '多模型混编不失忆，电脑自动跑流程，手机和微信随时拍板。'
                : 'Mix Claude Code, Codex, and API models in one local workspace, and approve key steps from your phone.'}
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <a
                href="#start"
                data-track="cta_hero_app"
                className="inline-flex h-11 items-center rounded-full bg-[#0055E5] px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                {isZh ? '立即安装' : 'Get Started'}
              </a>
              {isZh ? (
                <a
                  href={ANDROID_APK_URL}
                  download="MuseDesk-android.apk"
                  data-testid="landing-android-apk-download"
                  data-track="cta_hero_android_apk"
                  className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[var(--ink)] px-5 text-sm font-semibold text-[var(--surface-solid)] transition hover:opacity-90"
                >
                  <Download size={15} />
                  <span>下载安卓版</span>
                </a>
              ) : null}
              <Link
                to="/demo"
                data-track="cta_hero_demo"
                className="inline-flex h-11 items-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
              >
                {isZh ? '在线体验' : 'Live Demo'}
              </Link>
              {!isZh ? (
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-track="cta_hero_github"
                  className="inline-flex h-11 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--ink-3)]"
                >
                  <Github size={15} />
                  <span>GitHub</span>
                </a>
              ) : null}
            </div>

            <p className="mt-3 text-xs text-[var(--ink-3)]">
              {isZh
                ? '源码公开 · 个人免费（自带模型账号）· 代码和记录不上传'
                : 'Source-available (PolyForm NC 1.0) · Free for personal use (BYO accounts) · Code stays local'}
            </p>

            <RealWorkspaceHeroStage />
          </div>
        </section>

        {/* SCREEN 2: Mobile Voice Secretary Split Stage */}
        <MobileSecretaryStage />

        {/* SCREEN 3: 3-Tab Team Capabilities Stage */}
        <TeamCapabilitiesStage />

        {/* SCREEN 4 (Privacy Table) & SCREEN 5 (Two-Card Start + Commercial Extension Slot) */}
        <TrustAndStartSections locale={effectiveLocale} onOpenWaitlist={handleOpenWaitlist} />
      </main>

      <PublicSiteFooter locale={effectiveLocale} currentRoute="home" />

      <OssWaitlistFallbackModal open={ossWaitlistOpen} onClose={() => setOssWaitlistOpen(false)} />
    </div>
  );
}
