import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { Check, Copy, Github, Sparkles, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { ArchitectureFlow } from '@/components/ArchitectureFlow';

function SpotlightCard({
  children,
  className = '',
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 50, y: 50, hover: false });

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    setPos({
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
      hover: true,
    });
  };

  return (
    <motion.div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={() => setPos((p) => ({ ...p, hover: false }))}
      whileHover={{ y: -5, transition: APPLE_SPRING }}
      className={`tactile-card relative overflow-hidden ${className}`}
      style={style}
    >
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: pos.hover ? 1 : 0,
          background: `radial-gradient(360px circle at ${pos.x}% ${pos.y}%, color-mix(in srgb, var(--mood-accent) 16%, transparent), transparent 70%)`,
        }}
      />
      <div className="relative z-10">{children}</div>
    </motion.div>
  );
}

type Mood = 'blue' | 'violet' | 'teal' | 'amber';
type HeroEngine = 'antigravity' | 'codex' | 'claude';

const HERO_DEMOS: Record<HeroEngine, Array<{ role: 'user' | 'ai'; who?: string; chip?: string; cite?: string; text: string }>> = {
  antigravity: [
    { role: 'user', text: '参考上周 Codex 聊的增长方案，帮我把官网首页痛点讲透，顺便套用我装的 Apple UI Skill。' },
    {
      role: 'ai',
      who: '产品设计搭档',
      chip: 'Antigravity · ACP',
      cite: '🔍 已按需查阅 1 条 Codex 历史会话 · 🧩 已自动调用 apple-ui Skill',
      text: '已通过本地 MCP 精准定位到上周的增长方案记录，并自动加载你的全局 UI 技能，首页 4 大痛点模块已重写完成。',
    },
  ],
  codex: [
    { role: 'user', text: '就在这条对话切给你接手：把全局会话游标同步和本地 MCP 单测补齐。' },
    {
      role: 'ai',
      who: '产品设计搭档（已切 Codex）',
      chip: 'Codex · app-server',
      cite: '🔄 游标增量同步已接力 · 0 额外 Worktree',
      text: '已无缝接手刚才的上下文与同一代码目录，完成跨引擎增量游标同步与 MCP 单元测试，全部 Go 单测通过。',
    },
  ],
  claude: [
    { role: 'user', text: '再切回 Claude 审查刚才 Codex 写的内容，没问题就发版。' },
    {
      role: 'ai',
      who: '产品设计搭档（切回 Claude）',
      chip: 'Claude Code · stream-json',
      cite: '🔄 仅补发中间 2 轮增量 · 零 Token 浪费',
      text: '已原会话续接并补齐 Codex 中间改动记录：Ed25519 设备鉴权、跨租户隔离与 16MB 截图帧校验全部安全，可发版。',
    },
  ],
};

const ISLAND_STATES = [
  'Mac mini 在线 · 177 条跨端会话已索引',
  'Antigravity余量 97% · Codex 余量 5% · Claude 就绪',
  '全局 Skill 智能自动调用已开启 · 0 残留 Worktree',
];

const CMP_DATA = {
  after: [
    {
      title: '独立全局会话引擎，随时切引擎接力',
      desc: '单聊上一句用 Claude、下一句切 Codex、再切回Antigravity，MuseDesk 游标增量同步自动接住上下文，群聊 @ 协作共享同一黑板。',
    },
    {
      title: '零额外成本，按需检索全部三端历史',
      desc: '本机 SQLite 索引 CC / Codex / Antigravity所有历史会话，通过本地 MCP 让引擎用自身 AI 大脑只挑最相关的 1～3 条精读，不失忆也不爆 Token。',
    },
    {
      title: '终结 98 个失控 Worktree 与伪工作区',
      desc: '彻底过滤临时任务区，纯聊写方案免选目录；同会话三端直改同一项目目录 + 写入租约防撞，磁盘不再长满副本。',
    },
    {
      title: '全局 Skill 装一次，Agent 自行智能调用',
      desc: '网页装一次同步三端，全局 Skill 目录自动注入 + MCP 按需读取；你只管安装，Agent 自己判断何时触发，不用背斜杠命令。',
    },
    {
      title: '告别卡顿远程桌面，手机电脑随处派活',
      desc: '6MB 静态节点走 443 出站，代码和凭证 100% 留在本机；网页端与手机 PWA/开源 App 直接贴截图、审批命令、看 Git Diff。',
    },
    {
      title: '灵动岛透明余量，三家额度一眼看清',
      desc: '实时读取本机三家真实剩余额度与重置倒计时，哪家余量充足就一键切给哪家接力干活。',
    },
  ],
  before: [
    {
      title: '三端会话彻底割裂，天天当传话筒',
      desc: 'CC 读不到 Codex 昨天定好的方案，Antigravity不知道 CC 刚修的坑，切一次引擎就要手动复制粘贴半天背景。',
    },
    {
      title: '历史记忆翻不到，全量塞入又爆 Token',
      desc: '电脑里攒了一两百条历史记录分散在三个客户端里，需要参考旧决策时根本无从下手。',
    },
    {
      title: 'Worktree 堆满硬盘、伪工作区满天飞',
      desc: 'Codex 任务区、Claude 临时工作区乱成一团，一个仓库不知不觉长出几十上百个残留 Worktree 副本。',
    },
    {
      title: '同一套 Skill 装三遍，每次还要手动敲命令',
      desc: '~/.claude/skills、~/.codex/skills、~/.gemini/config 互不互通，装完还经常忘了手动触发。',
    },
    {
      title: '远程桌面高延迟卡顿，出门彻底没法干活',
      desc: '想远程操作家里 Mac mini 只能开远程桌面，手机根本没法点，窗口切来切去极度影响心流。',
    },
    {
      title: '各家额度盲盒消耗，写到一半撞限流',
      desc: '不知道哪家额度快见底，撞限流后换另一家重头再来，进度和思路直接被打断。',
    },
  ],
};

const FEATURE_CARDS = [
  {
    eyebrow: '全局会话引擎 · 核心壁垒',
    navTitle: '单聊随切引擎 + 群聊公共黑板',
    navSub: '分引擎增量同步游标，切去再切回永远零断层、不重复塞历史',
    title: '会话属于 MuseDesk，引擎只是可热插拔的大脑',
    desc: 'MuseDesk 维护独立主账本并为每个引擎记录同步游标：切给 Codex 时自动补上下文，切回 Claude 时仅补发中间漏掉的几轮增量，支持单聊接力与群聊 @ 协同。',
    lines: [
      { cls: 'text-zinc-400', text: '// 同一条会话：Claude(#2) -> Codex(#4) -> 切回 Claude' },
      { cls: 'text-sky-300', text: 'Watermark: claude_synced=2 < thread_len=4' },
      { cls: 'text-emerald-400', text: 'Inject Delta(#3..#4) -> Claude 原会话无损续接 ✓' },
    ],
  },
  {
    eyebrow: '本地 Memory MCP · 零额外模型费',
    navTitle: '跨端历史记忆，按需挑 1～3 条精读',
    navSub: '纯 Go + SQLite FTS5 本地建索引，借用当前引擎 AI 自主检索',
    title: '不花一分额外 API 费，让三个终端共享大脑',
    desc: '自动只读索引本机 CC / Codex / Antigravity及 MuseDesk 的全部历史会话，暴露本地 MCP 工具给正在干活的引擎：简单问题 0 检索，复杂任务自主挑最相关的 1～3 条精读。',
    lines: [
      { cls: 'text-sky-300', text: 'MCP -> musedesk_search_sessions("增长定价方案")' },
      { cls: 'text-amber-300', text: 'Hit: [codex #104] Q1 定价讨论 · [claude #19] SSO 改造' },
      { cls: 'text-emerald-400', text: 'MCP -> musedesk_read_session(only_relevant_turns) · 0 额外模型费' },
    ],
  },
  {
    eyebrow: 'Smart Global Skill Hub',
    navTitle: '全局 Skill 装一次，Agent 自行智能调用',
    navSub: '三端自动同步 + 轻量目录注入 + MCP 按需加载，用户只管安装',
    title: '用户只管安装，何时调用交给 Agent 自己判断',
    desc: '一次安装自动同步 ~/.agents/skills 到三家引擎，并将精简全局技能目录注入会话；当任务匹配某个 Skill 时，Agent 自主调用 musedesk_read_skill 加载执行，无需手敲命令。',
    lines: [
      { cls: 'text-sky-300', text: 'Install Once -> ~/.agents/skills (同步 Claude / Codex / Antigravity)' },
      { cls: 'text-amber-300', text: 'Auto-Match   -> Agent 识别任务匹配 "apple-ui-polish"' },
      { cls: 'text-emerald-400', text: 'Auto-Invoke  -> musedesk_read_skill("apple-ui-polish") ✓' },
    ],
  },
  {
    eyebrow: '统一目录调度 · 终结 Worktree 爆炸',
    navTitle: '纯聊免选目录，同会话零多余 Worktree',
    navSub: '过滤伪工作区，三端直改同一项目目录，写入租约防并发冲突',
    title: '不再被 98 个残留 Worktree 和临时目录折磨',
    desc: '自动屏蔽 Claude 临时工作区、Codex 日期任务区等噪音目录；非代码任务免选目录即聊，写代码时同会话三端共享一处目录与写入租约，彻底消灭目录污染。',
    lines: [
      { cls: 'text-sky-300', text: 'Workspace: 可选挂载（纯聊走 ~/.musedesk/general）' },
      { cls: 'text-emerald-400', text: 'WriteLease.Acquire("/repo/app") -> 同会话三端直改同一目录' },
      { cls: 'text-zinc-400', text: '0 伪工作区污染 · 0 失控 Worktree 副本' },
    ],
  },
  {
    eyebrow: '全端远程 · 安全零暴露',
    navTitle: '桌面 / 手机贴截图派活，代码永不出本机',
    navSub: '6MB 静态节点 443 出站 + 开源 React 19 / Expo App + Open-Core',
    title: '开源可自建，你的代码与凭证永远留在自己电脑里',
    desc: '支持 Cmd+V 粘贴截图与大输入框，网页 PWA 与开源 React Native 手机端随时审批看 Diff；节点只出站不开端口，源码与各家登录态 100% 留在本机。',
    lines: [
      { cls: 'text-emerald-400', text: 'Host:   6MB 静态节点 + Ed25519 + 仅出站 WSS (443)' },
      { cls: 'text-sky-300', text: 'Client: React 19 PWA + 开源 Expo App + Cmd+V 截图直传' },
    ],
  },
];

const MARQUEE_TAGS = [
  '统一全局会话引擎',
  '本地 MCP 按需跨端记忆',
  '全局 Skill 智能自动调用',
  '游标增量切引擎接力',
  '告别 98 个残留 Worktree',
  'Cmd+V 截图直传三引擎',
  '灵动岛实时剩余额度',
  'Claude Code stream-json',
  'Codex app-server',
  'Antigravity ACP',
  'React 19 PWA + 开源手机端',
  'Docker 3 分钟自建',
];

export function LandingPage() {
  const [mood, setMood] = useState<Mood>('blue');
  const [chapter, setChapter] = useState('top');
  const [pastHero, setPastHero] = useState(false);

  const [heroEng, setHeroEng] = useState<HeroEngine>('antigravity');
  const [islandIdx, setIslandIdx] = useState(0);
  const [cmpMode, setCmpMode] = useState<'after' | 'before'>('after');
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
    document.title = 'MuseDesk — 一个面板，打通你的三端 AI 大脑';
  }, []);

  // Auto-cycle Dynamic Island pill smoothly on landing hero
  useEffect(() => {
    const id = window.setInterval(() => {
      setIslandIdx((i) => (i + 1) % ISLAND_STATES.length);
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
      ? `curl -fsSL ${origin}/install.sh | sh -s -- --pair 你的配对码`
      : 'git clone https://github.com/Clycheng/musedesk.git && cd musedesk/deploy && cp .env.example .env && docker compose up -d';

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
          <a
            href="https://github.com/Clycheng/musedesk"
            target="_blank"
            rel="noopener noreferrer"
            className="tactile-pill hidden h-11.5 items-center gap-2 bg-[var(--mood-surface)]/80 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl sm:inline-flex"
          >
            <Github size={16} /> GitHub 开源
          </a>
          <Link
            to="/demo"
            className="tactile-pill hidden h-11.5 items-center bg-[var(--mood-surface)]/80 px-4 text-sm font-semibold shadow-[0_8px_30px_-14px_rgba(0,0,0,0.16)] backdrop-blur-xl sm:inline-flex"
          >
            交互演示
          </Link>
          <Link
            to="/app"
            className="tactile-pill inline-flex h-11.5 items-center px-5.5 text-[15px] font-semibold text-white shadow-[0_14px_28px_-12px_var(--mood-accent)]"
            style={{ background: 'var(--mood-accent)' }}
          >
            进入工作台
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
                  开源全局 AI 会话引擎 · v0.5
                </motion.span>
                <motion.h1
                  variants={{ hidden: { opacity: 0, y: 20 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="text-[clamp(40px,5.6vw,68px)] leading-[1.06] font-extrabold tracking-[-0.04em]"
                >
                  一个面板，
                  <br />
                  打通你的{' '}
                  <span className="animate-gradient-text bg-gradient-to-br from-[#0071e3] via-[#7d5bf2] to-[#0ea5e9] bg-clip-text text-transparent">
                    三端 AI 大脑
                  </span>
                </motion.h1>
                <motion.p
                  variants={{ hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: APPLE_SPRING } }}
                  className="mt-5.5 max-w-[48ch] text-[clamp(17px,1.8vw,20px)] leading-relaxed text-[var(--ink-2)]"
                >
                  不再只是给三个终端套壳——MuseDesk 在本机建立独立全局会话引擎：单聊随时切 Claude / Codex / Antigravity无损接力，本地 MCP 按需查阅全部三端历史，全局 Skill 装一次自动智能调用，彻底终结失控的 Worktree。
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
                    立即进入工作台
                  </Link>
                  <Link
                    to="/demo"
                    className="tactile-pill inline-flex h-12 items-center px-6 text-[15px] font-semibold"
                    style={{ background: 'var(--mood-block)' }}
                  >
                    免注册体验演示
                  </Link>
                  <a
                    href="#deploy"
                    className="tactile-pill inline-flex h-12 items-center bg-[var(--ink)] px-6 text-[15px] font-semibold text-[var(--mood-surface)]"
                  >
                    一行命令接入主机
                  </a>
                </motion.div>
                <motion.div
                  variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.6 } } }}
                  className="mt-5 flex flex-wrap gap-3 text-[13px] text-[var(--ink-2)]"
                >
                  <span>React 19 + Go Gin + GORM</span>
                  <span>·</span>
                  <span>6MB 静态节点 · 443 端口出站</span>
                  <span>·</span>
                  <span>PolyForm Noncommercial 1.0.0 / 商业授权</span>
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
                  onClick={() => setIslandIdx((i) => (i + 1) % ISLAND_STATES.length)}
                  title="点击切换实时状态预览"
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
                      {ISLAND_STATES[islandIdx]}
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
                      {HERO_DEMOS[heroEng].map((m, i) =>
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

        {/* SECTION 1: PAIN vs SOLUTION */}
        <section id="why" className="py-28" data-chapter="why" data-mood="violet">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <span
              className="mb-4 inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
              style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
            >
              解决了什么问题
            </span>
            <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
              为什么不再忍受
              <br />
              三端失忆、Worktree 爆炸？
            </h2>
            <p className="mt-4 max-w-[60ch] text-[clamp(16px,1.8vw,19px)] text-[var(--ink-2)]">
              同时用 Claude Code、Codex 和Antigravity最痛的不是装三个软件，而是上下文互不相通、历史记忆散落三处、硬盘长满残留 Worktree、Skill 要装三遍还老忘调用——MuseDesk 从底层会话架构一次性解决。
            </p>

            <div className="mt-7 inline-flex gap-1 rounded-full p-1.5" style={{ background: 'var(--mood-block)' }}>
              {(
                [
                  ['after', '用 MuseDesk 之后'],
                  ['before', '以前的折腾日常'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setCmpMode(mode)}
                  className={`relative rounded-full px-5.5 py-2.5 text-sm font-semibold transition ${
                    cmpMode === mode ? 'text-[var(--ink)]' : 'text-[var(--ink-2)]'
                  }`}
                >
                  {cmpMode === mode && (
                    <motion.span
                      layoutId="cmp-pill"
                      transition={APPLE_SPRING}
                      className="absolute inset-0 rounded-full shadow-md"
                      style={{ background: 'var(--mood-surface)' }}
                    />
                  )}
                  <span className="relative z-10">{label}</span>
                </button>
              ))}
            </div>

            <motion.div
              key={cmpMode}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.15 }}
              variants={{ hidden: {}, show: { transition: { staggerChildren: 0.06 } } }}
              className="mt-8 grid gap-4.5 md:grid-cols-3"
            >
              {CMP_DATA[cmpMode].map((item) => (
                <motion.div
                  key={`${cmpMode}-${item.title}`}
                  variants={{
                    hidden: { opacity: 0, y: 20, scale: 0.96 },
                    show: { opacity: 1, y: 0, scale: 1, transition: APPLE_SPRING },
                  }}
                >
                  <SpotlightCard className="h-full p-7 shadow-xs" style={{ background: 'var(--mood-surface)' }}>
                    <span
                      className="mb-4.5 inline-flex h-11.5 w-11.5 items-center justify-center rounded-2xl"
                      style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                    >
                      {cmpMode === 'after' ? <Check size={22} strokeWidth={2.5} /> : <X size={22} strokeWidth={2.5} />}
                    </span>
                    <h3 className="mb-2 text-xl font-bold tracking-tight">{item.title}</h3>
                    <p className="text-[15px] leading-relaxed text-[var(--ink-2)]">{item.desc}</p>
                  </SpotlightCard>
                </motion.div>
              ))}
            </motion.div>

            {/* Live Interactive Architecture Engine Flow */}
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={APPLE_SPRING}
              className="mt-16"
            >
              <div className="mb-2 text-sm font-bold" style={{ color: 'var(--mood-accent)' }}>
                实时架构演出 · 看懂底层如何零断层运转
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
                  任何电脑与手机，打开网址即用
                </span>
                <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
                  远程操作本机，像发微信一样轻
                </h2>
              </div>

              <div className="inline-flex gap-1 rounded-full p-1.5" style={{ background: 'var(--mood-block)' }}>
                {(
                  [
                    ['desktop', '桌面工作台'],
                    ['mobile', '手机远程审批'],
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
                      <div className="px-2 text-xs text-[var(--ink-2)]">群聊</div>
                      <div
                        className="flex items-center justify-between rounded-2xl px-3 py-2.5 text-[13px] font-semibold text-white"
                        style={{ background: 'var(--mood-accent)' }}
                      >
                        <span>开发协同群</span>
                        <span>3 人</span>
                      </div>
                      <div className="mt-2 px-2 text-xs text-[var(--ink-2)]">Agent</div>
                      <div className="flex items-center justify-between rounded-2xl px-3 py-2 text-[13px] font-semibold">
                        <span>前端小助手</span>
                        <span className="text-[var(--ink-2)]">Antigravity</span>
                      </div>
                      <div className="flex items-center justify-between rounded-2xl px-3 py-2 text-[13px] font-semibold">
                        <span>后端老张</span>
                        <span className="text-amber-500">待确认</span>
                      </div>
                      <div className="flex items-center justify-between rounded-2xl px-3 py-2 text-[13px] font-semibold">
                        <span>审查小王</span>
                        <span className="text-[var(--ink-2)]">Claude</span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col gap-3 rounded-[22px] p-4.5" style={{ background: 'var(--mood-block)' }}>
                    <div className="inline-flex items-center gap-2.5 self-center rounded-full bg-[#0c0d12] px-4 py-2 text-xs font-semibold text-white">
                      <span className="h-2 w-2 rounded-full bg-amber-400" />
                      后端老张 等你确认 · Antigravity余量 97% · Codex 余量 5%
                    </div>

                    <div
                      className="max-w-[84%] self-end rounded-[20px] rounded-br-md px-4 py-3 text-[14px] text-white"
                      style={{ background: 'var(--mood-accent)' }}
                    >
                      登录页加 6 位动态验证码，前后端一起做完并跑测试。
                    </div>

                    <div
                      className="max-w-[92%] self-start rounded-[20px] rounded-bl-md px-4 py-3 text-[14px]"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div className="mb-1 flex items-center gap-2 text-xs font-bold">
                        <span>前端小助手</span>
                        <span className="rounded-full px-2 py-0.5 text-[11px] text-[var(--ink-2)]" style={{ background: 'var(--mood-block)' }}>
                          Antigravity · 组长
                        </span>
                      </div>
                      页面输入框和校验提示改好了，已把接口约定写入共享上下文，@后端老张 接着完成服务端校验。
                    </div>

                    <div
                      className="mt-1 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3.5 text-[13px]"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div>
                        <strong className="text-amber-500">后端老张 (Codex) 请求确认：</strong>{' '}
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
                          拒绝
                        </button>
                        <motion.button
                          whileTap={{ scale: 0.93 }}
                          type="button"
                          onClick={() => setMockApproved(true)}
                          className="tactile-pill h-8.5 px-4 text-xs font-semibold text-white"
                          style={{ background: mockApproved ? '#28c840' : 'var(--mood-accent)' }}
                        >
                          {mockApproved ? '已放行 ✓' : '允许执行'}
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
                          ✓ 迁移完成 · 24 个校验单测全绿 (0.82s) · 改动已同步到共享目录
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
              核心架构与特性
            </span>
            <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
              看不见的工程硬核，
              <br />
              看得见的丝滑好用
            </h2>
            <p className="mt-4 max-w-[58ch] text-[clamp(16px,1.8vw,19px)] text-[var(--ink-2)]">
              点击左侧任意特性，切换右侧架构卡片。从前端 React 19 到后端 Go Gin + GORM，每一层都按开源旗舰标准构建。
            </p>

            <div className="mt-10 grid items-center gap-10 lg:grid-cols-[0.92fr_1.08fr]">
              <div className="flex flex-col gap-2">
                {FEATURE_CARDS.map((card, i) => (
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
                {FEATURE_CARDS.map((card, i) => {
                  const pos = (i - activeCard + FEATURE_CARDS.length) % FEATURE_CARDS.length;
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
                {[...MARQUEE_TAGS, ...MARQUEE_TAGS].map((tag, idx) => (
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

        {/* SECTION 4: INSTALL & SELF-HOST */}
        <section id="deploy" className="py-28" data-chapter="deploy" data-mood="amber">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
            <div
              className="grid items-center gap-9 rounded-[38px] p-8 text-white shadow-[0_40px_90px_-34px_var(--mood-accent)] sm:p-14 lg:grid-cols-[0.9fr_1.1fr]"
              style={{ background: 'var(--mood-accent)' }}
            >
              <div>
                <div className="mb-2.5 text-sm font-bold opacity-85">个人非商用免费 · 2 分钟上手</div>
                <div className="text-[clamp(44px,6.5vw,80px)] leading-[0.96] font-extrabold tracking-[-0.045em]">
                  立刻接入
                  <br />
                  你的主机
                </div>
                <p className="mt-4.5 max-w-[38ch] text-base opacity-90">
                  直接注册登录本平台，或将开源代码 clone 到你自己的服务器一行命令部署。
                </p>
                <div className="mt-6.5 flex flex-wrap gap-2.5">
                  <Link to="/app" className="tactile-pill inline-flex h-11.5 items-center bg-white px-5.5 text-sm font-semibold text-[#14161f]">
                    注册 / 登录工作台
                  </Link>
                  <a
                    href="https://github.com/Clycheng/musedesk"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tactile-pill inline-flex h-11.5 items-center bg-white/20 px-5.5 text-sm font-semibold text-white hover:bg-white/30"
                  >
                    查看源码
                  </a>
                </div>
              </div>

              <div className="rounded-[28px] p-6.5 text-[var(--ink)]" style={{ background: 'var(--mood-surface)' }}>
                <div className="mb-4 inline-flex gap-1 rounded-2xl p-1" style={{ background: 'var(--mood-block)' }}>
                  {(
                    [
                      ['host', '接入本机 (Mac / Linux)'],
                      ['selfhost', '开源自建服务端 (Docker)'],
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
                  {installTab === 'host'
                    ? '先进入工作台获取 8 位配对码，在你的开发机终端运行：'
                    : '在任意 1 核 1G 云服务器上 3 分钟自建属于你自己的 MuseDesk：'}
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
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>

                <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-[var(--ink-2)]">
                  <span>支持 macOS (Apple Silicon / Intel) · Linux (x64 / arm64)</span>
                  <span className="font-mono">v0.5.0</span>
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
              工作台
            </Link>
            <Link to="/demo" className="hover:text-[var(--mood-accent)]">
              交互演示
            </Link>
            <a href="https://github.com/Clycheng/musedesk" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--mood-accent)]">
              GitHub
            </a>
            <a href="/install.sh" className="hover:text-[var(--mood-accent)]">
              安装脚本
            </a>
            <a href="/healthz" className="hover:text-[var(--mood-accent)]">
              服务状态
            </a>
          </div>
          <p>MuseDesk · 个人非商用免费（PolyForm Noncommercial 1.0.0）· 企业与商业用途请获取商业授权</p>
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
          aria-label="章节导航"
          className="inline-flex max-w-[calc(100vw-24px)] items-center gap-1 overflow-x-auto rounded-full bg-[var(--mood-surface)]/85 p-1.5 shadow-[0_18px_46px_-16px_rgba(0,0,0,0.28)] backdrop-blur-2xl"
        >
          {(
            [
              ['why', '痛点'],
              ['surface', '跨端'],
              ['features', '特性'],
              ['deploy', '接入'],
            ] as const
          ).map(([id, label]) => (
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
            进入工作台
          </Link>
        </nav>
      </div>
    </div>
  );
}
