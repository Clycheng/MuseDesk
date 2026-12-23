import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, Github, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';

type Mood = 'blue' | 'violet' | 'teal' | 'amber';
type HeroEngine = 'antigravity' | 'codex' | 'claude';

const HERO_DEMOS: Record<HeroEngine, Array<{ role: 'user' | 'ai'; who?: string; chip?: string; text: string }>> = {
  antigravity: [
    { role: 'user', text: '把顶部额度做成苹果灵动岛，平时只露三个圆环，点开看详情。' },
    {
      role: 'ai',
      who: '前端小助手',
      chip: 'Antigravity · ACP',
      text: '已用 Framer Motion 弹簧物理曲线实现灵动岛展开动画，并接通 agy usage --json 真实余量。',
    },
  ],
  codex: [
    { role: 'user', text: '接手刚才的分支，把 Gin + GORM 事务配对码和跨租户隔离单测补齐。' },
    {
      role: 'ai',
      who: '后端老张',
      chip: 'Codex · app-server',
      text: '已继承共享上下文。已完成 GORM 事务防复用、403 跨租户隔离与 200 帧补帧，全部 Go 单测通过。',
    },
  ],
  claude: [
    { role: 'user', text: '审查刚刚这两轮改动，确认没有安全隐患后准备上线。' },
    {
      role: 'ai',
      who: '审查小王',
      chip: 'Claude Code · stream-json',
      text: '已核对 Argon2id 哈希、HttpOnly Cookie 与 Ed25519 设备身份校验，未发现高危风险。',
    },
  ],
};

const ISLAND_STATES = [
  'Mac mini 在线 · 3 引擎就绪',
  '反重力 1% · Codex 92% · Claude 就绪',
  '开发协同群 · 正在同步全局 Skill',
];

const CMP_DATA = {
  after: [
    {
      title: '打开网址就能指挥本机',
      desc: '告别卡顿的远程桌面，手机和公司电脑打开 musedesk.cc 即可丝滑下达指令、审批命令、看 Diff。',
    },
    {
      title: '同屏拉群，上下文自动接力',
      desc: '让反重力写界面、Codex 写后端、Claude 做审查，全群共享一份代码与上下文账本。',
    },
    {
      title: '装一次 Skill，三端自动同步',
      desc: '网页端输入一次仓库地址，自动挂载到 Claude Code、Codex 与反重力，不重复折腾目录。',
    },
  ],
  before: [
    {
      title: '远程桌面高延迟、窗口满天飞',
      desc: '为了操作家里的 Mac mini，不得不开远程桌面在三个黑框和编辑器之间反复切屏。',
    },
    {
      title: 'Worktree 越积越多、记忆全孤立',
      desc: '切到另一个 AI 就要重新解释背景，各家插件建出的临时 Worktree 目录堆满硬盘。',
    },
    {
      title: '同一套技能要手动装三遍',
      desc: '~/.claude/skills、~/.codex/skills、~/.gemini/config 互不互通，维护成本极高。',
    },
  ],
};

const FEATURE_CARDS = [
  {
    eyebrow: '群聊编排引擎',
    navTitle: 'Agent 即联系人，支持拉群协作',
    navSub: '没有繁琐会话管理；@ 谁就由谁接力，不 @ 时组长自动拆任务',
    title: '把 Claude、Codex、反重力拉进一个群',
    desc: '每个 Agent 绑定固定单聊并支持拉入群聊，成员自动接力并内置防循环上限，切引擎时自动注入最近上下文。',
    lines: [
      { cls: 'text-zinc-400', text: '// 同一条对话，无缝切换引擎接力' },
      { cls: 'text-sky-300', text: '[前端小助手 · Antigravity] 已完成登录表单 → @后端老张' },
      { cls: 'text-emerald-400', text: '[后端老张 · Codex] 已继承共享上下文，正在编写校验接口…' },
    ],
  },
  {
    eyebrow: '写入租约 + 持久化',
    navTitle: '同一份代码，写作租约零冲突',
    navSub: '全群共享主工作区，本地 SQLite 持久化记录，告别残留 Worktree',
    title: '共用一个工作区，不再到处长出 Worktree',
    desc: '普通任务直接共享项目目录，节点守护进程通过写入租约保证不互相覆盖；所有会话与 Agent 落盘本地 SQLite，重启不丢失。',
    lines: [
      { cls: 'text-sky-300', text: 'WriteLease.Acquire("/repo/app", "后端老张")  OK' },
      { cls: 'text-zinc-400', text: '其他成员自动保持只读审查，0 文件冲突、0 残留目录' },
    ],
  },
  {
    eyebrow: 'Unified Skill Hub',
    navTitle: '装一次 Skill，三个终端同时生效',
    navSub: '统一存于 ~/.agents/skills，自动规范化并安全挂载到三家引擎',
    title: '网页安装一次，三端即刻同步',
    desc: '自动写入 ~/.agents/skills 并补全 YAML frontmatter；Antigravity 走 skills.json、Codex 走原生 extraRoots、Claude 走单目录软链，零破坏保护原有技能。',
    lines: [
      { cls: 'text-sky-300', text: '~/.agents/skills/ui-ux-pro-max' },
      { cls: 'text-emerald-400', text: '├── Antigravity → ~/.gemini/config/skills.json' },
      { cls: 'text-emerald-400', text: '├── Codex       → skills/extraRoots/set (保留 .system)' },
      { cls: 'text-emerald-400', text: '└── Claude Code → ~/.claude/skills/ui-ux-pro-max' },
    ],
  },
  {
    eyebrow: '开源现代技术栈',
    navTitle: 'React 19 + Go Gin + GORM + Cobra',
    navSub: '全栈强类型与分层架构，单镜像零依赖自建，也支持 PostgreSQL 扩容',
    title: '为开源社区与长期演进而生的工程架构',
    desc: '前端采用 React 19 + TypeScript + Tailwind v4 + Framer Motion；服务端采用 Go Gin + GORM（纯 Go SQLite 默认 0 依赖，一键切换 PostgreSQL）；客户端基于 Cobra CLI + SQLite。',
    lines: [
      { cls: 'text-sky-300', text: 'web/   → React 19 + TS + Vite 6 + Tailwind v4 + Motion' },
      { cls: 'text-emerald-400', text: 'cloud/ → Go + Gin + GORM (SQLite / PostgreSQL) + WSS Hub' },
      { cls: 'text-amber-300', text: 'node/  → Go + Cobra + SQLite + ACP / app-server / stream-json' },
    ],
  },
  {
    eyebrow: '安全第一 · 零暴露',
    navTitle: '只出站不开端口，代码永不出本机',
    navSub: '443 端口穿透公司网，源码与各家登录凭证 100% 留在你自己的电脑里',
    title: '你的代码与凭证，永远留在你电脑上',
    desc: 'Go 静态单文件客户端仅需 6MB，主动走 443 端口外连，不用配路由器端口映射、不用在公司电脑装 VPN；支持开源一键部署到你自己的服务器。',
    lines: [
      { cls: 'text-emerald-400', text: 'Host:   Ed25519 设备密钥 + 仅出站 WSS (443)' },
      { cls: 'text-sky-300', text: 'Server: Argon2id + HttpOnly Secure JWT + 跨租户 403 隔离' },
    ],
  },
];

const MARQUEE_TAGS = [
  'React 19 + TypeScript',
  'Go Gin + GORM',
  'Cobra CLI + SQLite',
  'Claude Code stream-json',
  'Codex app-server',
  'Antigravity ACP',
  '灵动岛实时额度',
  '跨引擎群聊协作',
  '全局 Skill 一次安装',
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

  useEffect(() => {
    document.title = 'MuseDesk — 一个面板，指挥你的 AI 开发团队';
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
      {/* Ambient Mood Blobs */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div
          className="absolute -top-[12vw] -left-[12vw] h-[52vw] max-h-[720px] w-[52vw] max-w-[720px] rounded-full opacity-75 blur-[90px] transition-colors duration-1000"
          style={{ background: 'var(--mood-blob-a)' }}
        />
        <div
          className="absolute -right-[10vw] -bottom-[10vw] h-[46vw] max-h-[640px] w-[46vw] max-w-[640px] rounded-full opacity-75 blur-[90px] transition-colors duration-1000"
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
              <div>
                <span
                  className="mb-4.5 inline-flex items-center rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                  style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                >
                  开源远程 Vibecoding 平台 · v0.2
                </span>
                <h1 className="text-[clamp(40px,5.6vw,68px)] leading-[1.06] font-extrabold tracking-[-0.04em]">
                  一个面板，
                  <br />
                  指挥你的{' '}
                  <span className="bg-gradient-to-br from-[#0071e3] via-[#7d5bf2] to-[#0ea5e9] bg-clip-text text-transparent">
                    AI 团队
                  </span>
                </h1>
                <p className="mt-5.5 max-w-[48ch] text-[clamp(17px,1.8vw,20px)] leading-relaxed text-[var(--ink-2)]">
                  把本机的 Claude Code、Codex 与反重力收进同一个苹果风网页工作台。告别卡顿的远程桌面与窗口来回切换——随时随地单聊、拉群派活、共用代码与全局技能。
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-3">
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
                </div>
                <div className="mt-5 flex flex-wrap gap-3 text-[13px] text-[var(--ink-2)]">
                  <span>React 19 + Go Gin + GORM</span>
                  <span>·</span>
                  <span>6MB 静态节点 · 443 端口出站</span>
                  <span>·</span>
                  <span>PolyForm Noncommercial 1.0.0 / 商业授权</span>
                </div>
              </div>

              {/* Interactive Hero Workbench Stage */}
              <div className="tactile-card rounded-[34px] bg-[var(--mood-surface)]/90 p-5.5 shadow-[0_34px_80px_-28px_rgba(0,0,0,0.22)] backdrop-blur-2xl">
                <button
                  type="button"
                  onClick={() => setIslandIdx((i) => (i + 1) % ISLAND_STATES.length)}
                  title="点击切换实时状态预览"
                  className="mx-auto mb-4.5 flex items-center gap-3 rounded-full bg-[#0c0d12] px-4 py-2 text-[13px] font-medium text-white shadow-[0_14px_30px_-12px_rgba(0,0,0,0.45)] transition hover:scale-[1.03] active:scale-[0.97]"
                >
                  <span className="h-2 w-2 rounded-full bg-[#28c840] shadow-[0_0_0_4px_rgba(40,200,64,0.22)]" />
                  <span>{ISLAND_STATES[islandIdx]}</span>
                  <span className="inline-flex gap-1.5 border-l border-white/15 pl-2.5" aria-hidden="true">
                    <i className="block h-3 w-3 rounded-full border-2 border-[#ff9f0a]" />
                    <i className="block h-3 w-3 rounded-full border-2 border-[#40c8e0]" />
                    <i className="block h-3 w-3 rounded-full border-2 border-[#7d7aff]" />
                  </span>
                </button>

                <div className="mb-4 grid grid-cols-3 gap-1 rounded-2xl p-1" style={{ background: 'var(--mood-block)' }}>
                  {(
                    [
                      ['antigravity', '反重力'],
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

                <div className="flex min-h-[220px] flex-col gap-2.5">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={heroEng}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.24 }}
                      className="flex flex-col gap-2.5"
                    >
                      {HERO_DEMOS[heroEng].map((m, i) =>
                        m.role === 'user' ? (
                          <div
                            key={i}
                            className="max-w-[84%] self-end rounded-[20px] rounded-br-md px-4 py-3 text-[14px] leading-relaxed text-white"
                            style={{ background: 'var(--mood-accent)' }}
                          >
                            {m.text}
                          </div>
                        ) : (
                          <div
                            key={i}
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
                            {m.text}
                          </div>
                        ),
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </div>

            <div
              className="mt-10 text-center text-[clamp(56px,12.5vw,168px)] leading-[0.88] font-extrabold tracking-[-0.055em] select-none"
              style={{ color: 'color-mix(in srgb, var(--ink) 7%, transparent)' }}
              aria-hidden="true"
            >
              MuseDesk
            </div>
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
              三个终端来回切？
            </h2>
            <p className="mt-4 max-w-[58ch] text-[clamp(16px,1.8vw,19px)] text-[var(--ink-2)]">
              你明明同时拥有 Claude Code、Codex 和反重力，却不得不开着卡顿的远程桌面在几个窗口里复制粘贴、重复装 Skill、清理满地残留的 Worktree。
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

            <div className="mt-8 grid gap-4.5 md:grid-cols-3">
              {CMP_DATA[cmpMode].map((item) => (
                <motion.div
                  key={`${cmpMode}-${item.title}`}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={APPLE_SPRING}
                  className="tactile-card p-7"
                  style={{ background: 'var(--mood-surface)' }}
                >
                  <span
                    className="mb-4.5 inline-flex h-11.5 w-11.5 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    {cmpMode === 'after' ? <Check size={22} strokeWidth={2.5} /> : <X size={22} strokeWidth={2.5} />}
                  </span>
                  <h3 className="mb-2 text-xl font-bold tracking-tight">{item.title}</h3>
                  <p className="text-[15px] leading-relaxed text-[var(--ink-2)]">{item.desc}</p>
                </motion.div>
              ))}
            </div>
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
                        <span className="text-[var(--ink-2)]">反重力</span>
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
                      后端老张 等你确认 · 反重力 1% · Codex 92%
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
                          反重力 · 组长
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
                        <button
                          type="button"
                          onClick={() => setMockApproved(true)}
                          className="tactile-pill h-8.5 px-4 text-xs font-semibold text-white"
                          style={{ background: mockApproved ? '#28c840' : 'var(--mood-accent)' }}
                        >
                          {mockApproved ? '已放行 ✓' : '允许执行'}
                        </button>
                      </div>
                    </div>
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
                          <div key={idx} className={l.cls}>
                            {l.text}
                          </div>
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
                  <span className="font-mono">v0.2.0</span>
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
