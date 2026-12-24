import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  Gauge,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

type SceneKey = 'handoff' | 'quota' | 'mobile';

const SCENES: SceneKey[] = ['handoff', 'quota', 'mobile'];
const SCENE_DURATION_MS = 5200;

export function HeroLiveDemo() {
  const { pick } = useT();
  const [sceneIdx, setSceneIdx] = useState(0);
  const [phase, setPhase] = useState(0); // 0 -> 1 -> 2 inside each scene

  const scene = SCENES[sceneIdx];

  useEffect(() => {
    setPhase(0);
    const t1 = window.setTimeout(() => setPhase(1), 1300);
    const t2 = window.setTimeout(() => setPhase(2), 2700);
    const next = window.setTimeout(() => {
      setSceneIdx((i) => (i + 1) % SCENES.length);
    }, SCENE_DURATION_MS);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(next);
    };
  }, [sceneIdx]);

  const tabs: Array<{ key: SceneKey; icon: typeof RefreshCw; label: string }> = [
    { key: 'handoff', icon: RefreshCw, label: pick('中途换 AI', 'Hot-Swap AI') },
    { key: 'quota', icon: Gauge, label: pick('撞限流秒切', 'Beat Rate Limits') },
    { key: 'mobile', icon: Smartphone, label: pick('微信/手机遥控', 'Phone & WeChat') },
  ];

  return (
    <div className="tactile-card relative overflow-hidden rounded-[34px] bg-[var(--mood-surface)]/92 p-5 shadow-[0_34px_80px_-28px_rgba(0,0,0,0.22)] ring-1 ring-black/6 backdrop-blur-2xl dark:ring-white/10">
      {/* Top Window Chrome + Live Pill */}
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </div>

        <div className="inline-flex items-center gap-2 rounded-full bg-[#0c0d12] px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-sm">
          <span className="relative flex h-2 w-2 items-center justify-center">
            <span className="radar-ring absolute inset-0 rounded-full bg-[#28c840]" />
            <span className="relative h-1.5 w-1.5 rounded-full bg-[#28c840]" />
          </span>
          <span>{pick('Mac mini 已连接 · 零云端存储', 'Mac mini Live · 0 Cloud Storage')}</span>
        </div>
      </div>

      {/* Animated Scene Selector with Live Progress Bar */}
      <div className="mb-4 grid grid-cols-3 gap-1.5 rounded-2xl p-1" style={{ background: 'var(--mood-block)' }}>
        {tabs.map((tab, i) => {
          const Icon = tab.icon;
          const active = i === sceneIdx;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSceneIdx(i)}
              className={`relative overflow-hidden rounded-xl px-2 py-2 text-[12px] font-semibold transition ${
                active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="hero-live-tab"
                  transition={APPLE_SPRING}
                  className="absolute inset-0 rounded-xl shadow-xs"
                  style={{ background: 'var(--mood-surface)' }}
                />
              )}
              <span className="relative z-10 inline-flex items-center justify-center gap-1">
                <Icon size={12} className={active ? 'text-[var(--mood-accent)]' : ''} />
                <span className="truncate">{tab.label}</span>
              </span>
              {active && (
                <motion.span
                  key={`bar-${sceneIdx}`}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: SCENE_DURATION_MS / 1000, ease: 'linear' }}
                  className="absolute right-1.5 bottom-0.5 left-1.5 z-10 h-[2px] origin-left rounded-full"
                  style={{ background: 'var(--mood-accent)' }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Live Animated Product Stage */}
      <div className="relative min-h-[272px] rounded-[22px] p-3.5" style={{ background: 'var(--mood-block)' }}>
        <AnimatePresence mode="wait">
          {scene === 'handoff' && (
            <motion.div
              key="handoff"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={APPLE_SPRING}
              className="flex flex-col gap-2.5"
            >
              {/* User message */}
              <div
                className="max-w-[82%] self-end rounded-2xl rounded-br-sm px-3.5 py-2.5 text-[13px] font-medium text-white shadow-xs"
                style={{ background: 'var(--mood-accent)' }}
              >
                {pick('给登录页加上验证码，前后端一起做好。', 'Add OTP verification to login — frontend & backend.')}
              </div>

              {/* Claude replies */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...APPLE_SPRING, delay: 0.15 }}
                className="rounded-2xl rounded-tl-sm p-3 text-[12.5px] shadow-xs"
                style={{ background: 'var(--mood-surface)' }}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                    <Sparkles size={11} /> Claude Code
                  </span>
                  <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                    LoginPage.tsx ✓
                  </span>
                </div>
                <div className="text-[var(--ink)]">
                  {pick('前端验证码界面已写好，表单校验已就绪。', 'Login OTP form and validation UI are ready.')}
                </div>
              </motion.div>

              {/* Animated Engine Switch Pill */}
              <motion.div
                animate={{ opacity: phase >= 1 ? 1 : 0.35, scale: phase >= 1 ? 1 : 0.96 }}
                transition={APPLE_SPRING}
                className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-sky-500/12 px-3 py-1 text-[11px] font-bold text-sky-600 dark:text-sky-300"
              >
                <RefreshCw size={11} className={phase === 1 ? 'animate-spin' : ''} />
                {pick('在同一个聊天框切换为 Codex · 上下文自动继承', 'Switched to Codex in the same chat · Context kept')}
              </motion.div>

              {/* Codex picks up seamlessly */}
              <AnimatePresence>
                {phase >= 2 && (
                  <motion.div
                    initial={{ opacity: 0, y: 10, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={APPLE_SPRING}
                    className="rounded-2xl rounded-tl-sm p-3 text-[12.5px] shadow-xs ring-1 ring-sky-500/25"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-600 dark:text-sky-400">
                        <Terminal size={11} /> Codex
                      </span>
                      <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                        {pick('24 个测试全绿 ✓', '24 Tests Green ✓')}
                      </span>
                    </div>
                    <div className="text-[var(--ink)]">
                      {pick('已接着 Claude 的改动补完后端接口，直接可上线！', 'Picked up right after Claude — backend API & tests passed!')}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {scene === 'quota' && (
            <motion.div
              key="quota"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={APPLE_SPRING}
              className="flex flex-col gap-3"
            >
              <div className="rounded-2xl p-3.5 shadow-xs" style={{ background: 'var(--mood-surface)' }}>
                <div className="mb-2 flex items-center justify-between text-xs font-bold">
                  <span>{pick('实时余量看板', 'Live Quota Monitor')}</span>
                  <span className="rounded-full bg-red-500/12 px-2 py-0.5 text-[10.5px] text-red-500">
                    {pick('Codex 已限流', 'Codex Rate Limited')}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {[
                    { name: 'Codex', pct: 0, color: 'bg-red-500', tag: '0%' },
                    { name: 'Antigravity', pct: 96, color: 'bg-indigo-500', tag: '96%', pickable: true },
                    { name: 'Claude Code', pct: 84, color: 'bg-amber-500', tag: '84%' },
                  ].map((row) => (
                    <div key={row.name} className="space-y-1">
                      <div className="flex items-center justify-between text-[11.5px] font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          {row.name}
                          {row.pickable && phase >= 1 && (
                            <motion.span
                              initial={{ scale: 0.8, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className="rounded-full bg-indigo-500 px-2 py-0.5 text-[10px] text-white"
                            >
                              {pick('已一键切换 ✓', 'Switched ✓')}
                            </motion.span>
                          )}
                        </span>
                        <span className={row.pct === 0 ? 'text-red-500' : 'text-[var(--ink-2)]'}>{row.tag}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
                        <motion.div
                          initial={{ width: row.pct === 0 ? '24%' : '0%' }}
                          animate={{ width: `${Math.max(row.pct, 3)}%` }}
                          transition={{ duration: 0.9 }}
                          className={`h-full rounded-full ${row.color}`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <AnimatePresence>
                {phase >= 1 && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={APPLE_SPRING}
                    className="flex items-center justify-between gap-2 rounded-2xl bg-emerald-500/12 px-4 py-3 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300"
                  >
                    <span>
                      {phase >= 2
                        ? pick('Antigravity 无缝接手，写完代码并提交 ✓', 'Antigravity resumed seamlessly & shipped ✓')
                        : pick('无需重讲背景，正在交给 Antigravity 继续…', 'Handing off to Antigravity with full context…')}
                    </span>
                    <Check size={15} strokeWidth={3} className="shrink-0" />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {scene === 'mobile' && (
            <motion.div
              key="mobile"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={APPLE_SPRING}
              className="grid gap-3 sm:grid-cols-[0.95fr_auto_1.05fr] sm:items-center"
            >
              {/* Phone / WeChat Side */}
              <div className="rounded-2xl p-3 shadow-xs ring-1 ring-emerald-500/25" style={{ background: 'var(--mood-surface)' }}>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                  <MessageCircle size={13} />
                  {pick('手机微信 / 飞书', 'WeChat / Feishu')}
                </div>
                <div className="rounded-xl bg-emerald-500 px-2.5 py-2 text-[12px] font-medium text-white">
                  {pick('出门了，帮我跑完测试直接部署！', 'Stepped out — run tests & deploy!')}
                </div>
                <motion.div
                  animate={{ scale: phase === 1 ? 1.04 : 1 }}
                  className="mt-2 flex items-center justify-between rounded-xl px-2.5 py-2 text-[11px]"
                  style={{ background: 'var(--mood-block)' }}
                >
                  <span className="font-semibold text-amber-600 dark:text-amber-400">{pick('审批部署？', 'Approve deploy?')}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold text-white transition ${
                      phase >= 1 ? 'bg-emerald-500' : 'bg-[var(--mood-accent)]'
                    }`}
                  >
                    {phase >= 1 ? pick('已允许 ✓', 'Allowed ✓') : pick('允许', 'Allow')}
                  </span>
                </motion.div>
              </div>

              <div className="hidden text-[var(--mood-accent)] sm:block">
                <motion.div animate={{ x: [0, 4, 0] }} transition={{ duration: 1.4, repeat: Infinity }}>
                  <ArrowRight size={18} />
                </motion.div>
              </div>

              {/* Home Mac Mini Side */}
              <div className="rounded-2xl bg-[#12141c] p-3.5 font-mono text-[11.5px] text-zinc-200 shadow-sm">
                <div className="mb-2 flex items-center justify-between text-[10.5px] text-zinc-400">
                  <span>Mac mini (Home)</span>
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <ShieldCheck size={11} /> Local
                  </span>
                </div>
                <div className="space-y-1.5 leading-relaxed">
                  <div className="text-sky-300">$ go test ./... ✓</div>
                  <motion.div animate={{ opacity: phase >= 1 ? 1 : 0.25 }} className="text-amber-300">
                    $ docker compose up -d
                  </motion.div>
                  <motion.div animate={{ opacity: phase >= 2 ? 1 : 0.15 }} className="font-semibold text-emerald-400">
                    ✓ Live on musedesk.cc
                  </motion.div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
