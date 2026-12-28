import { useRef, useState } from 'react';
import { motion, useMotionValueEvent, useScroll, useSpring, useTransform, type MotionValue } from 'framer-motion';
import { BookOpen, Globe, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';

// FlClash-inspired 3D stacked perspective poses: [x, y, z, rotateX, rotateY, opacity]
// depth = -1 (passed front), 0 (active front), 1 (next behind), 2 (further behind), 3 (fading in back)
const DECK_POSES: ReadonlyArray<[number, number, number, number, number, number]> = [
  [0, 96, 70, -12, 0, 0],
  [0, 0, 0, 0, 0, 1],
  [-8, -38, -68, 12, 6, 0.96],
  [8, -76, -134, 21, -6, 0.78],
  [0, -104, -200, 28, 0, 0],
];

function smoothStep(v: number) {
  const t = Math.min(Math.max(v, 0), 1);
  return t * t * (3 - 2 * t);
}

// Dwell firmly on each card so front card rests at opacity 1 with zero ghosting, then flip cleanly
function steppedDeckIndex(raw: number, maxIdx: number) {
  const clamped = Math.min(Math.max(raw, 0), maxIdx);
  const base = Math.floor(clamped);
  const frac = clamped - base;
  const flip = smoothStep((frac - 0.22) / 0.56);
  return base + flip;
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function sampleDeckPose(offset: number, count: number) {
  let depth = ((offset % count) + count) % count;
  let seen = 1;
  if (depth > count - 1) {
    const passed = count - depth;
    depth = passed <= 0.5 ? -passed * 2 : count - (passed * 2 - 1);
    if (passed > 0.5) seen = passed * 2 - 1;
  }
  const t = Math.min(Math.max(depth, -1), 3) + 1;
  const idx = Math.min(Math.floor(t), DECK_POSES.length - 2);
  const frac = t - idx;
  const pose = DECK_POSES[idx].map((v, k) => lerp(v, DECK_POSES[idx + 1][k], frac));
  pose[5] *= seen;
  return { depth, pose };
}

interface DeckCardWrapperProps {
  index: number;
  count: number;
  deckAt: MotionValue<number>;
  children: React.ReactNode;
}

function DeckCardSlot({ index, count, deckAt, children }: DeckCardWrapperProps) {
  const transform = useTransform(deckAt, (at) => {
    const { pose } = sampleDeckPose(index - at, count);
    const [x, y, z, rx, ry] = pose;
    return `translate(-50%, -50%) perspective(1100px) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
  });

  const opacity = useTransform(deckAt, (at) => sampleDeckPose(index - at, count).pose[5]);
  const zIndex = useTransform(deckAt, (at) => Math.round(50 - sampleDeckPose(index - at, count).depth * 10));
  const pointerEvents = useTransform(deckAt, (at) => (Math.round(at) === index ? 'auto' : 'none'));
  const background = useTransform(deckAt, (at) => {
    const depth = sampleDeckPose(index - at, count).depth;
    return depth <= 0.25 ? 'var(--mood-surface)' : 'var(--mood-block)';
  });

  return (
    <motion.div
      style={{ transform, opacity, zIndex, pointerEvents, background }}
      className="md-deck-card p-6"
    >
      {children}
    </motion.div>
  );
}

export function FeatureDeckScene() {
  const { pick } = useT();
  const sectionRef = useRef<HTMLElement>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  const features = [
    {
      title: pick('按角色分头跑，在群里一起合', 'Real multi-agent group threads'),
      desc: pick(
        '把负责调研、写稿、审查和执行的 AI 成员拉进同一个群，也可以让平台秘书经你确认后批量搭好团队。需要谁接手就 @ 谁，每步产出都在群里留痕。',
        'Bring research, writing, review, and ops agents into one thread—or let the Platform Secretary spin up a team behind your approval card. Mention a role to hand off each step in plain view.',
      ),
      icon: Users,
      tag: pick('群聊协同', 'Group Thread'),
      footnote: pick('支持审批后批量建员工建群 · 群内多角色接力', 'Approval-gated batch team setup · Multi-role handoffs'),
    },
    {
      title: pick('日常活放手跑，关键步等你拍板', 'Human approval for high-impact actions'),
      desc: pick(
        '对外群发通知、定价终稿定版或清理重要项目目录这类高风险动作，不会在后台偷偷执行。系统会弹出确认卡片，电脑和手机都能一键拍板或拦截。',
        'Public announcements, final pricing sign-off, or destructive folder actions pause for explicit approval—review and allow or block them from desktop or mobile.',
      ),
      icon: ShieldCheck,
      tag: pick('安全拍板', 'Approval Gate'),
      footnote: pick('高风险动作全部留本地记录 · 支持手机端拍板', 'All high-impact actions logged locally · Mobile-ready'),
    },
    {
      title: pick('换个 AI 接着干，不用从头讲一遍', 'Switch AI mid-task without repeating context'),
      desc: pick(
        '某个模型限流或想换思路时，在同一聊天框直接切成 Claude、Codex、Antigravity、DeepSeek 或 Kimi。系统自动补上刚聊过的新对话和规矩，立刻接着干。',
        'Hit a rate limit or want a second opinion? Switch between Claude, Codex, Antigravity, DeepSeek, or Kimi in the same chat—recent turns and rules carry over automatically.',
      ),
      icon: RefreshCw,
      tag: pick('模型热切', 'Hot Swap'),
      footnote: pick('支持多模型与本机插件引擎 · 自动继承增量上下文', 'Multi-model & plugin support · Automatic delta context sync'),
    },
    {
      title: pick('多空间硬隔离，中文检索一搜即回', 'Isolated workspaces & instant memory search'),
      desc: pick(
        '一台电脑可建多个独立工作空间，公私项目的记忆、文档与通知严格分开、互不串味。内置双通道 FTS5 中文检索，历史记录可查可删，技能一次安装即可在各引擎间复用。',
        'Keep work and personal projects strictly separated across isolated workspaces—memories, docs, and alerts never mix. Search history in Chinese or English via dual-channel FTS5, delete entries anytime, and reuse Skills across engines.',
      ),
      icon: BookOpen,
      tag: pick('隔离与记忆', 'Isolation & Memory'),
      footnote: pick('多空间硬隔离防串味 · 双通道 FTS5 检索 · 记忆可见可删', 'Hard workspace isolation · Dual-channel FTS5 · Inspect & delete memories'),
    },
    {
      title: pick('全平台原地升级，多端随时连', 'In-place upgrades & multi-channel control'),
      desc: pick(
        '支持 macOS、Linux 与 Windows 原生运行，节点可在网页一键原地升级，保留本机配置与数据。电脑网页、手机、微信 ClawBot 与飞书都能直连，也支持 Docker Compose 开源自部署。',
        'Runs natively on macOS, Linux, and Windows with one-click in-place upgrades that keep your local config and data intact. Connect from web, mobile, WeChat ClawBot, or Feishu/Lark—or self-host with Docker Compose.',
      ),
      icon: Globe,
      tag: pick('远程与私有化', 'Channels & Deploy'),
      footnote: pick('全平台网页一键原地升级 · 纯出站 443 通道 · 数据与密钥留本机', 'One-click in-place upgrades · Outbound :443 only · Data stays local'),
    },
  ];

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });
  const smoothP = useSpring(scrollYProgress, { stiffness: 150, damping: 28, restDelta: 0.0005 });

  // Maps scroll [0.04, 0.96] -> stepped card index [0, count - 1] with firm dwell on each card
  const deckAt = useTransform(smoothP, (p) => {
    const raw = ((p - 0.04) / 0.92) * (features.length - 1);
    return steppedDeckIndex(raw, features.length - 1);
  });

  useMotionValueEvent(deckAt, 'change', (v) => {
    const rounded = Math.min(features.length - 1, Math.max(0, Math.round(v)));
    setActiveIdx((prev) => (prev === rounded ? prev : rounded));
  });

  const selectFeature = (idx: number) => {
    setActiveIdx(idx);
    const el = sectionRef.current;
    if (!el || window.innerWidth < 1024) return;
    const totalScrollable = el.offsetHeight - window.innerHeight;
    const targetP = 0.04 + (idx / (features.length - 1)) * 0.92;
    const top = el.getBoundingClientRect().top + window.scrollY + totalScrollable * targetP;
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const renderCardContent = (idx: number) => {
    const item = features[idx];
    const Icon = item.icon;

    return (
      <div className="flex h-full flex-col justify-between gap-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 text-[15px] font-bold text-[var(--ink)]">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl text-white"
              style={{ background: 'var(--mood-accent)' }}
            >
              <Icon size={16} />
            </span>
            <span>{item.tag}</span>
          </div>
          <span className="font-mono text-[12px] font-semibold text-[var(--ink-2)]">
            0{idx + 1} / 0{features.length}
          </span>
        </div>

        {/* Card-specific live product UI demonstration */}
        {idx === 0 && (
          <div className="space-y-2.5 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
            {[
              { role: pick('商业调研员', 'Market Researcher'), engine: 'Claude', task: pick('核对 5 家同行定价与核心卖点', 'Compare 5 peers on pricing & offer'), pct: '100%' },
              { role: pick('毒舌主编', 'Sharp Editor'), engine: 'Antigravity', task: pick('删掉空话口号并重写推广短文案', 'Cut fluff and rewrite launch copy'), pct: '85%' },
              { role: pick('运营交付助手', 'Launch Ops'), engine: 'Codex', task: pick('整理朋友圈、主页与私信三版终稿', 'Package final copy for 3 channels'), pct: '65%' },
            ].map((row) => (
              <div
                key={row.role}
                className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[13px]"
                style={{ background: 'var(--mood-surface)' }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                    <span>{row.role}</span>
                    <span className="rounded-md px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]" style={{ background: 'var(--mood-block)' }}>
                      {row.engine}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-[var(--ink-2)]">{row.task}</div>
                </div>
                <span className="shrink-0 font-mono text-[12px] font-bold tabular-nums" style={{ color: 'var(--mood-accent)' }}>
                  {row.pct}
                </span>
              </div>
            ))}
          </div>
        )}

        {idx === 1 && (
          <div className="space-y-3 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
            {[
              { cmd: pick('对外发布定价调整与新品推广终稿', 'Publish final pricing & launch announcement'), status: pick('等待人工拍板', 'Waiting approval'), pending: true },
              { cmd: pick('导出本月项目复盘与诊断文档', 'Export monthly project diagnostic doc'), status: pick('已由你允许', 'Approved by you'), pending: false },
              { cmd: pick('清理历史客户资料与归档目录', 'Delete archived client workspace folder'), status: pick('已拦截', 'Blocked'), blocked: true },
            ].map((c) => (
              <div
                key={c.cmd}
                className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-[12.5px]"
                style={{ background: 'var(--mood-surface)' }}
              >
                <span className="truncate font-semibold text-[var(--ink)]">{c.cmd}</span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    c.pending
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : c.blocked
                        ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {c.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {idx === 2 && (
          <div className="space-y-3 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
            <div className="flex items-center justify-between rounded-xl px-3.5 py-3 text-[13px]" style={{ background: 'var(--mood-surface)' }}>
              <span className="font-semibold text-[var(--ink)]">Claude</span>
              <span className="text-[11.5px] font-medium text-[var(--ink-2)]">{pick('前 18 轮项目共识已同步 ✓', '18 prior turns synced ✓')}</span>
            </div>
            <div className="flex items-center justify-center">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-bold text-white"
                style={{ background: 'var(--mood-accent)' }}
              >
                <RefreshCw size={11} />
                {pick('只补刚才新聊的 3 句，换模型直接接着干', 'Carrying only the 3 newest turns')}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-xl px-3.5 py-3 text-[13px]" style={{ background: 'var(--mood-surface)' }}>
              <span className="font-semibold text-[var(--ink)]">{pick('DeepSeek / Kimi / Codex', 'DeepSeek / Kimi / Codex')}</span>
              <span className="text-[11.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                {pick('无缝接力产出终稿 ✓', 'Resumed & finalized ✓')}
              </span>
            </div>
          </div>
        )}

        {idx === 3 && (
          <div className="space-y-2.5 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
            <div className="rounded-xl px-3.5 py-2.5 text-[12px] font-medium text-[var(--ink-2)]" style={{ background: 'var(--mood-surface)' }}>
              {pick('增长与内容空间检索：“定价诊断方案” → 命中 3 条记录（与主营空间彻底隔离）', 'Scoped search: "pricing diagnostic" → 3 matched items (isolated per project)')}
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-[12.5px]">
              {[
                { name: 'market-research', sub: pick('竞品与行业调研 · 多模型通用', 'Market research · All models') },
                { name: 'editorial-critique', sub: pick('毒舌主编审稿 · 多模型通用', 'Editorial review · All models') },
                { name: 'plain-tone-polish', sub: pick('去 AI 味润色 · 多模型通用', 'Natural rewrite · All models') },
                { name: 'decision-memo', sub: pick('一页纸决策备忘 · 多模型通用', 'Decision memo · All models') },
              ].map((sk) => (
                <div key={sk.name} className="rounded-xl p-3" style={{ background: 'var(--mood-surface)' }}>
                  <div className="font-mono font-bold text-[var(--ink)]">{sk.name}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">{sk.sub}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {idx === 4 && (
          <div className="space-y-3 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
            <div className="grid grid-cols-2 gap-2.5 text-[12.5px]">
              {[
                { name: pick('微信 ClawBot', 'WeChat ClawBot'), note: pick('腾讯 iLink 扫码直连，出门随时发消息', 'QR link via Tencent iLink for mobile chat') },
                { name: pick('飞书 / Lark 长连接', 'Feishu / Lark WS'), note: pick('官方 WebSocket 接入，无需公网 IP', 'Official WebSocket, no public IP needed') },
                { name: pick('网页一键原地升级', 'One-Click Upgrade'), note: pick('macOS / Linux / Windows 原地更新，保留本机配置与数据', 'In-place update across macOS, Linux & Windows, keeping local data') },
                { name: 'Docker Compose', note: pick('开源自托管一键部署到自有服务器', 'One-command open-source self-hosting') },
              ].map((ch) => (
                <div key={ch.name} className="rounded-xl p-3" style={{ background: 'var(--mood-surface)' }}>
                  <div className="font-bold text-[var(--ink)]">{ch.name}</div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--ink-2)]">{ch.note}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink-2)]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--mood-accent)' }} />
          <span>{item.footnote}</span>
        </div>
      </div>
    );
  };

  return (
    <section
      id="features"
      ref={sectionRef}
      data-mood="amber"
      data-chapter="features"
      className="md-scene-deck relative"
    >
      <div className="md-pin">
        <div className="mx-auto w-full max-w-[1180px] px-5 py-16 sm:px-6 lg:py-0">
          <div className="grid items-center gap-10 lg:grid-cols-[0.82fr_1.18fr] lg:gap-14">
            {/* Left Column: 5 Expanding Accordion Copy Views Synced 1:1 with Deck */}
            <div>
              <span
                className="inline-flex rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
                style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
              >
                {pick('核心能力', 'Core Capabilities')}
              </span>
              <h2 className="mt-4 text-[clamp(30px,3.6vw,48px)] leading-[1.12] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
                {pick('分工审批到检索，', 'From group threads to safety,')}
                <br />
                {pick('常用能力全配齐。', 'every daily tool built in.')}
              </h2>

              <div className="md-views mt-6">
                {features.map((f, i) => {
                  const on = activeIdx === i;
                  return (
                    <div key={f.title} className={`md-view ${on ? 'on' : ''}`}>
                      <h3>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => selectFeature(i)}
                          className="md-view-btn text-[clamp(17px,1.5vw,21px)]"
                        >
                          {f.title}
                        </button>
                      </h3>
                      <div className="md-view-body">
                        <p>{f.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Stage: 3D Perspective Stacked Card Deck (Desktop) + Active Card (Mobile) */}
            <div>
              {/* Desktop 3D Perspective Deck */}
              <div className="md-deck-stage hidden lg:block">
                {features.map((f, i) => (
                  <DeckCardSlot key={f.title} index={i} count={features.length} deckAt={deckAt}>
                    {renderCardContent(i)}
                  </DeckCardSlot>
                ))}
              </div>

              {/* Mobile / Tablet Clean Active Card */}
              <div className="md-deck-card-mobile p-5 lg:hidden">
                {renderCardContent(activeIdx)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
