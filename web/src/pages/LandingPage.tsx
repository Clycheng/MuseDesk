import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowRight,
  Check,
  Copy,
  Github,
  Laptop,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Shield,
  Smartphone,
  Terminal,
  Users,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { OrganicShape, WavyDivider } from '@/components/FlShapes';
import { LandingExtensionSlot } from '@/plugins/edition';
import { useT } from '@/lib/i18n';
import '@/styles/fl-landing.css';

type AccentKey = 'vermilion' | 'blue' | 'purple' | 'orange' | 'green' | 'graphite';
type ModeKey = 'system' | 'light' | 'dark';

interface SwatchMeta {
  key: AccentKey;
  labelZh: string;
  labelEn: string;
  hex: string;
}

const SWATCHES: SwatchMeta[] = [
  { key: 'vermilion', labelZh: '朱红', labelEn: 'Vermilion', hex: '#f44847' },
  { key: 'blue', labelZh: '蔚蓝', labelEn: 'Blue', hex: '#007aff' },
  { key: 'purple', labelZh: '紫罗兰', labelEn: 'Purple', hex: '#b832d6' },
  { key: 'orange', labelZh: '暖橙', labelEn: 'Orange', hex: '#de7405' },
  { key: 'green', labelZh: '翠绿', labelEn: 'Green', hex: '#00a741' },
  { key: 'graphite', labelZh: '石墨', labelEn: 'Graphite', hex: '#5f5f68' },
];

const HERO_ENGINES = [
  { name: 'Claude Code', statusZh: '正在修改登录页', statusEn: 'Editing login page', badge: 'Claude' },
  { name: 'OpenAI Codex', statusZh: '正在补齐并发测试', statusEn: 'Writing concurrency tests', badge: 'Codex' },
  { name: 'Antigravity', statusZh: '正在核对界面布局', statusEn: 'Inspecting UI layout', badge: 'Antigravity' },
];

export function LandingPage() {
  const { locale, setLocale, pick } = useT();
  const isZh = locale === 'zh-CN';

  const [accent, setAccent] = useState<AccentKey>('vermilion');
  const [mode, setMode] = useState<ModeKey>('system');
  const [heroRunning, setHeroRunning] = useState(true);
  const [heroEngineIdx, setHeroEngineIdx] = useState(0);
  const [flowIdx, setFlowIdx] = useState(0);
  const [platformView, setPlatformView] = useState<'desktop' | 'mobile'>('desktop');
  const [featureIdx, setFeatureIdx] = useState(0);
  const [installTab, setInstallTab] = useState<'host' | 'selfhost'>('host');
  const [copied, setCopied] = useState(false);
  const [activeRail, setActiveRail] = useState('core');

  useEffect(() => {
    document.title = pick(
      'MuseDesk — 把多款本地 AI 编程终端接进同一个工作台',
      'MuseDesk — One workspace for your local AI coding terminals',
    );
  }, [pick]);

  useEffect(() => {
    const ids = ['core', 'platforms', 'theme', 'features', 'download', 'changelog'];
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveRail(entry.target.id);
          }
        });
      },
      { rootMargin: '-35% 0px -50% 0px', threshold: 0 },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!heroRunning) return;
    const timer = window.setInterval(() => {
      setHeroEngineIdx((i) => (i + 1) % HERO_ENGINES.length);
    }, 3400);
    return () => window.clearInterval(timer);
  }, [heroRunning]);

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://musedesk.cc';

  const installCmd =
    installTab === 'host'
      ? `curl -fsSL ${origin}/install.sh | sh -s -- --pair YOUR_PAIR_CODE`
      : 'git clone https://github.com/Clycheng/MuseDesk.git && cd MuseDesk/deploy && cp .env.example .env && docker compose up -d';

  const handleCopy = () => {
    navigator.clipboard?.writeText(installCmd).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const flowRows = [
    {
      srcTitle: pick('修改登录页交互', 'Refactor login flow'),
      srcSub: 'web/src/pages/Login.tsx',
      rule: pick('仅补发漏掉的第 14–16 条消息', 'Inject only missed turns #14–#16'),
      dstTitle: 'Claude Code',
      dstSub: pick('沿用原对话继续修改', 'Continues existing thread'),
    },
    {
      srcTitle: pick('补齐并发单元测试', 'Add race-safe tests'),
      srcSub: 'node/internal/orchestrator',
      rule: pick('切给 Codex，保留已定方案与踩坑记录', 'Handoff to Codex with decisions & pitfalls'),
      dstTitle: 'OpenAI Codex',
      dstSub: pick('直接读取本地仓库跑测', 'Runs local go test -race'),
    },
    {
      srcTitle: pick('检查多端界面布局', 'Inspect responsive UI'),
      srcSub: '1440px / 1024px / 390px',
      rule: pick('同群共享项目目录与截图', 'Shared repo & screenshots in group'),
      dstTitle: 'Antigravity',
      dstSub: pick('在真实浏览器核对布局', 'Verifies in real Chrome'),
    },
    {
      srcTitle: pick('长对话接近容量上限', 'Long thread nearing limit'),
      srcSub: pick('当前容量 78%', 'Context at 78%'),
      rule: pick('保留必须遵守的规矩，开启干净新一轮', 'Keep locked rules, open clean round'),
      dstTitle: pick('对话记忆', 'Conversation Memory'),
      dstSub: pick('容量回落至 12%', 'Resets cleanly to 12%'),
    },
  ];

  const metrics = [
    {
      fig: pick('只补增量', 'Delta only'),
      name: pick('切换引擎时', 'When switching engines'),
      desc: pick('每个终端各自记录读到哪一条，切回来只补发中间新聊的内容，不重放整段历史。', 'Each engine tracks its own read cursor and receives only what happened while it was away.'),
    },
    {
      fig: '78%',
      name: pick('对话快满时自动整理', 'Auto-tidy before overflow'),
      desc: pick('在底层压缩把早期要求挤丢之前，自动保留规矩、方案和踩过的坑，开启干净新一轮。', 'Before native compaction drops early rules, MuseDesk preserves key points in a fresh round.'),
    },
    {
      fig: '$0',
      name: pick('额外记忆模型费', 'Extra memory model cost'),
      desc: pick('对话记录和重点条目直接存在你电脑的本地数据库里，不额外调用云端大模型总结。', 'Conversations and structured notes stay in your local SQLite database with zero extra API billing.'),
    },
  ];

  const capabilitiesRow1 = [
    'Claude Code',
    'OpenAI Codex',
    'Antigravity',
    pick('共享对话记录', 'Shared History'),
    pick('对话容量监控', 'Capacity Monitor'),
    pick('保留重点新开一轮', 'Clean Round Reset'),
    pick('历史原文回查', 'On-Demand History Lookup'),
    pick('多 Agent 群聊', 'Multi-Agent Groups'),
  ];

  const capabilitiesRow2 = [
    pick('Git Worktree 隔离', 'Git Worktree Isolation'),
    pick('微信远程指挥', 'WeChat Channel'),
    pick('飞书机器人', 'Feishu Bot'),
    pick('本机定时任务', 'Local Cron Jobs'),
    pick('端到端加密同步', 'E2EE Memory Sync'),
    pick('全局技能中心', 'Global Skills Hub'),
    pick('本机文件直读', 'Direct Local File Read'),
    'macOS · Linux',
  ];

  const features = [
    {
      title: pick('长对话快满时，自动保留重点新开一轮', 'Keep key points when long chats fill up'),
      body: pick(
        '聊久了容量涨到 78% 时，MuseDesk 会帮你把「必须遵守」「已定方案」「踩过的坑」和正在改的文件整理出来，带进新一轮干净对话，避免后面越聊越忘。',
        'When a long conversation reaches 78%, MuseDesk carries your locked rules, decisions, pitfalls, and active files into a clean new round.',
      ),
      badge: pick('对话记忆', 'Memory'),
    },
    {
      title: pick('中途换一个 AI，不用把背景重讲一遍', 'Switch AI mid-task without re-explaining'),
      body: pick(
        '让 Claude 写完接口、切给 Codex 补测试，再切回 Antigravity 核对页面。每个终端只接收它没看过的新消息，不用手动复制粘贴聊天记录。',
        'Draft with Claude, test with Codex, review with Antigravity. Each terminal receives only the delta it missed instead of a replayed transcript.',
      ),
      badge: pick('跨引擎接力', 'Handoff'),
    },
    {
      title: pick('把不同分工的 AI 拉进同一个群协作', 'Put specialized AIs in one group chat'),
      body: pick(
        '在同一个群里放进产品、前端、后端、审查和测试，用 @ 就能交接任务。所有人共用同一个项目目录和对话记录，进度都在一条时间线里。',
        'Combine PM, frontend, backend, review, and QA agents in a shared thread. Use @mentions to hand off tasks against the same workspace.',
      ),
      badge: pick('群聊协作', 'Group'),
    },
    {
      title: pick('关掉网页照常跑定时任务，手机随时收结果', 'Run scheduled jobs and check in from mobile'),
      body: pick(
        '把每日巡检、自动测试或定时汇总设成本机定时任务，电脑自己按时执行。接入微信或飞书后，出门在手机上就能看进度、发指令。',
        'Run local cron jobs even when the browser is closed. Connect WeChat or Feishu to receive updates and send instructions from your phone.',
      ),
      badge: pick('定时与通道', 'Channels'),
    },
    {
      title: pick('源码和各家账号凭证，始终留在自己电脑上', 'Code and credentials stay on your own machine'),
      body: pick(
        '只需要在电脑上跑一个轻量守护进程，走 443 端口加密出站连接，不用开公网端口，也不用配 VPN。你的代码仓库、对话记录和各家登录态都不上传云端。',
        'A lightweight local daemon connects out over TLS on port 443 with no open inbound ports or VPN. Your code, history, and CLI sessions stay local.',
      ),
      badge: pick('本地优先', 'Local-First'),
    },
  ];

  const releases = [
    {
      ver: '0.5.9',
      date: '2026-12-25',
      latest: true,
      items: [
        pick('修复取消回合后残留事件影响下一轮的问题，不再误弹 context canceled', 'Fixed canceled turns leaking stale events into the next turn'),
        pick('扩大消息通道缓冲并改为阻塞防丢，修复长回复中途截断', 'Increased stream buffer and prevented mid-sentence delta drops'),
        pick('官网全面改版，并按自然易读原则重写全站界面文案', 'Redesigned homepage and refined UI copy across the workspace'),
      ],
    },
    {
      ver: '0.5.8',
      date: '2026-12-25',
      latest: false,
      items: [
        pick('修复 Antigravity 恢复会话时重复吐出旧历史记录的问题', 'Suppressed historical transcript replay during Antigravity session load'),
        pick('重构工作台顶栏三段布局与侧边栏双层底栏，适配桌面与手机视口', 'Rebuilt responsive header and two-row sidebar dock across viewports'),
        pick('图片灯箱与抽屉改为顶层 Portal，解决被左侧栏遮挡的问题', 'Moved image lightbox and drawers to body portals above sidebar layers'),
      ],
    },
    {
      ver: '0.5.7',
      date: '2026-12-24',
      latest: false,
      items: [
        pick('上线对话记忆面板、容量进度监测与满 78% 自动整理新开一轮', 'Shipped Conversation Memory drawer, capacity meter, and 78% auto-tidy'),
        pick('支持本机历史会话按需回查，以及端到端加密的跨主机记忆同步', 'Added on-demand local history lookup and E2EE cross-host sync'),
      ],
    },
  ];

  const railItems = [
    { id: 'core', label: pick('核心', 'Core') },
    { id: 'platforms', label: pick('跨端', 'Views') },
    { id: 'theme', label: pick('配色', 'Theme') },
    { id: 'features', label: pick('功能', 'Features') },
    { id: 'download', label: pick('开始', 'Install') },
    { id: 'changelog', label: pick('日志', 'Log') },
  ];

  const currentHeroEngine = HERO_ENGINES[heroEngineIdx];
  const activeFlow = flowRows[flowIdx];

  return (
    <div className="fl-landing relative overflow-x-hidden" data-accent={accent} data-mode={mode}>
      {/* Minimal Top Bar */}
      <header className="relative z-30 mx-auto flex max-w-[1320px] items-center justify-between gap-3 px-5 pt-5 sm:px-10 sm:pt-7">
        <a href="#top" className="inline-flex items-center gap-2.5 text-[16px] font-bold tracking-tight">
          <img src="/logo.svg" alt="" width={28} height={28} className="rounded-lg" />
          <span>MuseDesk</span>
        </a>

        <div className="flex items-center gap-2">
          <a
            href="https://github.com/Clycheng/MuseDesk"
            target="_blank"
            rel="noopener noreferrer"
            className="fl-pill inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-semibold whitespace-nowrap"
          >
            <Github size={14} />
            <span className="hidden sm:inline">GitHub</span>
          </a>

          <div
            className="inline-flex h-9 items-center rounded-full p-1 text-xs font-semibold"
            style={{ backgroundColor: 'var(--fl-card)' }}
            role="group"
            aria-label="Language"
          >
            <button
              type="button"
              onClick={() => setLocale('zh-CN')}
              className="h-7 rounded-full px-2.5 transition"
              style={
                isZh
                  ? { backgroundColor: 'var(--fl-inset)', color: 'var(--fl-ink)' }
                  : { color: 'var(--fl-ink-2)' }
              }
            >
              中文
            </button>
            <button
              type="button"
              onClick={() => setLocale('en')}
              className="h-7 rounded-full px-2.5 transition"
              style={
                !isZh
                  ? { backgroundColor: 'var(--fl-inset)', color: 'var(--fl-ink)' }
                  : { color: 'var(--fl-ink-2)' }
              }
            >
              EN
            </button>
          </div>

          <Link
            to="/app"
            className="fl-cta-btn hidden h-9 items-center px-4 text-xs font-semibold whitespace-nowrap sm:inline-flex"
          >
            {pick('进入工作台', 'Open App')}
          </Link>
        </div>
      </header>

      {/* Right Floating Chapter Rail (wide desktop only) */}
      <nav
        aria-label="Sections"
        className="fixed top-1/2 right-5 z-40 hidden -translate-y-1/2 flex-col gap-1.5 rounded-full p-1.5 xl:flex"
        style={{ backgroundColor: 'color-mix(in srgb, var(--fl-card) 82%, transparent)', backdropFilter: 'blur(12px)' }}
      >
        {railItems.map((item) => {
          const active = activeRail === item.id;
          return (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="rounded-full px-2.5 py-1 text-[11px] font-semibold transition"
              style={
                active
                  ? { backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }
                  : { color: 'var(--fl-ink-2)' }
              }
            >
              {item.label}
            </a>
          );
        })}
      </nav>

      {/* SECTION 1: HERO */}
      <section id="top" className="relative overflow-hidden pt-10 pb-8 sm:pt-14 sm:pb-12">
        {/* Background Soft Organic Shapes */}
        <OrganicShape
          name="clover"
          className="pointer-events-none absolute -top-28 -left-36 h-[460px] w-[460px] opacity-80 sm:h-[620px] sm:w-[620px]"
          style={{ color: 'var(--fl-card)' }}
        />
        <OrganicShape
          name="cookie6"
          className="pointer-events-none absolute right-[8%] bottom-6 h-[180px] w-[180px] opacity-65"
          style={{ color: 'var(--fl-primary-soft)' }}
        />

        <div className="relative z-10 mx-auto max-w-[1280px] px-5 sm:px-10">
          <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-8">
            {/* Left Copy */}
            <div className="min-w-0 max-w-[600px]">
              <h1 className="break-words text-[clamp(26px,3.6vw,44px)] leading-[1.28] font-bold tracking-[-0.03em]">
                {pick(
                  '多款本地 AI 编程终端，共用同一个工作台。换引擎接着聊，代码和密钥都留在本机。',
                  'One workspace for your local AI coding terminals. Switch engines mid-task without losing context — code and keys stay on your machine.',
                )}
              </h1>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <Link
                  to="/app"
                  className="fl-cta-btn inline-flex h-13 items-center gap-2.5 px-7 text-[15px] font-semibold"
                >
                  <span>{pick('立即进入工作台', 'Launch Workbench')}</span>
                  <ArrowRight size={17} />
                </Link>

                <Link
                  to="/demo"
                  className="fl-pill inline-flex h-13 items-center px-5 text-sm font-semibold"
                >
                  {pick('免登录体验 Demo', 'Try Interactive Demo')}
                </Link>

                <div className="text-xs leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                  <div>v0.5.9 · macOS & Linux</div>
                  <div>{pick('开源，本地零额外模型费', 'Open source · $0 extra memory fees')}</div>
                </div>
              </div>

              <a
                href="#core"
                className="mt-10 inline-flex items-center gap-1.5 text-xs font-medium transition hover:opacity-80 sm:mt-14"
                style={{ color: 'var(--fl-ink-2)' }}
              >
                <ArrowDown size={14} />
                <span>{pick('往下看共享上下文、跨端视图、配色和安装', 'Scroll for shared context, views, themes & install')}</span>
              </a>
            </div>

            {/* Right Interactive Scalloped Hero Control (FlClash signature centerpiece) */}
            <div className="relative mx-auto flex h-[280px] w-[280px] max-w-full items-center justify-center sm:h-[390px] sm:w-[390px]">
              {/* Outer Soft Halo */}
              <OrganicShape
                name="cookie12"
                className={`absolute inset-0 h-full w-full transition-opacity duration-500 ${
                  heroRunning ? 'fl-breathe opacity-100' : 'opacity-55'
                }`}
                style={{ color: 'var(--fl-primary-soft)' }}
              />

              {/* Status Chip */}
              <div
                className="absolute top-6 left-4 z-20 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-all sm:top-10 sm:left-6"
                style={
                  heroRunning
                    ? { backgroundColor: 'var(--fl-success)', color: 'var(--fl-on-success)' }
                    : { backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink-2)' }
                }
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                <span>
                  {heroRunning
                    ? pick(`运行中 · ${currentHeroEngine.badge}`, `Running · ${currentHeroEngine.badge}`)
                    : pick('已暂停', 'Paused')}
                </span>
              </div>

              {/* Center Interactive Cookie Button */}
              <motion.button
                type="button"
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.94 }}
                transition={APPLE_SPRING}
                onClick={() => {
                  if (heroRunning) {
                    setHeroEngineIdx((i) => (i + 1) % HERO_ENGINES.length);
                  } else {
                    setHeroRunning(true);
                  }
                }}
                aria-label={pick('切换演示中的 AI 终端', 'Switch active AI terminal preview')}
                className="relative z-10 flex h-[200px] w-[200px] flex-col items-center justify-center sm:h-[248px] sm:w-[248px]"
              >
                <OrganicShape
                  name="cookie9"
                  className={`absolute inset-0 h-full w-full drop-shadow-[0_18px_36px_rgba(0,0,0,0.14)] ${
                    heroRunning ? 'fl-spin-slow' : ''
                  }`}
                  style={{ color: 'var(--fl-primary)' }}
                />
                <div className="relative z-10 flex flex-col items-center text-center" style={{ color: 'var(--fl-on-primary)' }}>
                  {heroRunning ? <Pause size={38} strokeWidth={2.5} /> : <Play size={38} strokeWidth={2.5} />}
                  <span className="mt-2 text-xs font-bold tracking-tight opacity-95">
                    {currentHeroEngine.name}
                  </span>
                  <span className="mt-0.5 text-[11px] opacity-80">
                    {isZh ? currentHeroEngine.statusZh : currentHeroEngine.statusEn}
                  </span>
                </div>
              </motion.button>

              {/* Pause/Play tiny pill */}
              <button
                type="button"
                onClick={() => setHeroRunning((v) => !v)}
                className="fl-pill absolute right-5 bottom-6 z-20 px-3 py-1 text-[11px] font-semibold shadow-xs"
              >
                {heroRunning ? pick('点圆盘切引擎', 'Click to switch') : pick('点击恢复', 'Resume')}
              </button>
            </div>
          </div>

          {/* Giant Editorial Brand Wordmark */}
          <div className="mt-8 overflow-hidden pt-2 text-center sm:mt-10">
            <div className="fl-wordmark">MuseDesk</div>
          </div>
        </div>
      </section>

      {/* SECTION 2: CORE (Shared Context Engine) */}
      <WavyDivider fill="var(--fl-card)" />
      <section id="core" className="py-16 sm:py-24" style={{ backgroundColor: 'var(--fl-card)' }}>
        <div className="mx-auto max-w-[1200px] px-5 sm:px-10">
          <div className="max-w-[700px]">
            <h2 className="text-[clamp(40px,7vw,84px)] leading-[0.95] font-extrabold tracking-[-0.045em]">
              Shared Context
            </h2>
            <p className="mt-5 text-[clamp(18px,2.2vw,24px)] leading-relaxed font-medium" style={{ color: 'var(--fl-ink-2)' }}>
              {pick(
                '对话记录独立保存在你的电脑本地，不再绑死在某一个客户端里。换工具时只补发漏掉的新消息，让不同 AI 顺着同一条线往下做。',
                'Conversation history lives locally on your machine instead of inside one CLI. When you switch tools, only missed messages are handed over.',
              )}
            </p>
          </div>

          {/* Interactive Routing Flow Map (FlClash Concord style) */}
          <div className="mt-12 rounded-[32px] p-5 sm:p-8" style={{ backgroundColor: 'var(--fl-page)' }}>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold tracking-tight sm:text-2xl">
                  {pick('每次切换，都只交接真正变化的部分', 'Hand off only what changed')}
                </h3>
                <p className="mt-1 text-sm" style={{ color: 'var(--fl-ink-2)' }}>
                  {pick('点击左侧任意开发动作，看看 MuseDesk 怎样把上下文路由给对应引擎。', 'Pick any task on the left to see how MuseDesk routes context.')}
                </p>
              </div>
              <span
                className="rounded-full px-3.5 py-1.5 font-mono text-xs font-semibold"
                style={{ backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }}
              >
                {activeFlow.rule}
              </span>
            </div>

            <div className="grid items-center gap-5 lg:grid-cols-[1fr_auto_1fr]">
              {/* Left Source List */}
              <div className="space-y-2.5">
                {flowRows.map((row, idx) => {
                  const active = idx === flowIdx;
                  return (
                    <button
                      key={row.srcTitle}
                      type="button"
                      onClick={() => setFlowIdx(idx)}
                      className="flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-left transition"
                      style={
                        active
                          ? { backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink)' }
                          : { backgroundColor: 'transparent', color: 'var(--fl-ink-2)' }
                      }
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{row.srcTitle}</div>
                        <div className="truncate font-mono text-xs opacity-75">{row.srcSub}</div>
                      </div>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full transition"
                        style={{ backgroundColor: active ? 'var(--fl-primary)' : 'var(--fl-inset)' }}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Center Hub */}
              <div className="flex flex-col items-center justify-center py-2">
                <div className="relative flex h-24 w-24 items-center justify-center">
                  <OrganicShape
                    name="cookie9"
                    className="fl-spin-slow absolute inset-0 h-full w-full"
                    style={{ color: 'var(--fl-primary)' }}
                  />
                  <span className="relative z-10 text-xs font-extrabold tracking-tight" style={{ color: 'var(--fl-on-primary)' }}>
                    MuseDesk
                  </span>
                </div>
              </div>

              {/* Right Destination List */}
              <div className="space-y-2.5">
                {flowRows.map((row, idx) => {
                  const active = idx === flowIdx;
                  return (
                    <div
                      key={row.dstTitle}
                      onClick={() => setFlowIdx(idx)}
                      className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-3.5 transition"
                      style={
                        active
                          ? { backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }
                          : { backgroundColor: 'var(--fl-block)', color: 'var(--fl-ink-2)', opacity: 0.72 }
                      }
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold">{row.dstTitle}</div>
                        <div className="truncate text-xs opacity-85">{row.dstSub}</div>
                      </div>
                      {active && <Check size={16} strokeWidth={2.6} className="shrink-0" />}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 3 Clean Metrics */}
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {metrics.map((m) => (
              <div key={m.name} className="rounded-[28px] p-6 sm:p-7" style={{ backgroundColor: 'var(--fl-page)' }}>
                <div className="text-[clamp(30px,3.6vw,44px)] font-extrabold tracking-tight" style={{ color: 'var(--fl-primary)' }}>
                  {m.fig}
                </div>
                <div className="mt-2 text-base font-bold">{m.name}</div>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                  {m.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>
      <WavyDivider flip fill="var(--fl-card)" />

      {/* SECTION 3: CAPABILITY MARQUEE (FlClash "支持的协议" style) */}
      <section className="w-full overflow-hidden py-14 sm:py-18">
        <div className="mx-auto mb-6 max-w-[1200px] px-5 sm:px-10">
          <h3 className="text-lg font-bold tracking-tight" style={{ color: 'var(--fl-ink-2)' }}>
            {pick('已接入的终端与能力', 'Connected terminals & capabilities')}
          </h3>
        </div>
        <div className="w-full space-y-3 overflow-hidden">
          <div className="fl-marquee-left gap-3 px-3">
            {[...capabilitiesRow1, ...capabilitiesRow1].map((item, idx) => (
              <span
                key={`r1-${idx}`}
                className="inline-flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-semibold whitespace-nowrap"
                style={{ backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink)' }}
              >
                {item}
              </span>
            ))}
          </div>
          <div className="fl-marquee-right gap-3 px-3">
            {[...capabilitiesRow2, ...capabilitiesRow2].map((item, idx) => (
              <span
                key={`r2-${idx}`}
                className="inline-flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-semibold whitespace-nowrap"
                style={{ backgroundColor: 'var(--fl-inset)', color: 'var(--fl-ink)' }}
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 4: CROSS-DEVICE (FlClash "一套代码，多个平台" style) */}
      <WavyDivider fill="var(--fl-card)" />
      <section id="platforms" className="py-16 sm:py-24" style={{ backgroundColor: 'var(--fl-card)' }}>
        <div className="mx-auto grid max-w-[1200px] items-center gap-12 px-5 sm:px-10 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="min-w-0">
            <h2 className="text-[clamp(30px,4vw,48px)] leading-[1.12] font-extrabold tracking-[-0.035em]">
              {pick('一套工作台，电脑和手机都能直接用', 'One workbench, built for desktop and mobile')}
            </h2>
            <p className="mt-4 text-base leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
              {pick(
                '不需要额外装桌面客户端，打开浏览器就能连上你自己的电脑。界面层次用明度自然区分，不靠密密麻麻的边框分隔。',
                'Open any browser to reach your own machine with no extra desktop app. Visual hierarchy comes from soft tonal elevation instead of noisy borders.',
              )}
            </p>

            <div className="mt-8 space-y-3">
              {[
                {
                  key: 'desktop' as const,
                  icon: <Laptop size={18} />,
                  title: pick('桌面视图', 'Desktop view'),
                  desc: pick('左侧是成员列表和项目，右侧是对话和代码改动，大屏下同时看清全局。', 'Members and projects on the left, live conversation and diffs on the right.'),
                },
                {
                  key: 'mobile' as const,
                  icon: <Smartphone size={18} />,
                  title: pick('手机视图', 'Mobile view'),
                  desc: pick('出门在外用手机浏览器打开，单列排布、操作收纳到顶部菜单，随时审批和追问。', 'Single-column layout with tucked actions so you can approve tasks from anywhere.'),
                },
              ].map((item) => {
                const active = platformView === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setPlatformView(item.key)}
                    className="w-full rounded-[24px] p-5 text-left transition"
                    style={{
                      backgroundColor: active ? 'var(--fl-page)' : 'transparent',
                    }}
                  >
                    <div className="flex items-center gap-2.5 text-base font-bold">
                      <span style={{ color: active ? 'var(--fl-primary)' : 'var(--fl-ink-2)' }}>{item.icon}</span>
                      <span>{item.title}</span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                      {item.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tonal Elevation Live Device Mockup */}
          <div className="flex min-w-0 justify-center">
            <motion.div
              layout
              transition={APPLE_SPRING}
              className="overflow-hidden rounded-[32px] p-4 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.18)]"
              style={{
                backgroundColor: 'var(--fl-page)',
                width: platformView === 'desktop' ? '100%' : 'min(330px, 100%)',
              }}
            >
              {/* Mock Header */}
              <div className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5" style={{ backgroundColor: 'var(--fl-card)' }}>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: 'var(--fl-primary)' }} />
                  <span className="text-xs font-bold">{pick('核心研发群', 'Core Dev Group')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }}>
                    38%
                  </span>
                  <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: 'var(--fl-inset)' }}>
                    {pick('文档 12', 'Docs 12')}
                  </span>
                </div>
              </div>

              <div className={`mt-3 grid gap-3 ${platformView === 'desktop' ? 'grid-cols-[155px_1fr]' : 'grid-cols-1'}`}>
                {platformView === 'desktop' && (
                  <div className="space-y-2 rounded-2xl p-2.5" style={{ backgroundColor: 'var(--fl-card)' }}>
                    {[
                      { n: pick('负责人', 'Lead'), s: 'Antigravity', active: true },
                      { n: pick('前端', 'Frontend'), s: 'Claude Code', active: false },
                      { n: pick('后端', 'Backend'), s: 'Codex', active: false },
                    ].map((a) => (
                      <div
                        key={a.n}
                        className="rounded-xl px-2.5 py-2"
                        style={{
                          backgroundColor: a.active ? 'var(--fl-primary-soft)' : 'var(--fl-page)',
                          color: a.active ? 'var(--fl-primary-soft-ink)' : 'var(--fl-ink)',
                        }}
                      >
                        <div className="text-xs font-bold">{a.n}</div>
                        <div className="text-[10.5px] opacity-75">{a.s}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2.5 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--fl-card)' }}>
                  <div className="ml-auto max-w-[84%] rounded-2xl px-3.5 py-2.5 text-xs font-medium" style={{ backgroundColor: 'var(--fl-primary)', color: 'var(--fl-on-primary)' }}>
                    {pick('把顶栏折行修好，跑完浏览器检查再上线。', 'Fix the header wrap, verify in Chrome, then deploy.')}
                  </div>
                  <div className="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed" style={{ backgroundColor: 'var(--fl-page)' }}>
                    <div className="font-bold">{pick('前端 · Claude Code', 'Frontend · Claude Code')}</div>
                    <p className="mt-1 opacity-85">
                      {pick('已改成三段流式布局，4 个视口实测零折行，已转给测试复核。', 'Switched to 3-slot flex layout. Verified across 4 viewports, handed off to QA.')}
                    </p>
                  </div>
                  <div className="flex items-center justify-between rounded-xl px-3 py-2 text-[11px]" style={{ backgroundColor: 'var(--fl-inset)', color: 'var(--fl-ink-2)' }}>
                    <span>{pick('已保留 2 条必须遵守 · 3 个相关文件', '2 locked rules · 3 active files')}</span>
                    <span className="font-semibold" style={{ color: 'var(--fl-primary)' }}>
                      {pick('查看记忆', 'Memory')}
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>
      <WavyDivider flip fill="var(--fl-card)" />

      {/* SECTION 5: INTERACTIVE THEME SWITCHER (FlClash "选一种颜色，整个应用跟着变" style) */}
      <section id="theme" className="py-16 sm:py-24">
        <div className="mx-auto max-w-[1100px] px-5 sm:px-10">
          <div className="rounded-[36px] p-7 sm:p-12" style={{ backgroundColor: 'var(--fl-card)' }}>
            <div className="grid items-center gap-10 lg:grid-cols-[1.1fr_0.9fr]">
              <div>
                <h2 className="text-[clamp(28px,3.8vw,44px)] leading-[1.15] font-extrabold tracking-[-0.03em]">
                  {pick('选一种颜色，整个页面跟着变', 'Pick a color, the whole page follows')}
                </h2>
                <p className="mt-3 text-sm leading-relaxed sm:text-base" style={{ color: 'var(--fl-ink-2)' }}>
                  {pick(
                    '六种预设主题色搭配浅色与深色模式。你可以直接点击试试看，页面上的底色、卡片和按钮层次会一起平滑过渡。',
                    'Six curated palettes with light and dark modes. Click any swatch to see the background, cards, and accent shift together.',
                  )}
                </p>

                {/* Swatches */}
                <div className="mt-7 flex flex-wrap gap-3" role="radiogroup" aria-label="Theme color">
                  {SWATCHES.map((s) => {
                    const selected = accent === s.key;
                    return (
                      <button
                        key={s.key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setAccent(s.key)}
                        className="inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold transition"
                        style={{
                          backgroundColor: selected ? 'var(--fl-primary-soft)' : 'var(--fl-page)',
                          color: selected ? 'var(--fl-primary-soft-ink)' : 'var(--fl-ink)',
                        }}
                      >
                        <span
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full"
                          style={{ backgroundColor: s.hex }}
                        >
                          {selected && <Check size={10} strokeWidth={3} className="text-white" />}
                        </span>
                        <span>{isZh ? s.labelZh : s.labelEn}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Appearance Segmented Control */}
                <div className="mt-5 inline-flex rounded-full p-1 text-xs font-semibold" style={{ backgroundColor: 'var(--fl-page)' }}>
                  {(
                    [
                      { key: 'system', label: pick('跟随系统', 'System') },
                      { key: 'light', label: pick('浅色', 'Light') },
                      { key: 'dark', label: pick('深色', 'Dark') },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => setMode(m.key)}
                      className="rounded-full px-3.5 py-1.5 transition"
                      style={
                        mode === m.key
                          ? { backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink)' }
                          : { color: 'var(--fl-ink-2)' }
                      }
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tonal Hierarchy Demo */}
              <div className="space-y-3 rounded-[28px] p-5" style={{ backgroundColor: 'var(--fl-page)' }}>
                <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--fl-ink-2)' }}>
                  <span>{pick('层次来自明度', 'Hierarchy from lightness')}</span>
                  <span className="font-mono">{accent}</span>
                </div>
                <div className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{pick('卡片层', 'Card surface')}</span>
                    <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold" style={{ backgroundColor: 'var(--fl-primary)', color: 'var(--fl-on-primary)' }}>
                      {pick('主色按钮', 'Primary')}
                    </span>
                  </div>
                  <div className="mt-3 rounded-xl p-3" style={{ backgroundColor: 'var(--fl-inset)' }}>
                    <div className="text-xs font-semibold">{pick('内嵌内容块', 'Inset block')}</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--fl-ink-2)' }}>
                      {pick('浅色和深色分别调过对比度，长时间看代码也不刺眼。', 'Balanced contrast across light and dark modes for long coding sessions.')}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 6: WHAT YOU CAN DO (FlClash "用它能做什么" style) */}
      <WavyDivider fill="var(--fl-card)" />
      <section id="features" className="py-16 sm:py-24" style={{ backgroundColor: 'var(--fl-card)' }}>
        <div className="mx-auto grid max-w-[1200px] items-start gap-10 px-5 sm:px-10 lg:grid-cols-[1fr_1fr]">
          <div className="min-w-0">
            <h2 className="text-[clamp(30px,4vw,48px)] leading-[1.12] font-extrabold tracking-[-0.035em]">
              {pick('用它能做什么', 'What you can do with it')}
            </h2>

            <div className="mt-7 space-y-2">
              {features.map((f, idx) => {
                const active = idx === featureIdx;
                return (
                  <button
                    key={f.title}
                    type="button"
                    onClick={() => setFeatureIdx(idx)}
                    className="w-full rounded-[22px] p-4 text-left transition sm:p-5"
                    style={{ backgroundColor: active ? 'var(--fl-page)' : 'transparent' }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[15.5px] font-bold leading-snug">{f.title}</span>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        style={
                          active
                            ? { backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }
                            : { backgroundColor: 'var(--fl-inset)', color: 'var(--fl-ink-2)' }
                        }
                      >
                        {f.badge}
                      </span>
                    </div>
                    {active && (
                      <p className="mt-2.5 text-sm leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                        {f.body}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Feature Visual Card */}
          <div className="min-w-0 lg:sticky lg:top-16">
            <AnimatePresence mode="wait">
              <motion.div
                key={featureIdx}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.25 }}
                className="rounded-[32px] p-6 sm:p-8"
                style={{ backgroundColor: 'var(--fl-page)' }}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex h-9 w-9 items-center justify-center rounded-2xl"
                    style={{ backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }}
                  >
                    {featureIdx === 0 && <MessageSquare size={18} />}
                    {featureIdx === 1 && <Terminal size={18} />}
                    {featureIdx === 2 && <Users size={18} />}
                    {featureIdx === 3 && <Smartphone size={18} />}
                    {featureIdx === 4 && <Shield size={18} />}
                  </span>
                  <span className="text-sm font-bold">{features[featureIdx].badge}</span>
                </div>

                {featureIdx === 0 && (
                  <div className="mt-6 space-y-3">
                    <div className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>{pick('对话容量 · 第 2 轮', 'Capacity · Round 2')}</span>
                        <span style={{ color: 'var(--fl-primary)' }}>78% → 12%</span>
                      </div>
                      <div className="mt-2.5 h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--fl-inset)' }}>
                        <div className="h-full w-[12%] rounded-full" style={{ backgroundColor: 'var(--fl-success)' }} />
                      </div>
                    </div>
                    {[
                      { icon: '📌', label: pick('必须遵守', 'Must Follow'), text: pick('不修改线上数据库表结构', 'Never alter production DB schema') },
                      { icon: '✅', label: pick('已定方案', 'Decision'), text: pick('登录态统一用 HttpOnly Cookie', 'Use HttpOnly Cookie for auth') },
                      { icon: '⚠️', label: pick('踩过的坑', 'Pitfall'), text: pick('旧轮询方案会导致重复提交', 'Legacy polling caused duplicate writes') },
                    ].map((row) => (
                      <div key={row.label} className="flex items-start gap-3 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--fl-card)' }}>
                        <span>{row.icon}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold">{row.label}</div>
                          <div className="mt-0.5 text-xs" style={{ color: 'var(--fl-ink-2)' }}>{row.text}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {featureIdx === 1 && (
                  <div className="mt-6 space-y-3 font-mono text-xs">
                    {[
                      { step: '#1–#12', eng: 'Claude Code', desc: pick('完成接口设计与数据表实现', 'Built API endpoints & schema') },
                      { step: '#13–#15', eng: 'OpenAI Codex', desc: pick('仅补发最近 3 轮增量 → 补齐单测', 'Delta #13–#15 → added unit tests') },
                      { step: '#16', eng: 'Antigravity', desc: pick('接力核对浏览器渲染与部署', 'Verified browser UI & deployed') },
                    ].map((s) => (
                      <div key={s.eng} className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                        <div className="flex items-center justify-between">
                          <span className="font-bold">{s.eng}</span>
                          <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }}>
                            {s.step}
                          </span>
                        </div>
                        <div className="mt-1.5 font-sans text-xs" style={{ color: 'var(--fl-ink-2)' }}>{s.desc}</div>
                      </div>
                    ))}
                  </div>
                )}

                {featureIdx === 2 && (
                  <div className="mt-6 space-y-2.5">
                    {[
                      { name: pick('前端工程师', 'Frontend'), role: 'Claude Code', msg: pick('顶栏和侧边栏已改完，请 @审查助手 复核。', 'Header & sidebar fixed, @Reviewer please check.') },
                      { name: pick('审查助手', 'Reviewer'), role: 'Antigravity', msg: pick('只读核对通过，无阻塞问题，移交 @测试。', 'Read-only review passed, handing off to @QA.') },
                      { name: pick('测试验收', 'QA'), role: 'Antigravity', msg: pick('四视口真机渲染全绿，同意上线。', '4 viewports green in Chrome, ready to ship.') },
                    ].map((m) => (
                      <div key={m.name} className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold">{m.name}</span>
                          <span className="opacity-70">{m.role}</span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>{m.msg}</p>
                      </div>
                    ))}
                  </div>
                )}

                {featureIdx === 3 && (
                  <div className="mt-6 space-y-3">
                    <div className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>{pick('每日 09:00 自动回归测试', 'Daily 09:00 regression check')}</span>
                        <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: 'var(--fl-success)', color: 'var(--fl-on-success)' }}>
                          {pick('已启用', 'Active')}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs" style={{ color: 'var(--fl-ink-2)' }}>
                        {pick('保存在本机 SQLite，关掉网页也准点执行，结果自动推送到微信或飞书。', 'Stored in local SQLite, runs while browser is closed, notifies WeChat or Feishu.')}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                        <div className="text-xs font-bold">{pick('微信通道', 'WeChat')}</div>
                        <div className="mt-1 text-xs" style={{ color: 'var(--fl-ink-2)' }}>{pick('手机直接发需求收结果', 'Send tasks from phone')}</div>
                      </div>
                      <div className="rounded-2xl p-4" style={{ backgroundColor: 'var(--fl-card)' }}>
                        <div className="text-xs font-bold">{pick('飞书机器人', 'Feishu')}</div>
                        <div className="mt-1 text-xs" style={{ color: 'var(--fl-ink-2)' }}>{pick('支持群聊同步与审批', 'Team alerts & approvals')}</div>
                      </div>
                    </div>
                  </div>
                )}

                {featureIdx === 4 && (
                  <div className="mt-6 space-y-2.5">
                    {[
                      { k: pick('代码仓库', 'Source code'), v: pick('只存在你的电脑磁盘', 'Local disk only') },
                      { k: pick('AI 登录凭证', 'CLI credentials'), v: pick('沿用本机已有登录态，不上传', 'Stays in local CLI profiles') },
                      { k: pick('连接方式', 'Transport'), v: pick('443 端口加密出站，不开公网端口', 'Outbound TLS on 443, no open ports') },
                      { k: pick('跨机同步', 'Cross-host sync'), v: pick('可选本机口令端到端加密', 'Optional passphrase E2EE') },
                    ].map((row) => (
                      <div key={row.k} className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-xs" style={{ backgroundColor: 'var(--fl-card)' }}>
                        <span className="inline-flex items-center gap-2 font-bold">
                          <Lock size={13} style={{ color: 'var(--fl-primary)' }} />
                          {row.k}
                        </span>
                        <span style={{ color: 'var(--fl-ink-2)' }}>{row.v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </section>
      <WavyDivider flip fill="var(--fl-card)" />

      {/* SECTION 7: GET STARTED / INSTALL (FlClash Download Field style) */}
      <section id="download" className="relative overflow-hidden py-16 sm:py-24">
        <OrganicShape
          name="cookie9"
          className="pointer-events-none absolute -right-24 -bottom-24 h-[360px] w-[360px] opacity-65"
          style={{ color: 'var(--fl-primary-soft)' }}
        />

        <div className="relative z-10 mx-auto max-w-[1100px] px-5 sm:px-10">
          <div className="grid items-start gap-8 lg:grid-cols-[0.75fr_1.25fr]">
            <div className="min-w-0">
              <h2 className="text-[clamp(32px,4.5vw,52px)] leading-[1.08] font-extrabold tracking-[-0.035em]">
                {pick('开始使用', 'Get started')}
              </h2>
              <p className="mt-3 text-sm leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                {pick(
                  'macOS 和 Linux 一行命令接入你的电脑，也可以克隆开源仓库部署在自己的服务器上。',
                  'Connect your Mac or Linux machine in one command, or self-host the open-source stack on your own server.',
                )}
              </p>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <Link to="/app" className="fl-cta-btn inline-flex h-11 items-center gap-2 px-5 text-sm font-semibold">
                  <span>{pick('进入工作台', 'Open Workbench')}</span>
                  <ArrowRight size={15} />
                </Link>
                <Link to="/demo" className="fl-pill inline-flex h-11 items-center px-5 text-sm font-semibold">
                  {pick('免登录 Demo', 'Live Demo')}
                </Link>
              </div>
            </div>

            <div className="min-w-0 rounded-[30px] p-5 sm:p-7" style={{ backgroundColor: 'var(--fl-card)' }}>
              <div className="inline-flex rounded-full p-1 text-xs font-semibold" style={{ backgroundColor: 'var(--fl-page)' }}>
                <button
                  type="button"
                  onClick={() => setInstallTab('host')}
                  className="rounded-full px-4 py-1.5 transition"
                  style={
                    installTab === 'host'
                      ? { backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink)' }
                      : { color: 'var(--fl-ink-2)' }
                  }
                >
                  {pick('接入我的电脑', 'Pair my machine')}
                </button>
                <button
                  type="button"
                  onClick={() => setInstallTab('selfhost')}
                  className="rounded-full px-4 py-1.5 transition"
                  style={
                    installTab === 'selfhost'
                      ? { backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink)' }
                      : { color: 'var(--fl-ink-2)' }
                  }
                >
                  {pick('私有化部署', 'Self-host')}
                </button>
              </div>

              <p className="mt-4 text-xs leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                {installTab === 'host'
                  ? pick('登录后在工作台复制 8 位配对码，替换下方 YOUR_PAIR_CODE 运行即可自动识别本机已登录的 AI 终端。', 'Sign in to copy your 8-character pairing code, replace YOUR_PAIR_CODE, and run to connect local terminals.')
                  : pick('使用 Docker Compose 启动独立服务端，所有账号与中继都在你自己的机器上运行。', 'Spin up the full standalone server via Docker Compose on your own infrastructure.')}
              </p>

              <div
                className="mt-4 flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 font-mono text-xs"
                style={{ backgroundColor: 'var(--fl-page)' }}
              >
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{installCmd}</code>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 font-sans text-xs font-semibold transition"
                  style={{ backgroundColor: 'var(--fl-card)', color: 'var(--fl-ink)' }}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Optional Commercial Extension Slot (preserves Cloud overlay compatibility) */}
      <LandingExtensionSlot />

      {/* SECTION 8: CHANGELOG & FOOTER */}
      <section id="changelog" className="mx-auto max-w-[1100px] px-5 pt-6 pb-20 sm:px-10">
        <div className="mb-8 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-[clamp(26px,3.2vw,36px)] font-extrabold tracking-[-0.03em]">
            {pick('更新日志', 'Changelog')}
          </h2>
          <a
            href="https://github.com/Clycheng/MuseDesk/commits/main"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold underline-offset-4 hover:underline"
            style={{ color: 'var(--fl-ink-2)' }}
          >
            {pick('在 GitHub 查看全部提交', 'View all commits on GitHub')}
          </a>
        </div>

        <div className="space-y-4">
          {releases.map((rel) => (
            <article key={rel.ver} className="rounded-[26px] p-5 sm:p-6" style={{ backgroundColor: 'var(--fl-card)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-lg font-extrabold">{rel.ver}</span>
                  {rel.latest && (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                      style={{ backgroundColor: 'var(--fl-primary-soft)', color: 'var(--fl-primary-soft-ink)' }}
                    >
                      {pick('最新', 'Latest')}
                    </span>
                  )}
                </div>
                <time className="text-xs" style={{ color: 'var(--fl-ink-2)' }}>
                  {rel.date}
                </time>
              </div>
              <ul className="mt-3 space-y-1.5 text-sm leading-relaxed" style={{ color: 'var(--fl-ink-2)' }}>
                {rel.items.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: 'var(--fl-primary)' }} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        <footer className="mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-current/10 pt-8 text-xs" style={{ color: 'var(--fl-ink-2)' }}>
          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--fl-ink)' }}>
            <img src="/logo.svg" alt="" width={20} height={20} className="rounded" />
            <span>MuseDesk</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/app" className="hover:underline">{pick('工作台', 'Workbench')}</Link>
            <Link to="/demo" className="hover:underline">{pick('在线演示', 'Demo')}</Link>
            <a href="https://github.com/Clycheng/MuseDesk" target="_blank" rel="noopener noreferrer" className="hover:underline">GitHub</a>
          </div>
        </footer>
      </section>
    </div>
  );
}
