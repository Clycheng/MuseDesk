import { useRef, useState } from 'react';
import { motion, useMotionValueEvent, useScroll, useSpring, useTransform } from 'framer-motion';
import { ArrowRight, Cpu, GitBranch, HardDrive, Layers, RefreshCw, ShieldCheck, Smartphone, Terminal } from 'lucide-react';
import { useT } from '@/lib/i18n';

interface FlowRule {
  src: string;
  srcSub: string;
  badge: string;
  rule: string;
  dstIdx: number;
  dstLabel: string;
}

const CAPABILITY_ROW_A = [
  'Claude Code',
  'OpenAI Codex',
  'Antigravity',
  '换 AI 只补新对话',
  '本机历史一搜即回',
  '78% 安全点交接',
  '全局技能三端共享',
  '危险命令人工审批',
  '本机媒体与 HTML 预览',
  '定时任务自动化',
];

const CAPABILITY_ROW_B = [
  '多人真群聊',
  '跨引擎热切换',
  '微信 ClawBot 扫码直连',
  '飞书 / Lark 长连接',
  '端到端加密跨主机同步',
  'Docker Compose 私有部署',
  '代码与密钥留在本机',
  '历史会话跨引擎检索',
  '443 出站加密通道',
  'PolyForm 开源协议',
];

export function CoreFlowScene() {
  const { pick } = useT();
  const sectionRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const [activeRule, setActiveRule] = useState(0);
  const [activeMetric, setActiveMetric] = useState(0);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });
  const smoothP = useSpring(scrollYProgress, { stiffness: 140, damping: 26, restDelta: 0.0005 });

  // Beat 1: Intro giant title lifts & fades out (0 -> 0.22)
  const introOpacity = useTransform(smoothP, [0, 0.14, 0.22], [1, 1, 0]);
  const introY = useTransform(smoothP, [0, 0.22], [0, -72]);
  const introScale = useTransform(smoothP, [0, 0.22], [1, 0.94]);

  // Beat 2: Live Routing Diagram enters (0.18 -> 0.28), runs 5 steps (0.28 -> 0.70), exits (0.70 -> 0.76)
  const flowOpacity = useTransform(smoothP, [0.16, 0.26, 0.68, 0.76], [0, 1, 1, 0]);
  const flowY = useTransform(smoothP, [0.16, 0.26, 0.68, 0.76], [48, 0, 0, -40]);

  // Beat 3: Architectural Guarantees enters (0.72 -> 0.80) and stays through 1.0
  const perfOpacity = useTransform(smoothP, [0.71, 0.81, 1], [0, 1, 1]);
  const perfY = useTransform(smoothP, [0.71, 0.81], [54, 0]);

  // Drift strip scroll-coupled horizontal translation
  const { scrollYProgress: stripProgress } = useScroll({
    target: stripRef,
    offset: ['start end', 'end start'],
  });
  const rowAX = useTransform(stripProgress, [0, 1], ['0%', '-16%']);
  const rowBX = useTransform(stripProgress, [0, 1], ['-14%', '2%']);

  const rules: FlowRule[] = [
    {
      src: pick('写完登录页，接着补后端', 'Finish UI, then wire backend'),
      srcSub: 'web/src/pages/Login.tsx',
      badge: pick('只补新对话', 'NEW TURNS ONLY'),
      rule: pick('系统只把刚聊过的几句带给下一个 AI，不用重复交代背景', 'Carries over only the latest turns so you never re-explain'),
      dstIdx: 0,
      dstLabel: 'Claude Code',
    },
    {
      src: pick('Claude 限流了，换 Codex 接着写', 'Claude rate-limited, switch to Codex'),
      srcSub: 'Codex CLI',
      badge: pick('直接接手', 'HOT SWAP'),
      rule: pick('已定方案和改过的文件都在，换完引擎立刻接着跑测试', 'Locked decisions and changed files stay ready for Codex'),
      dstIdx: 1,
      dstLabel: 'OpenAI Codex',
    },
    {
      src: pick('群里 @ 不同角色接力推进', 'Mention multiple roles in one chat'),
      srcSub: 'frontend + backend',
      badge: pick('群聊接力', 'GROUP RELAY'),
      rule: pick('前端、后端、测试在同一个群里分工，共享同一份记忆', 'Frontend, backend, and QA share one working memory'),
      dstIdx: 2,
      dstLabel: 'Antigravity',
    },
    {
      src: pick('长对话快满，提前打包交接', 'Long chat nearing limit'),
      srcSub: '78% Safe-Point',
      badge: pick('自动交接', 'AUTO HANDOFF'),
      rule: pick('到 78% 时自动整理规矩和进度，带进新会话不失忆', 'Packs rules and progress at 78% into a fresh session'),
      dstIdx: 3,
      dstLabel: pick('三层工作记忆', 'Working Memory'),
    },
    {
      src: pick('出门在外，手机点一下允许执行', 'Approve a command from your phone'),
      srcSub: 'Outbound HTTPS :443',
      badge: pick('本机执行', 'RUNS LOCALLY'),
      rule: pick('指令加密发回家里电脑执行，源码和密钥始终留在本机', 'Runs on your home machine over :443; code never leaves'),
      dstIdx: 4,
      dstLabel: pick('本机守护进程', 'Local Daemon'),
    },
  ];

  const destinations = [
    { name: 'Claude Code', sub: pick('沿用原会话继续改代码', 'Continues live session'), icon: Terminal },
    { name: 'OpenAI Codex', sub: pick('接着补齐测试与接口', 'Completes API & tests'), icon: Cpu },
    { name: 'Antigravity', sub: pick('全栈核对与布局检查', 'Full-stack verification'), icon: Layers },
    { name: pick('三层工作记忆', 'Working Memory'), sub: pick('留住规则与踩坑记录', 'Keeps rules & pitfalls'), icon: GitBranch },
    { name: pick('本机守护进程', 'Local Daemon'), sub: pick('6 MB 轻量程序本地执行', '6 MB local binary'), icon: HardDrive },
  ];

  const metrics = [
    {
      figure: '3 合 1',
      figureEn: '3-in-1',
      title: pick('换个 AI 接着干，不用重讲一遍', 'Switch AI anytime without repeating yourself'),
      desc: pick(
        'Claude Code、Codex 和 Antigravity 各自记住读到哪一句，切换时只补刚聊过的新内容，不用把前面重新贴一遍。',
        'Claude Code, Codex, and Antigravity each track where they left off, syncing only new turns when you switch.',
      ),
      icon: RefreshCw,
    },
    {
      figure: '78%',
      figureEn: '78%',
      title: pick('不等忘光才补救，快满前自动交棒', 'Auto handoff at 78% before memory fades'),
      desc: pick(
        '对话窗口快满时，系统提前整理好必须遵守的规矩、已定方案和相关文件，带进新会话接着干。',
        'Before compaction erases constraints, MuseDesk packs your rules, decisions, and active files into a clean new window.',
      ),
      icon: ShieldCheck,
    },
    {
      figure: '6 MB',
      figureEn: '6 MB',
      title: pick('远程管得到进度，代码出不了本机', 'Steer work remotely while code stays local'),
      desc: pick(
        '电脑上只跑一个 6 MB 轻量守护进程，仅走 443 出站连接；源码、聊天记录和 API 密钥全部留在本机。',
        'A 6 MB local daemon connects outbound over port 443. Source code, transcripts, and API keys never leave your computer.',
      ),
      icon: Smartphone,
    },
  ];

  useMotionValueEvent(smoothP, 'change', (p) => {
    if (p >= 0.24 && p <= 0.72) {
      const normalized = (p - 0.24) / (0.72 - 0.24);
      const nextIdx = Math.min(rules.length - 1, Math.max(0, Math.floor(normalized * rules.length)));
      setActiveRule((prev) => (prev === nextIdx ? prev : nextIdx));
    }
    if (p >= 0.72) {
      const normalized = (p - 0.72) / (1 - 0.72);
      const nextMetric = Math.min(metrics.length - 1, Math.max(0, Math.floor(normalized * metrics.length)));
      setActiveMetric((prev) => (prev === nextMetric ? prev : nextMetric));
    }
  });

  const scrollToRule = (idx: number) => {
    setActiveRule(idx);
    const el = sectionRef.current;
    if (!el || window.innerWidth < 1024) return;
    const totalScrollable = el.offsetHeight - window.innerHeight;
    const targetP = 0.27 + (idx / rules.length) * 0.42;
    const top = el.getBoundingClientRect().top + window.scrollY + totalScrollable * targetP;
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const scrollToMetric = (idx: number) => {
    setActiveMetric(idx);
    const el = sectionRef.current;
    if (!el || window.innerWidth < 1024) return;
    const totalScrollable = el.offsetHeight - window.innerHeight;
    const targetP = 0.78 + (idx / metrics.length) * 0.18;
    const top = el.getBoundingClientRect().top + window.scrollY + totalScrollable * targetP;
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const currentRule = rules[activeRule];

  return (
    <>
      <section
        id="core"
        ref={sectionRef}
        data-mood="violet"
        data-chapter="core"
        className="md-scene-core relative"
      >
        <div className="md-pin">
          <div className="mx-auto w-full max-w-[1180px] px-5 py-16 sm:px-6 lg:py-0">
            {/* DESKTOP: 3-Beat Scroll-Choreographed Stage */}
            <div className="relative hidden min-h-[600px] lg:block">
              {/* Beat 1: Centered Editorial Opening — Hardcore Underneath, Effortless Up Front */}
              <motion.div
                style={{ opacity: introOpacity, y: introY, scale: introScale }}
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center"
              >
                <span
                  className="mb-5 inline-flex rounded-full px-4 py-1.5 text-[13px] font-semibold"
                  style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                >
                  {pick('底层扎实 · 用着轻快', 'Solid Underneath · Light Up Front')}
                </span>
                <h2 className="text-[clamp(42px,5.8vw,80px)] leading-[1.12] font-extrabold tracking-[-0.04em] text-[var(--ink)]">
                  {pick('看不见的工程硬核，', 'Hardcore engineering underneath,')}
                  <br />
                  <span style={{ color: 'var(--mood-accent)' }}>
                    {pick('看得见的丝滑好用。', 'effortless flow up front.')}
                  </span>
                </h2>
                <p className="mt-5 max-w-[46ch] text-[clamp(16.5px,1.45vw,20px)] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '繁琐的多引擎同步、防失忆交接和本地安全通道都留在后台处理，你面前只有一个清爽好用的聊天工作台。',
                    'Multi-engine sync, anti-amnesia handoffs, and encrypted local relays stay out of sight—leaving one clean chat workspace in front of you.',
                  )}
                </p>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  {[
                    { k: pick('3 合 1', '3-in-1'), v: pick('换 AI 不用重讲', 'Switch AI seamlessly') },
                    { k: '78%', v: pick('快满提前交棒', 'Safe-point handoff') },
                    { k: '6 MB', v: pick('代码留在本机', 'Local-first daemon') },
                  ].map((pill) => (
                    <div
                      key={pill.k}
                      className="inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-[13.5px] shadow-xs"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <span className="font-mono font-extrabold" style={{ color: 'var(--mood-accent)' }}>
                        {pill.k}
                      </span>
                      <span className="font-medium text-[var(--ink-2)]">{pill.v}</span>
                    </div>
                  ))}
                </div>
              </motion.div>

              {/* Beat 2: 5-Step Live Routing Choreography — Plain-Language Hot Swap */}
              <motion.div
                style={{ opacity: flowOpacity, y: flowY }}
                className="absolute inset-0 flex flex-col justify-center"
              >
                <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-semibold" style={{ color: 'var(--mood-accent)' }}>
                      {pick('向下滚动 · 看看每一步怎么衔接', 'Scroll through · See how each handoff works')}
                    </div>
                    <h3 className="mt-1 text-[clamp(28px,3.2vw,42px)] leading-[1.14] font-bold tracking-[-0.03em]">
                      {pick('换个 AI 接着干，不用从头讲一遍。', 'Switch AI mid-task, never explain twice.')}
                    </h3>
                  </div>

                  {/* Active Rule Callout Pill */}
                  <div
                    className="inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-[13px] font-semibold shadow-sm"
                    style={{
                      background: 'var(--mood-surface)',
                      boxShadow: '0 10px 28px -14px rgba(15,23,42,0.18)',
                    }}
                  >
                    <span
                      className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold text-white"
                      style={{ background: 'var(--mood-accent)' }}
                    >
                      {currentRule.badge}
                    </span>
                    <span className="text-[var(--ink)]">{currentRule.rule}</span>
                  </div>
                </div>

                {/* 3-Column Routing Map */}
                <div className="relative grid grid-cols-[1.05fr_0.9fr_1.05fr] items-center gap-5">
                  {/* Left: Event Sources */}
                  <div className="space-y-2.5">
                    {rules.map((r, i) => {
                      const on = i === activeRule;
                      return (
                        <button
                          key={r.src}
                          type="button"
                          onClick={() => scrollToRule(i)}
                          className={`flex w-full items-center justify-between rounded-2xl px-4 py-3.5 text-left transition-all duration-300 ${
                            on ? 'scale-[1.015] shadow-md' : 'opacity-58 hover:opacity-85'
                          }`}
                          style={{
                            background: on ? 'var(--mood-surface)' : 'var(--mood-block)',
                            boxShadow: on ? '0 0 0 2px var(--mood-accent), 0 18px 34px -20px rgba(15,23,42,0.28)' : undefined,
                          }}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[14.5px] font-semibold text-[var(--ink)]">{r.src}</div>
                            <div className="mt-0.5 truncate font-mono text-[11.5px] text-[var(--ink-2)]">{r.srcSub}</div>
                          </div>
                          <span
                            className={`ml-3 h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-300 ${
                              on ? 'scale-125' : 'scale-75 opacity-40'
                            }`}
                            style={{ background: 'var(--mood-accent)' }}
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Center: MuseDesk Relay Hub + Animated SVG Bezier Wires */}
                  <div className="relative flex h-[370px] items-center justify-center">
                    <svg
                      viewBox="0 0 260 370"
                      className="pointer-events-none absolute inset-0 h-full w-full"
                      aria-hidden="true"
                    >
                      {[38, 112, 185, 258, 332].map((yPos, i) => {
                        const isLeftOn = i === activeRule;
                        const isRightOn = i === currentRule.dstIdx;
                        return (
                          <g key={yPos}>
                            <path
                              d={`M 0 ${yPos} C 56 ${yPos}, 64 185, 130 185`}
                              fill="none"
                              stroke={isLeftOn ? 'var(--mood-accent)' : 'color-mix(in srgb, var(--ink) 12%, transparent)'}
                              strokeWidth={isLeftOn ? 2.8 : 1.4}
                              className={isLeftOn ? 'animate-beam-dash' : ''}
                            />
                            <path
                              d={`M 130 185 C 196 185, 204 ${yPos}, 260 ${yPos}`}
                              fill="none"
                              stroke={isRightOn ? 'var(--mood-accent)' : 'color-mix(in srgb, var(--ink) 12%, transparent)'}
                              strokeWidth={isRightOn ? 2.8 : 1.4}
                              className={isRightOn ? 'animate-beam-dash' : ''}
                            />
                          </g>
                        );
                      })}
                    </svg>

                    <div
                      className="relative z-10 flex w-[176px] flex-col items-center rounded-[28px] p-5 text-center shadow-[0_24px_56px_-22px_rgba(15,23,42,0.3)] backdrop-blur-xl"
                      style={{
                        background: 'var(--mood-surface)',
                        boxShadow: '0 0 0 1.5px color-mix(in srgb, var(--mood-accent) 32%, transparent), 0 24px 56px -22px rgba(15,23,42,0.28)',
                      }}
                    >
                      <img src="/logo.svg" alt="MuseDesk" width={40} height={40} className="rounded-xl shadow-xs" />
                      <div className="mt-2.5 text-[14px] font-bold text-[var(--ink)]">MuseDesk Core</div>
                      <div
                        className="mt-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-bold"
                        style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                      >
                        {currentRule.badge}
                      </div>
                      <div className="mt-2 text-[11.5px] text-[var(--ink-2)]">
                        {pick(`步骤 ${activeRule + 1} / ${rules.length}`, `Step ${activeRule + 1} / ${rules.length}`)}
                      </div>
                    </div>
                  </div>

                  {/* Right: Destinations */}
                  <div className="space-y-2.5">
                    {destinations.map((dst, i) => {
                      const on = i === currentRule.dstIdx;
                      const Icon = dst.icon;
                      return (
                        <button
                          key={dst.name}
                          type="button"
                          onClick={() => scrollToRule(i)}
                          className={`flex w-full items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left transition-all duration-300 ${
                            on ? 'scale-[1.015] shadow-md' : 'opacity-58 hover:opacity-85'
                          }`}
                          style={{
                            background: on ? 'var(--mood-surface)' : 'var(--mood-block)',
                            boxShadow: on ? '0 0 0 2px var(--mood-accent), 0 18px 34px -20px rgba(15,23,42,0.28)' : undefined,
                          }}
                        >
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors"
                            style={{
                              background: on ? 'var(--mood-accent)' : 'var(--mood-accent-soft)',
                              color: on ? '#ffffff' : 'var(--mood-accent)',
                            }}
                          >
                            <Icon size={17} />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[14.5px] font-semibold text-[var(--ink)]">{dst.name}</div>
                            <div className="mt-0.5 truncate text-[12px] text-[var(--ink-2)]">{dst.sub}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>

              {/* Beat 3: Concrete Architectural Pillars */}
              <motion.div
                style={{ opacity: perfOpacity, y: perfY }}
                className="absolute inset-0 flex flex-col justify-center"
              >
                <div className="grid items-center gap-10 lg:grid-cols-[0.88fr_1.12fr]">
                  <div>
                    <span
                      className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                      style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                    >
                      {pick('三块硬核底座', 'Three Core Pillars')}
                    </span>
                    <h3 className="mt-4 text-[clamp(30px,3.6vw,48px)] leading-[1.14] font-bold tracking-[-0.035em]">
                      {pick('繁琐的交给底层，', 'Complexity stays underneath,')}
                      <br />
                      {pick('轻松的留给桌面。', 'clarity stays on your screen.')}
                    </h3>
                    <p className="mt-3.5 max-w-[38ch] text-[15.5px] leading-relaxed text-[var(--ink-2)]">
                      {pick(
                        '三端互通、自动防失忆和 6 MB 本机守护进程协同运转，你只管推进需求。',
                        'Unified engines, automatic memory handoffs, and a 6 MB local daemon work quietly so you stay focused on shipping.',
                      )}
                    </p>
                    <div className="mt-6 flex flex-wrap gap-2">
                      {metrics.map((m, i) => (
                        <button
                          key={m.figureEn}
                          type="button"
                          onClick={() => scrollToMetric(i)}
                          className={`rounded-full px-4 py-2 text-[13px] font-semibold transition ${
                            i === activeMetric ? 'text-white shadow-sm' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                          style={{
                            background: i === activeMetric ? 'var(--mood-accent)' : 'var(--mood-block)',
                          }}
                        >
                          {pick(m.figure, m.figureEn)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    {metrics.map((m, i) => {
                      const on = i === activeMetric;
                      const Icon = m.icon;
                      return (
                        <button
                          key={m.figureEn}
                          type="button"
                          onClick={() => scrollToMetric(i)}
                          className={`flex w-full items-start gap-5 rounded-[26px] p-5 text-left transition-all duration-300 ${
                            on ? 'scale-[1.015]' : 'opacity-60 hover:opacity-85'
                          }`}
                          style={{
                            background: on ? 'var(--mood-surface)' : 'var(--mood-block)',
                            boxShadow: on ? '0 0 0 2px var(--mood-accent), 0 24px 48px -24px rgba(15,23,42,0.24)' : undefined,
                          }}
                        >
                          <div
                            className="flex h-14 w-20 shrink-0 flex-col items-center justify-center rounded-2xl font-extrabold tabular-nums"
                            style={{
                              background: on ? 'var(--mood-accent)' : 'var(--mood-accent-soft)',
                              color: on ? '#ffffff' : 'var(--mood-accent)',
                            }}
                          >
                            <span className="text-[20px] leading-none">{pick(m.figure, m.figureEn)}</span>
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[17px] font-bold text-[var(--ink)]">
                              <Icon size={16} style={{ color: 'var(--mood-accent)' }} />
                              <span>{m.title}</span>
                            </div>
                            <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--ink-2)]">{m.desc}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            </div>

            {/* MOBILE / TABLET: Clean Tap-Interactive Fallback */}
            <div className="space-y-8 lg:hidden">
              <div>
                <span
                  className="inline-flex rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold"
                  style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                >
                  {pick('底层扎实 · 用着轻快', 'Solid Underneath · Light Up Front')}
                </span>
                <h2 className="mt-3 text-[30px] leading-[1.15] font-extrabold tracking-[-0.03em]">
                  {pick('看不见的工程硬核，', 'Hardcore engineering underneath,')}
                  <br />
                  <span style={{ color: 'var(--mood-accent)' }}>
                    {pick('看得见的丝滑好用。', 'effortless flow up front.')}
                  </span>
                </h2>
                <p className="mt-2.5 text-[15.5px] leading-relaxed text-[var(--ink-2)]">
                  {pick(
                    '换个 AI 接着干，不用从头讲一遍。一台主机上的 Claude Code、Codex 和 Antigravity 共用同一份上下文，切换后直接接着往下写。',
                    'Switch AI mid-task and never explain twice. Claude Code, Codex, and Antigravity share one local context stream.',
                  )}
                </p>
              </div>

              <div className="space-y-2.5">
                {rules.map((r, i) => {
                  const on = i === activeRule;
                  return (
                    <button
                      key={r.src}
                      type="button"
                      onClick={() => setActiveRule(i)}
                      className="w-full rounded-2xl p-4 text-left transition"
                      style={{
                        background: on ? 'var(--mood-surface)' : 'var(--mood-block)',
                        boxShadow: on ? '0 0 0 2px var(--mood-accent)' : undefined,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[14.5px] font-semibold text-[var(--ink)]">{r.src}</span>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold"
                          style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                        >
                          {r.badge}
                        </span>
                      </div>
                      {on && (
                        <div className="mt-2.5 flex items-center gap-2 text-[13px] text-[var(--ink-2)]">
                          <span>{r.rule}</span>
                          <ArrowRight size={13} className="shrink-0" style={{ color: 'var(--mood-accent)' }} />
                          <span className="shrink-0 font-semibold text-[var(--ink)]">{r.dstLabel}</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {metrics.map((m) => (
                  <div
                    key={m.figureEn}
                    className="rounded-2xl p-4"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    <div className="text-[24px] font-extrabold tabular-nums" style={{ color: 'var(--mood-accent)' }}>
                      {pick(m.figure, m.figureEn)}
                    </div>
                    <div className="mt-1 text-[15px] font-bold text-[var(--ink)]">{m.title}</div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-2)]">{m.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Scroll-Coupled Opposite-Direction Dual-Row Drift Strip */}
      <div ref={stripRef} className="overflow-hidden py-10 sm:py-14" aria-label={pick('支持的能力与生态', 'Capabilities')}>
        <div className="space-y-3">
          <motion.div style={{ x: rowAX }} className="flex w-max gap-3 pl-6">
            {[...CAPABILITY_ROW_A, ...CAPABILITY_ROW_A].map((item, idx) => (
              <span
                key={`a-${idx}`}
                className="inline-flex items-center rounded-full px-4 py-2 text-[14px] font-semibold whitespace-nowrap text-[var(--ink)] shadow-xs"
                style={{ background: 'var(--mood-surface)' }}
              >
                {item}
              </span>
            ))}
          </motion.div>
          <motion.div style={{ x: rowBX }} className="flex w-max gap-3 pl-6">
            {[...CAPABILITY_ROW_B, ...CAPABILITY_ROW_B].map((item, idx) => (
              <span
                key={`b-${idx}`}
                className="inline-flex items-center rounded-full px-4 py-2 text-[14px] font-semibold whitespace-nowrap text-[var(--ink-2)]"
                style={{ background: 'var(--mood-block)' }}
              >
                {item}
              </span>
            ))}
          </motion.div>
        </div>
      </div>
    </>
  );
}
