import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { ArrowDown, Check, Copy, Download, Github, Mail, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { CONTACT_EMAIL, copyTextWithFallback } from '@/lib/contact';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { AiTeamShowcase } from '@/components/landing/AiTeamShowcase';
import { UserPathsSection } from '@/components/landing/UserPathsSection';
import { CoreFlowScene } from '@/components/landing/CoreFlowScene';
import { DeviceMorphScene } from '@/components/landing/DeviceMorphScene';
import { MemoryStackScene } from '@/components/landing/MemoryStackScene';
import { FeatureDeckScene } from '@/components/landing/FeatureDeckScene';
import { LandingDeploySection, OssWaitlistFallbackModal } from '@/components/landing/LandingDeploySection';
import { ScrollRulerRail, type RailStop } from '@/components/landing/ScrollRulerRail';
import { LandingExtensionSlot } from '@/plugins/edition';
import { InteractiveScenarioReplay } from '@/features/landing/InteractiveScenarioReplay';
import { HubShowcaseSection } from '@/features/landing/HubShowcaseSection';
import { useT } from '@/lib/i18n';
import '@/styles/landing-choreo.css';

type Mood = 'blue' | 'violet' | 'teal' | 'amber';

const WORDMARK_LETTERS = [...'MuseDesk'];

const RAIL_STOPS: RailStop[] = [
  { id: 'replay', labelZh: '场景回放', labelEn: 'Replay' },
  { id: 'paths', labelZh: '上手方式', labelEn: 'Get Started' },
  { id: 'core', labelZh: '模型热切', labelEn: 'Hot Swap' },
  { id: 'memory', labelZh: '防失忆记忆', labelEn: 'Memory' },
  { id: 'platforms', labelZh: '多端与本地', labelEn: 'Multi-Device' },
  { id: 'features', labelZh: '核心能力', labelEn: 'Capabilities' },
  { id: 'hub-recipes', labelZh: '精选配方', labelEn: 'Hub Recipes' },
  { id: 'deploy', labelZh: '本机与自部署', labelEn: 'Deploy' },
];

function HeroWordmarkLetter({
  char,
  index,
  heroScroll,
}: {
  char: string;
  index: number;
  heroScroll: ReturnType<typeof useScroll>['scrollY'];
}) {
  const y = useTransform(heroScroll, [0, 760], [0, -(95 + index * 28)]);
  const opacity = useTransform(heroScroll, [0, 560], [1, 0.18]);
  return (
    <motion.span style={{ y, opacity }} className="inline-block will-change-transform">
      {char}
    </motion.span>
  );
}

function FooterWordmarkLetter({
  char,
  index,
  footerProgress,
}: {
  char: string;
  index: number;
  footerProgress: ReturnType<typeof useScroll>['scrollYProgress'];
}) {
  const start = index * 0.045;
  const end = Math.min(1, 0.65 + index * 0.045);
  const y = useTransform(footerProgress, [start, end], ['58%', '0%']);
  const opacity = useTransform(footerProgress, [start, end], [0.15, 1]);
  return (
    <motion.span style={{ y, opacity }} className="inline-block will-change-transform">
      {char}
    </motion.span>
  );
}

export function LandingPage() {
  const { pick } = useT();
  const [mood, setMood] = useState<Mood>('blue');
  const [barAway, setBarAway] = useState(false);
  const [installTab, setInstallTab] = useState<'host' | 'selfhost'>('host');
  const [deployHighlight, setDeployHighlight] = useState(false);
  const [ossWaitlistOpen, setOssWaitlistOpen] = useState(false);
  const [footerEmailCopied, setFooterEmailCopied] = useState(false);
  const [footerCopyStatus, setFooterCopyStatus] = useState('');
  const footerRef = useRef<HTMLElement>(null);
  const footerCopyTimerRef = useRef<number | null>(null);
  const deployHighlightTimerRef = useRef<number | null>(null);

  const { scrollYProgress, scrollY } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, { stiffness: 180, damping: 28, restDelta: 0.001 });
  const heroStageY = useTransform(scrollY, [0, 760], [0, -40]);
  const heroCopyY = useTransform(scrollY, [0, 680], [0, -30]);
  const heroCopyOpacity = useTransform(scrollY, [0, 520], [1, 0.25]);

  const { scrollYProgress: footerProgress } = useScroll({
    target: footerRef,
    offset: ['start end', 'end end'],
  });

  useEffect(() => {
    document.title = pick(
      'MuseDesk — 一个人，带一支专属你的 AI 团队',
      'MuseDesk — Run Your Own Dedicated AI Team',
    );
  }, [pick]);

  useEffect(() => {
    return () => {
      if (footerCopyTimerRef.current !== null) window.clearTimeout(footerCopyTimerRef.current);
      if (deployHighlightTimerRef.current !== null) window.clearTimeout(deployHighlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y < 96) setBarAway(false);
      else if (y > lastY + 8) setBarAway(true);
      else if (y < lastY - 8) setBarAway(false);
      lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    const sections = Array.from(document.querySelectorAll<HTMLElement>('section[data-mood]'));
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const nextMood = (entry.target as HTMLElement).dataset.mood as Mood | undefined;
            if (nextMood) setMood(nextMood);
          }
        });
      },
      { rootMargin: '-32% 0px -48% 0px', threshold: 0 },
    );
    sections.forEach((s) => io.observe(s));

    return () => {
      window.removeEventListener('scroll', onScroll);
      io.disconnect();
    };
  }, []);

  const handleOpenWaitlist = useCallback((scene: 'cloud_managed' | 'enterprise' | 'extra_hosts' = 'cloud_managed') => {
    const ev = new CustomEvent('musedesk:open-waitlist', {
      cancelable: true,
      detail: { scene },
    });
    const interceptedByCloud = !window.dispatchEvent(ev);
    if (!interceptedByCloud) {
      setOssWaitlistOpen(true);
    }
  }, []);

  const handleCopyFooterEmail = async () => {
    const ok = await copyTextWithFallback(CONTACT_EMAIL);
    if (!ok) return;
    if (footerCopyTimerRef.current !== null) window.clearTimeout(footerCopyTimerRef.current);
    setFooterEmailCopied(true);
    setFooterCopyStatus(pick(`已复制邮箱 ${CONTACT_EMAIL}`, `Copied ${CONTACT_EMAIL} to clipboard`));
    footerCopyTimerRef.current = window.setTimeout(() => {
      setFooterEmailCopied(false);
      footerCopyTimerRef.current = null;
    }, 2000);
  };

  const jumpToDeploy = useCallback((tab: 'host' | 'selfhost') => {
    setInstallTab(tab);
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('deploy')?.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start',
    });
    if (deployHighlightTimerRef.current !== null) {
      window.clearTimeout(deployHighlightTimerRef.current);
    }
    setDeployHighlight(true);
    deployHighlightTimerRef.current = window.setTimeout(() => {
      setDeployHighlight(false);
      deployHighlightTimerRef.current = null;
    }, 900);
  }, []);

  return (
    <div className="landing-shell md-landing relative" data-mood={mood}>
      <motion.div
        style={{ scaleX: smoothProgress, background: 'var(--mood-accent)' }}
        className="fixed top-0 right-0 left-0 z-[60] h-[2.5px] origin-left"
      />

      {/* Ambient Mood Orbs */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div
          className="animate-orb-a absolute -top-[12vw] -left-[12vw] h-[52vw] max-h-[720px] w-[52vw] max-w-[720px] rounded-full opacity-75 blur-[92px] transition-colors duration-1000"
          style={{ background: 'var(--mood-blob-a)' }}
        />
        <div
          className="animate-orb-b absolute -right-[10vw] -bottom-[10vw] h-[46vw] max-h-[640px] w-[46vw] max-w-[640px] rounded-full opacity-75 blur-[92px] transition-colors duration-1000"
          style={{ background: 'var(--mood-blob-b)' }}
        />
      </div>

      {/* Floating Top Bar */}
      <header
        className={`fixed top-4 right-0 left-0 z-50 mx-auto flex max-w-[1180px] items-center justify-between px-4 transition-all duration-500 sm:px-6 ${
          barAway ? 'pointer-events-none -translate-y-24 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <a
          href="#top"
          className="tactile-pill inline-flex h-11 items-center gap-2.5 bg-[var(--mood-surface)]/82 px-4 shadow-[0_8px_30px_-14px_rgba(0,0,0,0.18)] backdrop-blur-xl"
        >
          <img src="/logo.svg" alt="" width={28} height={28} className="rounded-lg" />
          <span className="text-[15.5px] font-bold tracking-tight">MuseDesk</span>
        </a>

        <div className="flex items-center gap-2 sm:gap-2.5">
          <LanguageSwitcher />
          <button
            type="button"
            data-track="cta_nav_waitlist"
            onClick={() => handleOpenWaitlist('cloud_managed')}
            className="tactile-pill hidden h-11 items-center bg-[var(--mood-surface)]/82 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl md:inline-flex"
          >
            {pick('免装云端版登记', 'Cloud Waitlist')}
          </button>
          <a
            href="https://github.com/Clycheng/MuseDesk"
            target="_blank"
            rel="noopener noreferrer"
            className="tactile-pill hidden h-11 items-center gap-2 bg-[var(--mood-surface)]/82 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl lg:inline-flex"
          >
            <Github size={16} />
            <span>GitHub</span>
          </a>
          <Link
            to="/use-cases"
            className="tactile-pill hidden h-11 items-center bg-[var(--mood-surface)]/82 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl lg:inline-flex"
          >
            {pick('实战场景', 'Use Cases')}
          </Link>
          <Link
            to="/vs"
            className="tactile-pill hidden h-11 items-center bg-[var(--mood-surface)]/82 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl md:inline-flex"
          >
            {pick('为什么选 MuseDesk', 'Why MuseDesk')}
          </Link>
          <Link
            to="/demo"
            className="tactile-pill hidden h-11 items-center bg-[var(--mood-surface)]/82 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl sm:inline-flex"
          >
            {pick('在线体验', 'Live Demo')}
          </Link>
          <Link
            to="/app"
            className="tactile-pill inline-flex h-11 items-center px-5 text-[14.5px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
            style={{ background: 'var(--mood-accent)' }}
          >
            {pick('进入工作台', 'Open App')}
          </Link>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* SCENE 1: HERO (Zero-Jargon AI Team Positioning + 1:1 Interactive Showcase) */}
        <section
          className="flex min-h-screen flex-col justify-between pt-26 pb-8 sm:pt-28"
          data-chapter="top"
          data-mood="blue"
        >
          <div className="mx-auto w-full max-w-[1180px] px-5 sm:px-6">
            <div className="my-auto grid items-center gap-10 lg:grid-cols-[0.96fr_1.04fr] lg:gap-11">
              <motion.div
                style={{ y: heroCopyY, opacity: heroCopyOpacity }}
                initial="hidden"
                animate="show"
                variants={{
                  hidden: {},
                  show: { transition: { staggerChildren: 0.08 } },
                }}
              >
                <motion.span
                  variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="pill-sheen mb-4.5 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                  style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                >
                  <Sparkles size={13} />
                  {pick('公测期工作台全功能免费开放', 'Open Beta · All Workbench Features Free')}
                </motion.span>

                <motion.h1
                  variants={{ hidden: { opacity: 0, y: 20 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="text-[clamp(38px,5.2vw,64px)] leading-[1.1] font-extrabold tracking-[-0.04em]"
                >
                  {pick('一个人，带一支', 'One person leading')}
                  <br />
                  <span className="animate-gradient-text bg-gradient-to-br from-[#0071e3] via-[#7d5bf2] to-[#0ea5e9] bg-clip-text text-transparent">
                    {pick('专属你的 AI 团队。', 'your own AI team.')}
                  </span>
                </motion.h1>

                <motion.p
                  variants={{ hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-5 max-w-[38ch] text-[clamp(16px,1.5vw,18.5px)] leading-relaxed text-[var(--ink-2)]"
                >
                  {pick(
                    '像管微信群一样带 AI 团队：调研、写稿、审查各司其职，关键一步等你拍板。文件全留本机，多项目彻底隔离。',
                    'Run your AI team like a group chat: research, writing, and review each in their lane, waiting for your sign-off on key decisions. Files stay local with strict project isolation.',
                  )}
                </motion.p>

                <motion.div
                  variants={{ hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-7 flex flex-wrap items-center gap-3"
                >
                  <Link
                    to="/demo"
                    data-track="cta_hero_demo"
                    className="tactile-pill inline-flex h-12 items-center px-6 text-[15px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
                    style={{ background: 'var(--mood-accent)' }}
                  >
                    {pick('免注册 30 秒体验', 'Try Free in 30s')}
                  </Link>
                  <Link
                    to="/app"
                    data-track="cta_hero_app"
                    className="tactile-pill inline-flex h-12 items-center bg-[var(--ink)] px-6 text-[15px] font-semibold text-[var(--mood-surface)]"
                  >
                    {pick('免费连接本机使用', 'Connect My Computer Free')}
                  </Link>
                  <a
                    href="/downloads/MuseDesk-android.apk"
                    download="MuseDesk-android.apk"
                    data-testid="landing-android-apk-download"
                    data-track="cta_hero_android_apk"
                    className="tactile-pill inline-flex h-12 items-center gap-2 border border-[var(--sep)] bg-[var(--mood-surface)]/90 px-5 text-[14.5px] font-semibold text-[var(--ink)] shadow-[0_8px_24px_-14px_rgba(0,0,0,0.2)] backdrop-blur-xl transition hover:border-[var(--mood-accent)]"
                  >
                    <Download size={16} />
                    <span>{pick('下载 Android App（APK）', 'Download Android APK')}</span>
                  </a>
                </motion.div>

                <motion.div
                  variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.5 } } }}
                  className="mt-4"
                >
                  <button
                    type="button"
                    data-track="cta_hero_waitlist"
                    onClick={() => handleOpenWaitlist('cloud_managed')}
                    className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold underline-offset-4 transition hover:underline"
                    style={{ color: 'var(--mood-accent)' }}
                  >
                    <span>{pick('不想折腾本机？登记免装云端版', 'Prefer zero local setup? Join the cloud waitlist')}</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </motion.div>

                <motion.div
                  variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.6 } } }}
                  className="mt-6 flex flex-wrap items-center gap-2 text-[12.5px] font-medium text-[var(--ink-2)]"
                >
                  {[
                    pick('单账号免费直连 5 台电脑', 'Up to 5 free paired machines'),
                    pick('关键步骤等你拍板确认', 'Human sign-off on key steps'),
                    pick('文件与账号凭证全留本机', 'Files & keys stay on your device'),
                  ].map((pill) => (
                    <span
                      key={pill}
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1"
                      style={{ background: 'var(--mood-block)' }}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--mood-accent)' }} />
                      <span>{pill}</span>
                    </span>
                  ))}
                </motion.div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ ...APPLE_SPRING, delay: 0.12 }}
                style={{ y: heroStageY }}
              >
                <AiTeamShowcase />
              </motion.div>
            </div>

            <div className="mt-10 flex flex-col items-center">
              <a
                href="#replay"
                className="mb-3 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]"
                style={{ background: 'var(--mood-block)' }}
              >
                <ArrowDown size={13} />
                <span>{pick('向下浏览，看清团队协作与开放方式', 'Scroll down to explore workflows & open access')}</span>
              </a>

              <div
                style={{ color: 'color-mix(in srgb, var(--ink) 7.5%, transparent)' }}
                className="overflow-hidden text-center text-[clamp(52px,12.2vw,166px)] leading-[0.88] font-extrabold tracking-[-0.055em] select-none"
                aria-hidden="true"
              >
                {WORDMARK_LETTERS.map((ch, i) => (
                  <HeroWordmarkLetter key={`${ch}-${i}`} char={ch} index={i} heroScroll={scrollY} />
                ))}
              </div>
            </div>
          </div>
        </section>

        <InteractiveScenarioReplay />
        <UserPathsSection onJumpToDeploy={jumpToDeploy} />
        <CoreFlowScene />
        <MemoryStackScene />
        <DeviceMorphScene />
        <FeatureDeckScene />
        <HubShowcaseSection />

        {/* Cloud Two-Card Transparent Open Access & In-Page Waitlist Slot */}
        <LandingExtensionSlot />

        {/* CLI & Docker Self-Hosting placed cleanly at the bottom */}
        <LandingDeploySection
          installTab={installTab}
          onSelectInstallTab={setInstallTab}
          deployHighlight={deployHighlight}
          onOpenWaitlist={() => handleOpenWaitlist('cloud_managed')}
        />
      </main>

      <footer
        id="landing-footer"
        ref={footerRef}
        className="relative z-10 border-t border-black/6 pt-12 pb-16 dark:border-white/10"
      >
        <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
          <span className="sr-only" aria-live="polite">
            {footerCopyStatus}
          </span>
          <div className="flex flex-wrap items-center justify-between gap-4 text-[13.5px] text-[var(--ink-2)]">
            <div className="flex flex-wrap items-center gap-2.5 font-semibold text-[var(--ink)]">
              <img src="/logo.svg" alt="" width={24} height={24} className="rounded-md" />
              <span>MuseDesk</span>
              <span className="font-normal text-[var(--ink-2)]">
                · {pick('一个人，带一支专属你的 AI 团队', 'Run your own dedicated AI team')}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
              <button
                type="button"
                onClick={() => handleOpenWaitlist('cloud_managed')}
                className="hover:text-[var(--ink)]"
              >
                {pick('免装云端登记', 'Cloud Waitlist')}
              </button>
              <Link to="/app" className="hover:text-[var(--ink)]">
                {pick('工作台', 'Workbench')}
              </Link>
              <Link to="/demo" className="hover:text-[var(--ink)]">
                {pick('在线体验', 'Demo')}
              </Link>
              <Link to="/use-cases" className="hover:text-[var(--ink)]">
                {pick('实战场景', 'Use Cases')}
              </Link>
              <Link to="/vs" className="hover:text-[var(--ink)]">
                {pick('方案对比', 'Compare')}
              </Link>
              <a
                href="https://github.com/Clycheng/MuseDesk"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[var(--ink)]"
              >
                GitHub
              </a>
              <a
                href="https://github.com/Clycheng/MuseDesk/blob/main/LICENSE"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[var(--ink)]"
              >
                PolyForm 1.0.0
              </a>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-[13px] font-medium text-[var(--ink)]">
                  <Mail size={13} style={{ color: 'var(--mood-accent)' }} />
                  <span>{CONTACT_EMAIL}</span>
                </span>
                <button
                  type="button"
                  onClick={handleCopyFooterEmail}
                  aria-label={pick('复制联系邮箱', 'Copy contact email')}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold text-[var(--ink)] transition hover:opacity-85"
                  style={{ background: 'var(--mood-block)' }}
                >
                  {footerEmailCopied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{footerEmailCopied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
                </button>
              </span>
            </div>
          </div>

          <div
            style={{ color: 'color-mix(in srgb, var(--ink) 8%, transparent)' }}
            className="mt-10 overflow-hidden text-center text-[clamp(52px,13vw,182px)] leading-[0.86] font-extrabold tracking-[-0.055em] select-none"
            aria-hidden="true"
          >
            {WORDMARK_LETTERS.map((ch, i) => (
              <FooterWordmarkLetter key={`f-${ch}-${i}`} char={ch} index={i} footerProgress={footerProgress} />
            ))}
          </div>
        </div>
      </footer>

      <OssWaitlistFallbackModal open={ossWaitlistOpen} onClose={() => setOssWaitlistOpen(false)} />
      <ScrollRulerRail stops={RAIL_STOPS} footerId="landing-footer" />
    </div>
  );
}
