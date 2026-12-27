import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { ArrowDown, Check, Copy, Github, Mail, Sparkles, Terminal } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { CONTACT_EMAIL, buildContactMailto, copyTextWithFallback } from '@/lib/contact';
import {
  buildFallbackWindowsCommand,
  detectDefaultInstallPlatform,
  type InstallPlatform,
} from '@/lib/installPlatform';
import { HeroLiveDemo } from '@/components/HeroLiveDemo';
import { InstallPlatformTabs } from '@/components/InstallPlatformTabs';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { UserPathsSection } from '@/components/landing/UserPathsSection';
import { CoreFlowScene } from '@/components/landing/CoreFlowScene';
import { DeviceMorphScene } from '@/components/landing/DeviceMorphScene';
import { MemoryStackScene } from '@/components/landing/MemoryStackScene';
import { FeatureDeckScene } from '@/components/landing/FeatureDeckScene';
import { ScrollRulerRail, type RailStop } from '@/components/landing/ScrollRulerRail';
import { LandingExtensionSlot } from '@/plugins/edition';
import { useT } from '@/lib/i18n';
import '@/styles/landing-choreo.css';

type Mood = 'blue' | 'violet' | 'teal' | 'amber';

const WORDMARK_LETTERS = [...'MuseDesk'];

const RAIL_STOPS: RailStop[] = [
  { id: 'paths', labelZh: '选择入口', labelEn: 'Get Started' },
  { id: 'core', labelZh: '工程与热切', labelEn: 'Engine' },
  { id: 'memory', labelZh: '三层记忆', labelEn: 'Memory' },
  { id: 'platforms', labelZh: '远程与安全', labelEn: 'Remote & Local' },
  { id: 'features', labelZh: '核心能力', labelEn: 'Capabilities' },
  { id: 'deploy', labelZh: '快速接入', labelEn: 'Deploy' },
];

function HeroWordmarkLetter({ char, index, heroScroll }: { char: string; index: number; heroScroll: ReturnType<typeof useScroll>['scrollY'] }) {
  // Staggered parallax lift inspired by FlClash's letter-by-letter hero exit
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
  const { locale, pick } = useT();
  const [mood, setMood] = useState<Mood>('blue');
  const [barAway, setBarAway] = useState(false);
  const [installTab, setInstallTab] = useState<'host' | 'selfhost'>('host');
  const [installPlatform, setInstallPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [deployHighlight, setDeployHighlight] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [footerEmailCopied, setFooterEmailCopied] = useState(false);
  const [footerCopyStatus, setFooterCopyStatus] = useState('');
  const footerRef = useRef<HTMLElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const footerCopyTimerRef = useRef<number | null>(null);
  const deployHighlightTimerRef = useRef<number | null>(null);

  const { scrollYProgress, scrollY } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, { stiffness: 180, damping: 28, restDelta: 0.001 });
  const heroStageY = useTransform(scrollY, [0, 760], [0, -52]);
  const heroCopyY = useTransform(scrollY, [0, 680], [0, -34]);
  const heroCopyOpacity = useTransform(scrollY, [0, 520], [1, 0.25]);

  const { scrollYProgress: footerProgress } = useScroll({
    target: footerRef,
    offset: ['start end', 'end end'],
  });

  useEffect(() => {
    document.title = pick(
      'MuseDesk — 个人与组织云端 AI 工作台',
      'MuseDesk — Cloud AI Workbench for Individuals & Teams',
    );
  }, [pick]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (footerCopyTimerRef.current !== null) window.clearTimeout(footerCopyTimerRef.current);
      if (deployHighlightTimerRef.current !== null) window.clearTimeout(deployHighlightTimerRef.current);
    };
  }, []);

  // Auto-hide top bar on scroll-down past hero, reveal cleanly on scroll-up; track active section mood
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

  const handleSelectInstallTab = (nextTab: 'host' | 'selfhost') => {
    setInstallTab(nextTab);
    resetCopyState();
  };

  const handleSelectInstallPlatform = (nextPlatform: InstallPlatform) => {
    setInstallPlatform(nextPlatform);
    resetCopyState();
  };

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
    resetCopyState();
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

  const changelog = [
    {
      ver: 'v0.6.7',
      date: '2026-12-27',
      items: [
        pick(
          '上线多空间硬隔离，一台电脑里公私项目的记忆、共享文档与跨会话通知严格分开，互不串味。',
          'Added hard multi-workspace isolation so memories, shared docs, and cross-thread alerts stay strictly separated per project.',
        ),
        pick(
          '升级本地 SQLite FTS5 双通道中文检索，侧栏支持直接查看、筛选与删除已存工作记忆。',
          'Upgraded local SQLite FTS5 search for Chinese and English, with a sidebar to inspect, filter, and delete saved memories.',
        ),
      ],
    },
    {
      ver: 'v0.6.6',
      date: '2026-12-27',
      items: [
        pick(
          '上线平台秘书，经你确认审批卡片即可批量创建 AI 员工与项目群，省去逐项手动配置。',
          'Launched the Platform Secretary to batch-create AI agents and project threads behind explicit approval cards.',
        ),
        pick(
          '加固群聊并发稳定性：拦截误触发艾特、补齐可续费阶段检查点，并支持一键导出脱敏诊断包。',
          'Hardened group concurrency with mention guards, renewable checkpoints, and one-click redacted diagnostic exports.',
        ),
      ],
    },
    {
      ver: 'v0.6.0 – v0.6.5',
      date: '2026-12-25 – 12-26',
      items: [
        pick(
          '打通 DeepSeek / Kimi 等兼容 API 与任意本机插件 CLI，补齐 Windows 原生支持与网页一键原地升级。',
          'Added DeepSeek/Kimi compatible APIs and custom plugin CLIs alongside native Windows support and one-click in-place upgrades.',
        ),
        pick(
          '上线 AI 员工创生、自动化项目群与单机防多账号串库保护，支持消息分级提醒与快速标已读。',
          'Shipped AI agent onboarding, automated project threads, single-host account isolation, and tiered unread alerts.',
        ),
      ],
    },
  ];

  return (
    <div className="landing-shell md-landing relative" data-mood={mood}>
      {/* Top Hairline Scroll Progress Bar */}
      <motion.div
        style={{ scaleX: smoothProgress, background: 'var(--mood-accent)' }}
        className="fixed top-0 right-0 left-0 z-[60] h-[2.5px] origin-left"
      />

      {/* MuseDesk Signature Living Ambient Mood Blobs */}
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

      {/* Auto-Hiding Floating Apple Top Bar */}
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
          <a
            href="#paths"
            className="tactile-pill hidden h-11 items-center bg-[var(--mood-surface)]/82 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl md:inline-flex"
          >
            {pick('托管与企业合作', 'Managed & Teams')}
          </a>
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
        {/* SCENE 1: HERO (Original MuseDesk Palette + Parallax Letter Exit) */}
        <section
          className="flex min-h-screen flex-col justify-between pt-26 pb-8 sm:pt-28"
          data-chapter="top"
          data-mood="blue"
        >
          <div className="mx-auto w-full max-w-[1180px] px-5 sm:px-6">
            <div className="my-auto grid items-center gap-10 lg:grid-cols-[1.04fr_0.96fr] lg:gap-12">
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
                  {pick('个人与组织云端 AI 工作台', 'Cloud AI Workbench for Individuals & Teams')}
                </motion.span>

                <motion.h1
                  variants={{ hidden: { opacity: 0, y: 20 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="text-[clamp(44px,6vw,74px)] leading-[1.06] font-extrabold tracking-[-0.04em]"
                >
                  {pick('多端合一，', 'Every terminal unified,')}
                  <br />
                  <span className="animate-gradient-text bg-gradient-to-br from-[#0071e3] via-[#7d5bf2] to-[#0ea5e9] bg-clip-text text-transparent">
                    {pick('共享思路。', 'one shared mind.')}
                  </span>
                </motion.h1>

                <motion.p
                  variants={{ hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-5 max-w-[44ch] text-[clamp(16.5px,1.6vw,19px)] leading-relaxed text-[var(--ink-2)]"
                >
                  {pick(
                    '面向个人与小团队的云端 AI 工作台。不想折腾服务器或命令行，可直接联系我们配好主机、模型池和账号上手使用；本机接入免费支持 Claude Code、Codex、Antigravity，也支持 DeepSeek / Kimi 等兼容 API 与本机插件 CLI，长对话留住规矩，代码和密钥仍留在本机。',
                    'A cloud AI workbench for individuals and small teams. Prefer zero setup? Email us to configure your host, model pool, and accounts. Connect your own machine for free with Claude Code, Codex, Antigravity, DeepSeek/Kimi compatible APIs, or local plugin CLIs—while code and keys stay local.',
                  )}
                </motion.p>

                <motion.div
                  variants={{ hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-7 flex flex-wrap items-center gap-3"
                >
                  <Link
                    to="/app"
                    className="tactile-pill inline-flex h-12 items-center px-6 text-[15px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
                    style={{ background: 'var(--mood-accent)' }}
                  >
                    {pick('进入工作台', 'Open Workbench')}
                  </Link>
                  <a
                    href="#paths"
                    className="tactile-pill inline-flex h-12 items-center bg-[var(--ink)] px-6 text-[15px] font-semibold text-[var(--mood-surface)]"
                  >
                    {pick('托管与企业合作', 'Managed & Teams')}
                  </a>
                  <Link
                    to="/demo"
                    className="tactile-pill inline-flex h-12 items-center px-6 text-[15px] font-semibold text-[var(--ink)]"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {pick('在线体验', 'Live Demo')}
                  </Link>
                </motion.div>

                <motion.div
                  variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.6 } } }}
                  className="mt-6 flex flex-wrap items-center gap-2 text-[12.5px] font-medium text-[var(--ink-2)]"
                >
                  {[
                    locale === 'zh-CN' ? '支持个人与企业代配上手' : 'Managed Setup for Solo & Teams',
                    locale === 'zh-CN' ? '免费连本机 CLI、兼容 API 与插件引擎' : 'Local CLIs, Compatible APIs & Plugins',
                    locale === 'zh-CN' ? '支持开源 Docker 自部署' : 'Open-Source Docker Self-Host',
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

              {/* Live Auto-Playing Product Walkthrough Stage */}
              <motion.div
                initial={{ opacity: 0, y: 28, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ ...APPLE_SPRING, delay: 0.14 }}
                style={{ y: heroStageY }}
              >
                <HeroLiveDemo />
              </motion.div>
            </div>

            {/* Scroll Prompt + Staggered-Parallax Brand Wordmark */}
            <div className="mt-10 flex flex-col items-center">
              <a
                href="#paths"
                className="mb-3 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]"
                style={{ background: 'var(--mood-block)' }}
              >
                <ArrowDown size={13} />
                <span>{pick('向下滚动，先选你的上手方式', 'Scroll down to choose your starting point')}</span>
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

        {/* FOUR USER ENTRY PATHS (Managed Setup & Self-Serve) */}
        <UserPathsSection onJumpToDeploy={jumpToDeploy} />

        {/* SCENE 2 & 3: STICKY ENGINEERING OPENING + PLAIN HOT-SWAP ENGINE + DRIFT STRIP */}
        <CoreFlowScene />

        {/* SCENE 4: STICKY 3D ISOMETRIC EXPLODED ANTI-AMNESIA MEMORY STACK */}
        <MemoryStackScene />

        {/* SCENE 5: STICKY REMOTE CONTROL & LOCAL-FIRST DEVICE MORPH */}
        <DeviceMorphScene />

        {/* SCENE 6: STICKY 5-CARD 3D PERSPECTIVE FEATURE DECK */}
        <FeatureDeckScene />

        {/* SCENE 7: QUICK DEPLOY + CHANGELOG */}
        <section id="deploy" data-mood="blue" data-chapter="deploy" className="py-22 sm:py-28">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <div className="grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
              <div>
                <span
                  className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                  style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                >
                  {pick('快速接入', 'Quick Start')}
                </span>
                <h2 className="mt-4 text-[clamp(30px,3.8vw,48px)] leading-[1.12] font-extrabold tracking-[-0.035em]">
                  {pick('一条命令连本机，', 'One command to pair your host,')}
                  <br />
                  {pick('一套开源自部署。', 'one stack to self-host.')}
                </h2>
                <p className="mt-3 max-w-[44ch] text-[16px] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '运行一条安装命令就能把 macOS、Linux 或 Windows 主机配对到工作台；也可以克隆开源仓库，用 Docker Compose 完整部署到自己的服务器上。',
                    'Run one command to pair your macOS, Linux, or Windows workstation, or clone the open-source repository and run the full stack on your own server with Docker Compose.',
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

              {/* Command Card */}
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
                      onClick={() => handleSelectInstallTab('host')}
                      className="md-seg"
                    >
                      {pick('连接本机节点', 'Connect Host')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={installTab === 'selfhost'}
                      onClick={() => handleSelectInstallTab('selfhost')}
                      className="md-seg"
                    >
                      {pick('私有化部署', 'Self-Host')}
                    </button>
                  </div>

                  {installTab === 'host' ? (
                    <InstallPlatformTabs
                      variant="landing"
                      value={installPlatform}
                      onChange={handleSelectInstallPlatform}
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
                    {installTab === 'host' && installPlatform === 'windows' ? (
                      <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-sky-400">
                        {'PS> '}
                      </span>
                    ) : (
                      <span data-testid="install-command-prompt" aria-hidden="true" className="select-none text-zinc-400">
                        {'$ '}
                      </span>
                    )}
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
                    {pick(
                      '当前浏览器限制自动复制，请手动选中上方命令复制。',
                      'Clipboard access is unavailable here. Please select and copy the command above manually.',
                    )}
                  </p>
                )}

                <p className="mt-3.5 text-[13px] leading-relaxed text-[var(--ink-2)]">
                  {installTab === 'host'
                    ? pick(
                        '安装脚本会下载单个静态程序，仅使用 443 端口出站连接，不开启任何公网入站端口。',
                        'Downloads a single static binary using outbound HTTPS :443 only—no public ports or inbound firewall rules.',
                      )
                    : pick(
                        '包含 Go 中继服务与 React 工作台，可通过 MUSEDESK_ACCESS_TOKEN 单独使用，无需注册账号。',
                        'Includes the Go relay server and React UI, secured by MUSEDESK_ACCESS_TOKEN with zero account signup required.',
                      )}
                </p>

                <div className="mt-4 border-t border-black/6 pt-3.5 dark:border-white/10">
                  <a
                    href="#paths"
                    className="inline-flex items-center text-[13px] font-semibold hover:underline"
                    style={{ color: 'var(--mood-accent)' }}
                  >
                    {pick(
                      '不想自己配环境？查看托管与企业代配 →',
                      'Prefer not to configure servers? See managed & team setup →',
                    )}
                  </a>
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
                  <article
                    key={rel.ver}
                    className="rounded-[24px] p-5"
                    style={{ background: 'var(--mood-surface)' }}
                  >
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

            <LandingExtensionSlot />
          </div>
        </section>
      </main>

      {/* Footer with Staggered-Rise Brand Wordmark */}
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
                · {pick('个人与组织云端 AI 工作台', 'Cloud AI Workbench for Individuals & Teams')}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
              <a href="#paths" className="hover:text-[var(--ink)]">
                {pick('托管与合作', 'Managed & Teams')}
              </a>
              <Link to="/app" className="hover:text-[var(--ink)]">{pick('工作台', 'Workbench')}</Link>
              <Link to="/demo" className="hover:text-[var(--ink)]">{pick('在线体验', 'Demo')}</Link>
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
                <a
                  href={buildContactMailto('enterprise', locale)}
                  className="inline-flex items-center gap-1 font-mono text-[13px] font-medium text-[var(--ink)] hover:underline"
                >
                  <Mail size={13} style={{ color: 'var(--mood-accent)' }} />
                  <span>{CONTACT_EMAIL}</span>
                </a>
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

      {/* Floating Bottom Tick-Ruler Scroll Navigation Rail */}
      <ScrollRulerRail stops={RAIL_STOPS} footerId="landing-footer" />
    </div>
  );
}
