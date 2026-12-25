import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Brain,
  Check,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Lock,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

export function VisualFeatureTour() {
  const { pick } = useT();
  const [active, setActive] = useState(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => (n + 1) % 3), 2200);
    return () => window.clearInterval(id);
  }, [active]);

  const items = [
    {
      id: 'antiamnesia',
      icon: Brain,
      title: pick('长对话绝不失忆：不忘规矩、不重踩老坑', 'Never lose rules or repeat dead ends in long chats'),
      sub: pick('对话容量到 78% 自动整理记忆、新开一轮，规矩/踩坑/原话 100% 保留，零额外模型费', 'Proactive 78% auto-tidy keeps locked rules, dead ends & verbatim prompts · $0 extra LLM cost'),
    },
    {
      id: 'handoff',
      icon: RefreshCw,
      title: pick('聊天中途，随时换 AI 接着干', 'Switch AIs mid-chat without starting over'),
      sub: pick('不再复制粘贴上下文，想换哪个模型直接点', 'One shared conversation — pick the best brain for each step'),
    },
    {
      id: 'im',
      icon: MessageCircle,
      title: pick('微信 / 飞书直接遥控家里电脑', 'Drive your home computer from WeChat & Feishu'),
      sub: pick('不用装新 App，像发微信一样派活、审批和收结果', 'Send prompts, approve commands, and get results right inside your chat app'),
    },
    {
      id: 'group',
      icon: Users,
      title: pick('把多个 AI 拉进一个群分工合作', 'Put multiple AIs in one group chat'),
      sub: pick('@前端改界面、@后端写接口，同目录干活不撞车', 'Mention specialists to collaborate in the same repo with zero conflicts'),
    },
    {
      id: 'media',
      icon: ImageIcon,
      title: pick('电脑里的图片，网页点开直接看', 'View local images in your browser — zero cloud storage'),
      sub: pick('不上传云盘、不占空间，点哪张实时从本机加密直读哪张', 'Browse Desktop or project screenshots on demand; freed immediately on close'),
    },
    {
      id: 'memory',
      icon: Search,
      title: pick('历史记录与技能，跨工具全打通', 'One search across all history & skills'),
      sub: pick('昨天在其他终端聊过的方案一键找到，技能装一次全端共享', 'Find past decisions across every AI CLI and sync skills automatically'),
    },
  ];

  const cur = items[active];

  return (
    <div className="mt-10 grid items-center gap-8 lg:grid-cols-[0.92fr_1.08fr]">
      {/* Left clickable feature list (plain human copy, zero jargon) */}
      <div className="flex flex-col gap-2">
        {items.map((item, i) => {
          const Icon = item.icon;
          const isCur = i === active;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActive(i);
                setTick(0);
              }}
              className={`flex items-start gap-3.5 rounded-[22px] px-5 py-4 text-left transition ${
                isCur
                  ? 'shadow-[0_18px_40px_-22px_rgba(0,0,0,0.22)] ring-1 ring-black/6 dark:ring-white/10'
                  : 'hover:bg-white/45 dark:hover:bg-white/5'
              }`}
              style={isCur ? { background: 'var(--mood-surface)' } : undefined}
            >
              <span
                className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition"
                style={
                  isCur
                    ? { background: 'var(--mood-accent)', color: '#fff' }
                    : { background: 'var(--mood-block)', color: 'var(--mood-accent)' }
                }
              >
                <Icon size={17} />
              </span>
              <div className="min-w-0">
                <div className="text-[16px] font-bold tracking-tight">{item.title}</div>
                <div className="mt-0.5 text-[13px] leading-snug text-[var(--ink-2)]">{item.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Right Live Animated Visual HTML Showcase Stage */}
      <div
        className="relative flex min-h-[380px] flex-col justify-between overflow-hidden rounded-[32px] p-6 shadow-[0_30px_70px_-28px_rgba(0,0,0,0.22)] ring-1 ring-black/6 sm:p-7 dark:ring-white/10"
        style={{ background: 'var(--mood-surface)' }}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <span
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
            style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
          >
            <Sparkles size={12} />
            {pick(`功能演示 0${active + 1} / 0${items.length}`, `Live Demo 0${active + 1} / 0${items.length}`)}
          </span>
          <span className="truncate text-xs font-medium text-[var(--ink-2)]">{cur.title}</span>
        </div>

        <div className="flex flex-1 flex-col justify-center">
          <AnimatePresence mode="wait">
            {/* 0. Anti-Amnesia Working Memory & Proactive Safe-Point Handoff */}
            {cur.id === 'antiamnesia' && (
              <motion.div
                key="demo-antiamnesia"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={APPLE_SPRING}
                className="space-y-3 rounded-2xl p-4"
                style={{ background: 'var(--mood-block)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
                    <Zap size={13} className="fill-current text-[var(--mood-accent)]" />
                    {pick('对话容量监控 · 满 78% 自动整理', 'Context Capacity · Auto-Tidy at 78%')}
                  </span>
                  <motion.span
                    key={tick >= 2 ? 'reset' : 'warn'}
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                      tick >= 2
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {tick >= 2 ? pick('第 2 轮 · 78% → 12%', 'Round #2 · 78% → 12%') : pick('第 1 轮 · 满 78% 自动整理', 'Round #1 · 78% Auto-Tidy')}
                  </motion.span>
                </div>

                <div className="space-y-2">
                  {[
                    {
                      tag: pick('📌 必须遵守已锁定', '📌 Locked Rule'),
                      tagCls: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
                      text: pick('严禁改动旧表结构，必须 100% 兼容历史数据', 'Never break legacy DB schema — stay 100% backward-compatible'),
                      locked: true,
                    },
                    {
                      tag: pick('🚧 避坑死胡同', '🚧 Dead End'),
                      tagCls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
                      text: pick('方案 A 在并发写入时触发 SQLite 锁冲突（已证伪，勿重试）', 'Approach A deadlocked SQLite under concurrent writes (do not retry)'),
                      locked: false,
                    },
                    {
                      tag: pick('📄 相关文件 + 原话回溯', '📄 Active Files + History'),
                      tagCls: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-300',
                      text: pick('代码变动自动标黄防过期 · 历史原话按需秒回溯', 'Auto-flags stale files on code change · instant verbatim recall on demand'),
                      locked: false,
                    },
                  ].map((row, i) => (
                    <motion.div
                      key={row.tag}
                      animate={{ scale: tick === i ? 1.015 : 1, opacity: i <= tick ? 1 : 0.6 }}
                      transition={APPLE_SPRING}
                      className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs shadow-xs"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div className="min-w-0">
                        <span className={`mr-2 inline-block rounded-full px-2 py-0.5 text-[10.5px] font-bold ${row.tagCls}`}>
                          {row.tag}
                        </span>
                        <span className="font-medium text-[var(--ink)]">{row.text}</span>
                      </div>
                      {row.locked ? (
                        <Lock size={12} className="shrink-0 text-rose-500" />
                      ) : (
                        <Check size={13} className="shrink-0 text-emerald-500" />
                      )}
                    </motion.div>
                  ))}
                </div>
              </motion.div>
            )}

            {/* 1. Seamless Engine Handoff */}
            {cur.id === 'handoff' && (
              <motion.div
                key="demo-handoff"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={APPLE_SPRING}
                className="space-y-3 rounded-2xl p-4"
                style={{ background: 'var(--mood-block)' }}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
                  <span>{pick('同一条对话时间线', 'Single Shared Timeline')}</span>
                  <div className="inline-flex gap-1 rounded-full p-0.5" style={{ background: 'var(--mood-surface)' }}>
                    {['Claude', 'Codex', 'Antigravity'].map((eng, idx) => (
                      <span
                        key={eng}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                          tick === idx ? 'text-white' : 'text-[var(--ink-2)]'
                        }`}
                        style={tick === idx ? { background: 'var(--mood-accent)' } : undefined}
                      >
                        {eng}
                      </span>
                    ))}
                  </div>
                </div>
                {[
                  { who: 'Claude', color: 'text-amber-500', msg: pick('1. 梳理完需求与接口设计 ✓', '1. Drafted architecture & API spec ✓') },
                  { who: 'Codex', color: 'text-sky-500', msg: pick('2. 接着写完后端代码与单元测试 ✓', '2. Built backend & passed unit tests ✓') },
                  { who: 'Antigravity', color: 'text-indigo-500', msg: pick('3. 接着美化前端页面并截图验证 ✓', '3. Polished UI & verified screenshots ✓') },
                ].map((step, i) => (
                  <motion.div
                    key={step.who}
                    animate={{
                      scale: tick === i ? 1.02 : 1,
                      opacity: i <= tick ? 1 : 0.45,
                    }}
                    transition={APPLE_SPRING}
                    className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs font-medium shadow-xs"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    <div>
                      <span className={`mr-2 font-bold ${step.color}`}>{step.who}</span>
                      <span>{step.msg}</span>
                    </div>
                    {i <= tick && <Check size={14} className="shrink-0 text-emerald-500" />}
                  </motion.div>
                ))}
              </motion.div>
            )}

            {/* 2. WeChat & Feishu Remote Control */}
            {cur.id === 'im' && (
              <motion.div
                key="demo-im"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={APPLE_SPRING}
                className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center"
              >
                <div className="space-y-2 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    <Smartphone size={14} /> {pick('微信 ClawBot / 飞书', 'WeChat / Feishu')}
                  </div>
                  <div className="rounded-xl bg-emerald-500 px-3 py-2 text-xs font-medium text-white">
                    {pick('/use codex 顺便把支付 bug 修了', '/use codex fix the checkout bug')}
                  </div>
                  <motion.div
                    animate={{ opacity: tick >= 2 ? 1 : 0.35 }}
                    className="rounded-xl px-3 py-2 text-xs font-medium"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    {pick('✅ 已修复并推送，网页端记录已同步！', '✅ Fixed & pushed — synced to web!')}
                  </motion.div>
                </div>

                <div className="hidden text-[var(--mood-accent)] sm:block">
                  <motion.div animate={{ x: [0, 5, 0] }} transition={{ duration: 1.5, repeat: Infinity }}>
                    <ArrowRight size={20} />
                  </motion.div>
                </div>

                <div className="space-y-2 rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>{pick('家里电脑自动执行', 'Home Machine Runs Live')}</span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                      {pick('免公网 IP', 'Zero Public IP')}
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#12141c] p-3 font-mono text-[11.5px] text-zinc-200">
                    <div className="text-sky-300">→ switched engine: codex</div>
                    <motion.div animate={{ opacity: tick >= 1 ? 1 : 0.25 }} className="mt-1 text-amber-300">
                      → patched billing.go ✓
                    </motion.div>
                    <motion.div animate={{ opacity: tick >= 2 ? 1 : 0.2 }} className="mt-1 text-emerald-400">
                      → reply sent to WeChat ✓
                    </motion.div>
                  </div>
                </div>
              </motion.div>
            )}

            {/* 3. Multi-Agent Group Chat */}
            {cur.id === 'group' && (
              <motion.div
                key="demo-group"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={APPLE_SPRING}
                className="space-y-2.5 rounded-2xl p-4"
                style={{ background: 'var(--mood-block)' }}
              >
                <div
                  className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-xs font-medium text-white"
                  style={{ background: 'var(--mood-accent)' }}
                >
                  {pick('@前端AI 把首页重做，@后端AI 补上接口单测', '@Frontend redesign hero, @Backend add API tests')}
                </div>
                <motion.div
                  animate={{ opacity: tick >= 0 ? 1 : 0.4, x: tick === 0 ? 2 : 0 }}
                  className="rounded-2xl px-3.5 py-2.5 text-xs shadow-xs"
                  style={{ background: 'var(--mood-surface)' }}
                >
                  <span className="mr-2 font-bold text-indigo-500">{pick('前端 AI · Antigravity', 'Frontend · Antigravity')}</span>
                  <span>{pick('收到，已完成新交互动效并保存预览图 ✓', 'On it — interactive demo updated ✓')}</span>
                </motion.div>
                <motion.div
                  animate={{ opacity: tick >= 1 ? 1 : 0.35, x: tick === 1 ? 2 : 0 }}
                  className="rounded-2xl px-3.5 py-2.5 text-xs shadow-xs"
                  style={{ background: 'var(--mood-surface)' }}
                >
                  <span className="mr-2 font-bold text-sky-500">{pick('后端 AI · Codex', 'Backend · Codex')}</span>
                  <span>{pick('接力完成，同目录提交无冲突，单测全绿 ✓', 'Done in the same folder — zero merge conflicts ✓')}</span>
                </motion.div>
              </motion.div>
            )}

            {/* 4. Zero-Storage On-Demand Local Image Viewer */}
            {cur.id === 'media' && (
              <motion.div
                key="demo-media"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={APPLE_SPRING}
                className="space-y-3 rounded-2xl p-4"
                style={{ background: 'var(--mood-block)' }}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    <FolderOpen size={14} className="text-sky-500" />
                    ~/Desktop/homepage-v2.png
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                    <ShieldCheck size={11} /> {pick('云端 0 存储', '0 Bytes on Cloud')}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  {[
                    { step: pick('1. 点击图片', '1. Click Image'), desc: pick('默认不预加载', 'No auto-upload') },
                    { step: pick('2. 本机直读', '2. Stream Live'), desc: pick('加密直传浏览器', 'TLS to RAM only') },
                    { step: pick('3. 关闭即焚', '3. Zero Trace'), desc: pick('立刻释放内存', 'Freed on close') },
                  ].map((s, idx) => (
                    <motion.div
                      key={s.step}
                      animate={{
                        scale: tick === idx ? 1.04 : 1,
                        borderColor: tick === idx ? 'var(--mood-accent)' : 'transparent',
                      }}
                      className="rounded-xl border-2 p-3 shadow-xs"
                      style={{ background: 'var(--mood-surface)' }}
                    >
                      <div className="font-bold text-[var(--ink)]">{s.step}</div>
                      <div className="mt-1 text-[11px] text-[var(--ink-2)]">{s.desc}</div>
                    </motion.div>
                  ))}
                </div>
              </motion.div>
            )}

            {/* 5. Unified Memory & Global Skills */}
            {cur.id === 'memory' && (
              <motion.div
                key="demo-memory"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={APPLE_SPRING}
                className="space-y-3 rounded-2xl p-4"
                style={{ background: 'var(--mood-block)' }}
              >
                <div className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs shadow-xs" style={{ background: 'var(--mood-surface)' }}>
                  <Search size={14} className="text-[var(--mood-accent)]" />
                  <span className="font-medium">{pick('搜索「上周的定价方案」…', 'Search "last week pricing plan"…')}</span>
                  <span className="ml-auto rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-bold text-emerald-600 dark:text-emerald-400">
                    {pick('命中 2 条', '2 hits')}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <motion.div
                    animate={{ y: tick === 1 ? -2 : 0 }}
                    className="rounded-xl p-3 text-xs shadow-xs"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    <div className="font-bold text-sky-500">Codex · 3 天前</div>
                    <div className="mt-1 text-[var(--ink-2)]">{pick('找到完整定价讨论，一键引入当前对话', 'Found full notes — cite in 1 click')}</div>
                  </motion.div>
                  <motion.div
                    animate={{ y: tick === 2 ? -2 : 0 }}
                    className="rounded-xl p-3 text-xs shadow-xs"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    <div className="inline-flex items-center gap-1 font-bold text-violet-500">
                      <Layers size={12} /> {pick('全局技能同步', 'Global Skill Sync')}
                    </div>
                    <div className="mt-1 text-[var(--ink-2)]">{pick('装一次，所有 AI 终端自动学会', 'Install once — every AI learns it')}</div>
                  </motion.div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
