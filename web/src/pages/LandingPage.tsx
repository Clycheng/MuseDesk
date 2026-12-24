import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { Check, Copy, Github, Sparkles } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { ArchitectureFlow } from '@/components/ArchitectureFlow';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { PainPointShowcase } from '@/components/PainPointShowcase';
import { PrivacyShowcase } from '@/components/PrivacyShowcase';
import { LandingExtensionSlot } from '@/plugins/edition';
import { useT } from '@/lib/i18n';
import { getLandingCopy, type HeroEngine } from '@/lib/landingContent';

type Mood = 'blue' | 'violet' | 'teal' | 'amber';

const ISLAND_KEYS = ['hero.island0', 'hero.island1', 'hero.island2'] as const;

export function LandingPage() {
  const [mood, setMood] = useState<Mood>('blue');
  const [chapter, setChapter] = useState('top');
  const [pastHero, setPastHero] = useState(false);

  const { t, locale } = useT();
  const copy = getLandingCopy(locale);
  const [heroEng, setHeroEng] = useState<HeroEngine>('antigravity');
  const [islandIdx, setIslandIdx] = useState(0);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [mockApproved, setMockApproved] = useState(false);
  const [activeCard, setActiveCard] = useState(0);
  const [installTab, setInstallTab] = useState<'host' | 'selfhost'>('host');
  const [copied, setCopied] = useState(false);

  const { scrollYProgress, scrollY } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, { stiffness: 180, damping: 28, restDelta: 0.001 });
  const heroStageY = useTransform(scrollY, [0, 700], [0, -42]);
  const heroWatermarkX = useTransform(scrollY, [0, 900], [0, -70]);
  const heroWatermarkOpacity = useTransform(scrollY, [0, 550], [1, 0.35]);

  useEffect(() => {
    document.title = locale === 'zh-CN' ? 'MuseDesk — 一个面板，指挥你的 AI 开发团队' : 'MuseDesk — Command Your AI Dev Team From One Workspace';
  }, [locale]);

  // Auto-cycle Dynamic Island pill smoothly on landing hero
  useEffect(() => {
    const id = window.setInterval(() => {
      setIslandIdx((i) => (i + 1) % ISLAND_KEYS.length);
    }, 4200);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > window.innerHeight * 0.52);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    const sections = Array.from(document.querySelectorAll<HTMLElement>('section[data-mood]'));
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            const el = e.target as HTMLElement;
            setMood((el.dataset.mood as Mood) || 'blue');
            setChapter(el.dataset.chapter || 'top');
          }
        });
      },
      { rootMargin: '-35% 0px -45% 0px', threshold: 0 },
    );
    sections.forEach((s) => io.observe(s));
    return () => {
      window.removeEventListener('scroll', onScroll);
      io.disconnect();
    };
  }, []);

  const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http') ? window.location.origin : 'https://musedesk.cc';
  const installCmd =
    installTab === 'host'
      ? `curl -fsSL ${origin}/install.sh | sh -s -- --pair YOUR_PAIR_CODE`
      : 'git clone https://github.com/Clycheng/MuseDesk.git && cd MuseDesk/deploy && cp .env.example .env && docker compose up -d';

  const handleCopy = () => {
    navigator.clipboard?.writeText(installCmd).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="landing-shell relative overflow-x-hidden" data-mood={mood}>
      {/* Top Hairline Scroll Progress Bar */}
      <motion.div
        style={{ scaleX: smoothProgress, background: 'var(--mood-accent)' }}
        className="fixed top-0 right-0 left-0 z-[60] h-[2.5px] origin-left"
      />

      {/* Ambient Living Mood Blobs */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div
          className="animate-orb-a absolute -top-[12vw] -left-[12vw] h-[52vw] max-h-[720px] w-[52vw] max-w-[720px] rounded-full opacity-75 blur-[90px] transition-colors duration-1000"
          style={{ background: 'var(--mood-blob-a)' }}
        />
        <div
          className="animate-orb-b absolute -right-[10vw] -bottom-[10vw] h-[46vw] max-h-[640px] w-[46vw] max-w-[640px] rounded-full opacity-75 blur-[90px] transition-colors duration-1000"
          style={{ background: 'var(--mood-blob-b)' }}
        />
      </div>

      {/* Floating Apple Top Bar (glides away on scroll) */}
      <header
        className={`fixed top-4.5 right-0 left-0 z-50 mx-auto flex max-w-[1180px] items-center justify-between px-4 transition-all duration-500 sm:px-6 ${
          pastHero ? 'pointer-events-none -translate-y-24 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <a
          href="#top"
          className="tactile-pill inline-flex h-11.5 items-center gap-2.5 bg-[var(--mood-surface)]/80 px-4 shadow-[0_8px_30px_-14px_rgba(0,0,0,0.18)] backdrop-blur-xl"
        >
          <img src="/logo.svg" alt="" width={30} height={30} className="rounded-lg" />
          <span className="text-[16px] font-bold tracking-tight">MuseDesk</span>
        </a>

        <div className="flex items-center gap-2.5">
          <LanguageSwitcher />
          <a
            href="https://github.com/Clycheng/MuseDesk"
            target="_blank"
            rel="noopener noreferrer"
            className="tactile-pill hidden h-11.5 items-center gap-2 bg-[var(--mood-surface)]/80 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl sm:inline-flex"
          >
            <Github size={16} /> {t('hero.ctaGithub')}
          </a>
          <Link
            to="/demo"
            className="tactile-pill hidden h-11.5 items-center bg-[var(--mood-surface)]/80 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl sm:inline-flex"
          >
            {t('nav.demo')}
          </Link>
          <Link
            to="/app"
            className="tactile-pill inline-flex h-11.5 items-center px-5.5 text-[15px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
            style={{ background: 'var(--mood-accent)' }}
          >
            {t('nav.openApp')}
          </Link>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* HERO */}
        <section className="flex min-h-screen flex-col justify-between pt-28 pb-9" data-chapter="top" data-mood="blue">
          <div className="mx-auto w-full max-w-[1180px] px-5 sm:px-6">
            <div className="my-auto grid items-center gap-12 lg:grid-cols-[1.06fr_0.94fr]">
              <motion.div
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
                  {t('hero.badge')}
                </motion.span>
                <motion.h1
                  variants={{ hidden: { opacity: 0, y: 20 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="text-[clamp(40px,5.6vw,68px)] leading-[1.06] font-extrabold tracking-[-0.04em]"
                >
                  {t('hero.title1')}
                  <br />
                  <span className="animate-gradient-text bg-gradient-to-br from-[#0071e3] via-[#7d5bf2] to-[#0ea5e9] bg-clip-text text-transparent">
                    {t('hero.title2')}
                  </span>
                </motion.h1>
                <motion.p
                  variants={{ hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-5.5 max-w-[48ch] text-[clamp(17px,1.8vw,20px)] leading-relaxed text-[var(--ink-2)]"
                >
                  {t('hero.subtitle')}
                </motion.p>
                <motion.div
                  variants={{ hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-8 flex flex-wrap items-center gap-3"
                >
                  <Link
                    to="/app"
                    className="tactile-pill inline-flex h-12 items-center px-6 text-[15px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
                    style={{ background: 'var(--mood-accent)' }}
                  >
                    {t('hero.ctaPrimary')}
                  </Link>
                  <Link
                    to="/demo"
                    className="tactile-pill inline-flex h-12 items-center px-6 text-[15px] font-semibold"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    {t('hero.ctaDemo')}
                  </Link>
                  <a
                    href="#deploy"
                    className="tactile-pill inline-flex h-12 items-center bg-[var(--ink)] px-6 text-[15px] font-semibold text-[var(--mood-surface)]"
                  >
                    {t('nav.deploy')}
                  </a>
                </motion.div>
                <motion.div
                  variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.6 } } }}
                  className="mt-5 flex flex-wrap gap-3 text-[13px] text-[var(--ink-2)]"
                >
                  <span>React 19 + Go Gin</span>
                  <span>·</span>
                  <span>{locale === 'zh-CN' ? '6MB 静态节点 · 443 端口出站' : '6MB Static Daemon · Outbound :443'}</span>
                  <span>·</span>
                  <span>PolyForm Noncommercial 1.0.0</span>
                </motion.div>
              </motion.div>

              {/* Interactive Hero Workbench Stage with Parallax & Liquid Dynamic Island */}
              <motion.div
                initial={{ opacity: 0, y: 28, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ ...APPLE_SPRING, delay: 0.14 }}
                style={{ y: heroStageY }}
                className="tactile-card rounded-[34px] bg-[var(--mood-surface)]/90 p-5.5 shadow-[0_34px_80px_-28px_rgba(0,0,0,0.22)] backdrop-blur-2xl"
              >
                <motion.button
                  layout
                  transition={APPLE_SPRING}
                  type="button"
                  onClick={() => setIslandIdx((i) => (i + 1) % ISLAND_KEYS.length)}
                  title={locale === 'zh-CN' ? '点击切换实时状态预览' : 'Click to cycle live status preview'}
                  className="mx-auto mb-4.5 flex items-center gap-3 rounded-full bg-[#0c0d12] px-4 py-2 text-[13px] font-medium text-white shadow-[0_14px_30px_-12px_rgba(0,0,0,0.45)] transition hover:scale-[1.03] active:scale-[0.97]"
                >
                  <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                    <span className="radar-ring absolute inset-0 rounded-full bg-[#28c840]" />
                    <span className="relative h-2 w-2 rounded-full bg-[#28c840]" />
                  </span>
                  <AnimatePresence mode="wait">
                    <motion.span
                      key={islandIdx}
                      initial={{ opacity: 0, y: 6, filter: 'blur(3px)' }}
                      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                      exit={{ opacity: 0, y: -6, filter: 'blur(3px)' }}
                      transition={{ duration: 0.22 }}
                      className="whitespace-nowrap"
                    >
                      {t(ISLAND_KEYS[islandIdx])}
                    </motion.span>
                  </AnimatePresence>
                  <span className="inline-flex h-3 items-end gap-0.5 border-l border-white/15 pl-2.5" aria-hidden="true">
                    <i className="eq-bar block h-3 w-0.5 rounded-full bg-[#ff9f0a]" />
                    <i className="eq-bar block h-3 w-0.5 rounded-full bg-[#40c8e0]" />
                    <i className="eq-bar block h-3 w-0.5 rounded-full bg-[#7d7aff]" />
                  </span>
                </motion.button>

                <div className="mb-4 grid grid-cols-3 gap-1 rounded-2xl p-1" style={{ background: 'var(--mood-block)' }}>
                  {(
                    [
                      ['antigravity', 'Antigravity'],
                      ['codex', 'Codex'],
                      ['claude', 'Claude Code'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setHeroEng(id)}
                      className={`relative rounded-xl py-2 text-[13px] font-semibold transition ${
                        heroEng === id ? 'text-[var(--ink)]' : 'text-[var(--ink-2)]'
                      }`}
                    >
                      {heroEng === id && (
                        <motion.span
                          layoutId="hero-seg-pill"
                          transition={APPLE_SPRING}
                          className="absolute inset-0 rounded-xl shadow-xs"
                          style={{ background: 'var(--mood-surface)' }}
                        />
                      )}
                      <span className="relative z-10">{label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex min-h-[235px] flex-col gap-2.5">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={heroEng}
                      initial="hidden"
                      animate="show"
                      exit="exit"
                      variants={{
                        hidden: {},
                        show: { transition: { staggerChildren: 0.1 } },
                        exit: { opacity: 0, y: -6, transition: { duration: 0.16 } },
                      }}
                      className="flex flex-col gap-2.5"
                    >
                      {copy.heroDemos[heroEng].map((m, i) =>
                        m.role === 'user' ? (
                          <motion.div
                            key={i}
                            variants={{
                              hidden: { opacity: 0, y: 10, scale: 0.96 },
                              show: { opacity: 1, y: 0, scale: 1, transition: APPLE_SPRING },
                            }}
                            className="max-w-[84%] self-end rounded-[20px] rounded-br-md px-4 py-3 text-[14px] leading-relaxed text-white shadow-sm"
                            style={{ background: 'var(--mood-accent)' }}
                          >
                            {m.text}
                          </motion.div>
                        ) : (
                          <motion.div
                            key={i}
                            variants={{
                              hidden: { opacity: 0, y: 12, scale: 0.96 },
                              show: { opacity: 1, y: 0, scale: 1, transition: APPLE_SPRING },
                            }}
                            className="max-w-[92%] self-start rounded-[20px] rounded-bl-md px-4 py-3 text-[14px] leading-relaxed"
                            style={{ background: 'var(--mood-block)' }}
                          >
                            <div className="mb-1 flex items-center gap-2 text-xs font-bold">
                              <span>{m.who}</span>
                              <span
                                className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]"
                                style={{ background: 'var(--mood-surface)' }}
                              >
                                {m.chip}
                              </span>
                            </div>
                            {m.cite && (
                              <motion.div
                                initial={{ opacity: 0, scale: 0.92 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ ...APPLE_SPRING, delay: 0.18 }}
                                className="pill-sheen mb-1.5 inline-flex rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-300"
                              >
                                {m.cite}
                              </motion.div>
                            )}
                            <div>{m.text}</div>
                          </motion.div>
                        ),
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>
            </div>

            <motion.div
              style={{
                x: heroWatermarkX,
                opacity: heroWatermarkOpacity,
                color: 'color-mix(in srgb, var(--ink) 7%, transparent)',
              }}
              className="mt-10 text-center text-[clamp(56px,12.5vw,168px)] leading-[0.88] font-extrabold tracking-[-0.055em] select-none"
              aria-hidden="true"
            >
              MuseDesk
            </motion.div>
          </div>
        </section>

        {/* SECTION 1: BEFORE vs AFTER VISUAL ANIMATION SHOWCASE (A + C) */}
        <section id="why" className="py-24 sm:py-28" data-chapter="why" data-mood="violet">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <span
              className="mb-4 inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
              style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
            >
              {t('pain.eyebrow')}
            </span>
            <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
              {t('pain.heading1')}
              <br />
              {t('pain.heading2')}
            </h2>
            <p className="mt-3 max-w-[54ch] text-[clamp(16px,1.8vw,19px)] text-[var(--ink-2)]">
              {t('pain.sub')}
            </p>

            <PainPointShowcase />

            {/* Live Interactive Architecture Engine Flow */}
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={APPLE_SPRING}
              className="mt-16"
            >
              <div className="mb-2 text-sm font-bold" style={{ color: 'var(--mood-accent)' }}>
                {copy.archSub}
              </div>
              <ArchitectureFlow />
            </motion.div>
          </div>
        </section>

        {/* SECTION 2: CROSS-DEVICE MORPH */}
        <section id="surface" className="py-28" data-chapter="surface" data-mood="blue">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-5">
              <div>
                <span
                  className="mb-4 inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                  style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                >
                  {copy.surfaceEyebrow}
                </span>
                <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
                  {copy.surfaceTitle}
                </h2>
              </div>

              <div className="inline-flex gap-1 rounded-full p-1.5" style={{ background: 'var(--mood-block)' }}>
                {(
                  [
                    ['desktop', copy.surfaceDesktop],
                    ['mobile', copy.surfaceMobile],
                  ] as const
                ).map(([dev, label]) => (
                  <button
                    key={dev}
                    type="button"
                    onClick={() => setDevice(dev)}
                    className={`relative rounded-full px-5 py-2.5 text-sm font-semibold transition ${
                      device === dev ? 'text-[var(--ink)]' : 'text-[var(--ink-2)]'
                    }`}
                  >
                    {device === dev && (
                      <motion.span
                        layoutId="dev-pill"
                        transition={APPLE_SPRING}
                        className="absolute inset-0 rounded-full shadow-md"
                        style={{ background: 'var(--mood-surface)' }}
                      />
                    )}
                    <span className="relative z-10">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-center">
              <motion.div
                layout
                transition={APPLE_SPRING}
                className="w-full overflow-hidden shadow-[0_34px_80px_-28px_rgba(0,0,0,0.2)]"
                style={{
                  background: 'var(--mood-surface)',
                  maxWidth: device === 'mobile' ? 390 : 1180,
                  borderRadius: device === 'mobile' ? 44 : 32,
                  padding: device === 'mobile' ? 16 : 20,
                }}
              >
                <div className={`grid gap-4 ${device === 'desktop' ? 'md:grid-cols-[230px_minmax(0,1fr)]' : 'grid-cols-1'}`}>
                  {device === 'desktop' && (
                    <div className="hidden flex-col gap-2 rounded-[22px] p-3.5 md:flex" style={{ background: 'var(--mood-block)' }}>
                      <div className="px-2 text-xs text-[var(--ink-2)]">{copy.surfaceGroupLabel}</div>
                      <div
                        className="flex items-center justify-between rounded-2xl px-3 py-2.5 text-[13px] font-semibold text-white"
                        style={{ background: 'var(--mood-accent)' }}
                      >
                        <span>{copy.surfaceGroupName}</span>
                        <span>{copy.surfaceMembersCount}</span>
                      </div>
                      <div className="mt-2 px-2 text-xs text-[var(--ink-2)]">Agent</div>
                      {copy.surfaceAgents.map((ag) => (
                        <div key={ag.name} className="flex items-center justify-between rounded-2xl px-3 py-2 text-[13px] font-semibold">
                          <span>{ag.name}</span>
                          <span className={ag.warn ? 'text-amber-500' : 'text-[var(--ink-2)]'}>{ag.status}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-col gap-3 rounded-[22px] p-4.5" style={{ background: 'var(--mood-block)' }}>
                    <div className="inline-flex items-center gap-2.5 self-center rounded-full bg-[#0c0d12] px-4 py-2 text-xs font-semibold text-white">
                      <span className="h-2 w-2 rounded-full bg-amber-400" />
                      {copy.surfaceIsland}
                    </div>

                    <div
                      className="max-w-[84%] self-end rounded-[20px] rounded-br-md px-4 py-3 text-[14px] text-white"
                      style={{ background: 'var(--mood-accent)' }}
                    >
                      {copy.surfaceUserMsg}
                    </div>

                    <div
                      className="max-w-[92%] self-start rounded-[20px] rounded-bl-md px-4 py-3 text-[14px]"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div className="mb-1 flex items-center gap-2 text-xs font-bold">
                        <span>{copy.surfaceLeadName}</span>
                        <span className="rounded-full px-2 py-0.5 text-[11px] text-[var(--ink-2)]" style={{ background: 'var(--mood-block)' }}>
                          {copy.surfaceLeadBadge}
                        </span>
                      </div>
                      {copy.surfaceLeadMsg}
                    </div>

                    <div
                      className="mt-1 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3.5 text-[13px]"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div>
                        <strong className="text-amber-500">{copy.surfaceApproveWho}</strong>{' '}
                        <code className="rounded-lg px-2 py-0.5 font-mono text-xs" style={{ background: 'var(--mood-block)' }}>
                          pnpm db:migrate:test
                        </code>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setMockApproved(false)}
                          className="tactile-pill h-8.5 px-3.5 text-xs font-semibold"
                          style={{ background: 'var(--mood-block)' }}
                        >
                          {copy.surfaceReject}
                        </button>
                        <motion.button
                          whileTap={{ scale: 0.93 }}
                          type="button"
                          onClick={() => setMockApproved(true)}
                          className="tactile-pill h-8.5 px-4 text-xs font-semibold text-white"
                          style={{ background: mockApproved ? '#28c840' : 'var(--mood-accent)' }}
                        >
                          {mockApproved ? copy.surfaceApproved : copy.surfaceApprove}
                        </motion.button>
                      </div>
                    </div>

                    <AnimatePresence>
                      {mockApproved && (
                        <motion.div
                          initial={{ opacity: 0, height: 0, y: -6 }}
                          animate={{ opacity: 1, height: 'auto', y: 0 }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={APPLE_SPRING}
                          className="overflow-hidden rounded-2xl bg-[#12141c] px-4 py-3 font-mono text-xs text-emerald-400"
                        >
                          {copy.surfaceApprovedLog}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* SECTION 3: INTERACTIVE TILTED FEATURE DECK */}
        <section id="features" className="py-28" data-chapter="features" data-mood="teal">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <span
              className="mb-4 inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
              style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
            >
              {copy.featuresEyebrow}
            </span>
            <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
              {copy.featuresTitle1}
              <br />
              {copy.featuresTitle2}
            </h2>
            <p className="mt-4 max-w-[58ch] text-[clamp(16px,1.8vw,19px)] text-[var(--ink-2)]">
              {copy.featuresSub}
            </p>

            <div className="mt-10 grid items-center gap-10 lg:grid-cols-[0.92fr_1.08fr]">
              <div className="flex flex-col gap-2">
                {copy.featureCards.map((card, i) => (
                  <button
                    key={card.eyebrow}
                    type="button"
                    onClick={() => setActiveCard(i)}
                    className={`rounded-[22px] px-5.5 py-4.5 text-left transition ${
                      activeCard === i ? 'shadow-[0_18px_40px_-22px_rgba(0,0,0,0.22)]' : 'hover:bg-white/40 dark:hover:bg-white/5'
                    }`}
                    style={activeCard === i ? { background: 'var(--mood-surface)' } : undefined}
                  >
                    <div className="text-[17.5px] font-bold tracking-tight">{card.navTitle}</div>
                    <div className="mt-1 text-sm text-[var(--ink-2)]">{card.navSub}</div>
                  </button>
                ))}
              </div>

              <div className="relative h-[390px]">
                {copy.featureCards.map((card, i) => {
                  const pos = (i - activeCard + copy.featureCards.length) % copy.featureCards.length;
                  const transforms = [
                    { x: 0, y: 0, rotate: 0, scale: 1, opacity: 1, zIndex: 5 },
                    { x: 18, y: 16, rotate: 2.4, scale: 0.95, opacity: 0.72, zIndex: 4 },
                    { x: 34, y: 30, rotate: 4.6, scale: 0.9, opacity: 0.44, zIndex: 3 },
                    { x: -16, y: 24, rotate: -3, scale: 0.88, opacity: 0.2, zIndex: 2 },
                    { x: -24, y: 34, rotate: -4.5, scale: 0.84, opacity: 0, zIndex: 1 },
                  ][pos];

                  return (
                    <motion.div
                      key={card.eyebrow}
                      animate={transforms}
                      transition={APPLE_SPRING}
                      className={`absolute inset-0 flex flex-col justify-between rounded-[32px] p-8 shadow-[0_30px_70px_-28px_rgba(0,0,0,0.25)] ${
                        pos === 0 ? 'pointer-events-auto' : 'pointer-events-none'
                      }`}
                      style={{ background: 'var(--mood-surface)', zIndex: transforms.zIndex }}
                    >
                      <div>
                        <span
                          className="mb-3.5 inline-flex rounded-full px-3 py-1 text-xs font-semibold"
                          style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                        >
                          {card.eyebrow}
                        </span>
                        <h3 className="text-[25px] leading-tight font-bold tracking-tight">{card.title}</h3>
                        <p className="mt-2.5 text-[15px] leading-relaxed text-[var(--ink-2)]">{card.desc}</p>
                      </div>
                      <div className="overflow-x-auto rounded-[18px] bg-[#12141c] p-4 font-mono text-[12.5px] leading-relaxed">
                        {card.lines.map((l, idx) => (
                          <motion.div
                            key={`${activeCard}-${idx}`}
                            initial={{ opacity: 0, x: -8 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: 0.25, delay: pos === 0 ? idx * 0.08 : 0 }}
                            className={l.cls}
                          >
                            {l.text}
                          </motion.div>
                        ))}
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>

            {/* Marquee */}
            <div
              className="mt-14 overflow-hidden"
              style={{
                maskImage: 'linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)',
                WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)',
              }}
              aria-hidden="true"
            >
              <div className="animate-marquee gap-3">
                {[...copy.marqueeTags, ...copy.marqueeTags].map((tag, idx) => (
                  <span
                    key={idx}
                    className="rounded-full px-4.5 py-2.5 text-sm font-semibold whitespace-nowrap"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3.5: ZERO-DATA-RETENTION PRIVACY & SECURITY */}
        <PrivacyShowcase />

        {/* OPTIONAL EDITION EXTENSION (empty in OSS; Cloud Pricing in hosted edition) */}
        <LandingExtensionSlot />

        {/* SECTION 4: INSTALL & SELF-HOST */}
        <section id="deploy" className="py-28" data-chapter="deploy" data-mood="amber">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <div
              className="grid items-center gap-9 rounded-[38px] p-8 text-white shadow-[0_40px_90px_-34px_var(--mood-accent)] sm:p-14 lg:grid-cols-[0.9fr_1.1fr]"
              style={{ background: 'var(--mood-accent)' }}
            >
              <div>
                <div className="mb-2.5 text-sm font-bold opacity-85">{copy.deployBadge}</div>
                <div className="text-[clamp(44px,6.5vw,80px)] leading-[0.96] font-extrabold tracking-[-0.045em]">
                  {copy.deployTitle1}
                  <br />
                  {copy.deployTitle2}
                </div>
                <p className="mt-4.5 max-w-[38ch] text-base opacity-90">{copy.deploySub}</p>
                <div className="mt-6.5 flex flex-wrap gap-2.5">
                  <Link to="/app" className="tactile-pill inline-flex h-11.5 items-center bg-white px-5.5 text-sm font-semibold text-[#14161f]">
                    {copy.deployCta}
                  </Link>
                  <a
                    href="https://github.com/Clycheng/MuseDesk"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tactile-pill inline-flex h-11.5 items-center bg-white/20 px-5.5 text-sm font-semibold text-white hover:bg-white/30"
                  >
                    {t('hero.ctaGithub')}
                  </a>
                </div>
              </div>

              <div className="rounded-[28px] p-6.5 text-[var(--ink)]" style={{ background: 'var(--mood-surface)' }}>
                <div className="mb-4 inline-flex gap-1 rounded-2xl p-1" style={{ background: 'var(--mood-block)' }}>
                  {(
                    [
                      ['host', copy.deployTabHost],
                      ['selfhost', copy.deployTabSelfHost],
                    ] as const
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setInstallTab(tab)}
                      className={`rounded-xl px-3.5 py-2 text-[13px] font-semibold transition ${
                        installTab === tab ? 'text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                      }`}
                      style={installTab === tab ? { background: 'var(--mood-surface)' } : undefined}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <p className="mb-3.5 text-sm text-[var(--ink-2)]">
                  {installTab === 'host' ? copy.deployHintHost : copy.deployHintSelfHost}
                </p>

                <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-4 font-mono text-[13px] leading-relaxed text-zinc-100">
                  <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">{installCmd}</code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className={`tactile-pill inline-flex shrink-0 items-center gap-1 px-3.5 py-1.5 font-sans text-xs font-semibold ${
                      copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                    }`}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    {copied ? t('sec.deploy.copied') : t('sec.deploy.copy')}
                  </button>
                </div>

                <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-[var(--ink-2)]">
                  <span>{copy.deployPlatforms}</span>
                  <span className="font-mono">v0.5.2</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 pt-16 pb-28 text-center text-sm text-[var(--ink-2)]">
        <div className="mx-auto max-w-[1180px] px-5">
          <div className="mb-4 flex flex-wrap justify-center gap-6 font-semibold text-[var(--ink)]">
            <Link to="/app" className="hover:text-[var(--mood-accent)]">
              {copy.footerApp}
            </Link>
            <Link to="/demo" className="hover:text-[var(--mood-accent)]">
              {copy.footerDemo}
            </Link>
            <a href="https://github.com/Clycheng/MuseDesk" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--mood-accent)]">
              GitHub
            </a>
            <a href="/install.sh" className="hover:text-[var(--mood-accent)]">
              {copy.footerInstall}
            </a>
            <a href="/healthz" className="hover:text-[var(--mood-accent)]">
              {copy.footerHealth}
            </a>
          </div>
          <p>{copy.footerLegal}</p>
          <div
            className="mt-6 text-[clamp(48px,11vw,148px)] leading-[0.9] font-extrabold tracking-[-0.055em] select-none"
            style={{ color: 'color-mix(in srgb, var(--ink) 7%, transparent)' }}
            aria-hidden="true"
          >
            MuseDesk
          </div>
        </div>
      </footer>

      {/* Bottom Sticky Frosted Chapter Rail */}
      <div
        className={`fixed bottom-5 left-1/2 z-50 -translate-x-1/2 transition-all duration-500 ${
          pastHero ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-24 opacity-0'
        }`}
      >
        <nav
          aria-label="Chapter Navigation"
          className="inline-flex max-w-[calc(100vw-24px)] items-center gap-1 overflow-x-auto rounded-full bg-[var(--mood-surface)]/85 p-1.5 shadow-[0_18px_46px_-16px_rgba(0,0,0,0.28)] backdrop-blur-2xl"
        >
          {copy.rail.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold whitespace-nowrap transition ${
                chapter === id ? 'text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
              style={chapter === id ? { background: 'var(--mood-accent)' } : undefined}
            >
              {label}
            </a>
          ))}
          <Link
            to="/app"
            className="ml-1 rounded-full bg-[var(--ink)] px-4 py-1.5 text-[13px] font-semibold whitespace-nowrap text-[var(--mood-surface)] transition hover:opacity-90"
          >
            {t('nav.openApp')}
          </Link>
        </nav>
      </div>
    </div>
  );
}
