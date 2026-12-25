import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  FolderGit2,
  Gauge,
  Layers,
  Lock,
  RefreshCw,
  Search,
  Smartphone,
  Sparkles,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

// Ordered strictly by real developer pain intensity & conversion impact:
// 1. Compaction Amnesia -> 2. Shared Session Handoff -> 3. Quota Exhausted Switch -> 4. Mobile Control
// -> 5. Cross-Terminal History Recall -> 6. Global Skill Hub -> 7. Clean Single-Repo Workspace
const SCENE_IDS = ['s0', 's1', 's6', 's3', 's2', 's4', 's5'] as const;
type SceneId = (typeof SCENE_IDS)[number];

const SCENE_ICONS: Record<SceneId, typeof RefreshCw> = {
  s0: Brain,
  s1: RefreshCw,
  s2: Search,
  s3: Smartphone,
  s4: Layers,
  s5: FolderGit2,
  s6: Gauge,
};

export function PainPointShowcase() {
  const { t, pick } = useT();
  const [idx, setIdx] = useState(0);
  const [step, setStep] = useState(0);

  const scene = SCENE_IDS[idx];

  useEffect(() => {
    const stepTimer = window.setInterval(() => setStep((s) => (s + 1) % 3), 2200);
    const sceneTimer = window.setInterval(() => {
      setIdx((i) => (i + 1) % SCENE_IDS.length);
      setStep(0);
    }, 6800);
    return () => {
      window.clearInterval(stepTimer);
      window.clearInterval(sceneTimer);
    };
  }, [idx]);

  return (
    <div className="mt-8">
      {/* Scene Selector Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {SCENE_IDS.map((id, i) => {
          const Icon = SCENE_ICONS[id];
          const active = i === idx;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setIdx(i);
                setStep(0);
              }}
              className={`relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                active
                  ? 'text-white shadow-sm'
                  : 'bg-[var(--mood-block)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="pain-tab"
                  transition={APPLE_SPRING}
                  className="absolute inset-0 rounded-full"
                  style={{ background: 'var(--mood-accent)' }}
                />
              )}
              <Icon size={13} className="relative z-10" />
              <span className="relative z-10">{t(`pain.${id}.title`)}</span>
            </button>
          );
        })}
      </div>

      {/* Main A+C Side-by-Side Animated Stage */}
      <AnimatePresence mode="wait">
        <motion.div
          key={scene}
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.985 }}
          transition={APPLE_SPRING}
          className="mt-5 overflow-hidden rounded-[28px] border border-[var(--sep)] p-4 shadow-[0_30px_80px_-28px_rgba(32,48,120,0.22)] sm:p-6"
          style={{ background: 'var(--mood-surface)' }}
        >
          <div className="mb-5 flex items-center justify-between gap-2">
            <h3 className="text-[clamp(20px,2.4vw,28px)] font-bold tracking-tight">
              {t(`pain.${scene}.title`)}
            </h3>
            <span className="hidden rounded-full bg-[var(--fill)] px-3 py-1 font-mono text-xs font-semibold text-[var(--ink-2)] sm:inline-flex">
              0{idx + 1} / 0{SCENE_IDS.length}
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-center">
            {/* LEFT: BEFORE */}
            <div className="flex min-h-[248px] flex-col rounded-2xl border border-red-500/15 bg-gradient-to-br from-rose-500/[0.04] via-[var(--fill-2)] to-[var(--fill-2)] p-4">
              <div className="mb-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-red-500/10 px-2.5 py-1 text-[11px] font-bold text-red-500">
                <X size={12} strokeWidth={3} />
                {t('pain.before')}
              </div>

              <div className="flex flex-1 flex-col justify-center">
                {scene === 's0' && (
                  <div className="space-y-2.5">
                    <div className="rounded-xl border border-red-500/30 bg-[var(--surface-solid)] p-3 shadow-xs">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold">
                        <span className="font-mono text-[var(--ink-2)]">
                          {pick('上下文窗口', 'Context Window')}
                        </span>
                        <span className="rounded-full bg-red-500/12 px-2 py-0.5 font-mono font-bold text-red-500">
                          {step === 0 ? pick('94% · 被动 /compact!', '94% · /compact!') : pick('上下文失忆', 'Amnesia')}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-red-500/15">
                        <motion.div
                          animate={{ width: step === 0 ? '94%' : '32%' }}
                          transition={{ duration: 0.9 }}
                          className="h-full rounded-full bg-red-500"
                        />
                      </div>
                      <div className="mt-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-500">
                        {t('pain.s0.beforeA')}
                      </div>
                    </div>
                    <motion.div
                      animate={{ opacity: step >= 1 ? 1 : 0.45, x: step >= 1 ? 4 : 0 }}
                      className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-xs text-[var(--ink-2)]"
                    >
                      {t('pain.s0.beforeB')}
                    </motion.div>
                  </div>
                )}

                {scene === 's1' && (
                  <div className="space-y-2.5">
                    <motion.div
                      animate={{ x: step === 1 ? -4 : 0 }}
                      className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs"
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-500">
                        <Sparkles size={11} /> Claude Code
                      </div>
                      <div className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium">
                        {t('pain.s1.beforeA')}
                      </div>
                    </motion.div>
                    <motion.div
                      animate={{ x: step >= 1 ? 6 : 0, scale: step >= 1 ? 1.01 : 0.99 }}
                      className="ml-4 rounded-xl border border-red-500/25 bg-[var(--surface-solid)] p-3 shadow-xs"
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-sky-500">
                        <Terminal size={11} /> Codex
                      </div>
                      <div className="rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-500">
                        {t('pain.s1.beforeB')}
                      </div>
                    </motion.div>
                  </div>
                )}

                {scene === 's2' && (
                  <div className="space-y-2">
                    {['~/.claude/projects/...', '~/.codex/sessions/...', '~/.gemini/antigravity/...'].map((p, i) => (
                      <motion.div
                        key={p}
                        animate={{ opacity: step === i ? 1 : 0.45, x: step === i ? 4 : 0 }}
                        className="flex items-center justify-between rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 font-mono text-[11px] text-[var(--ink-2)]"
                      >
                        <span className="truncate">{p}</span>
                        <span className="text-red-400">?</span>
                      </motion.div>
                    ))}
                    <div className="pt-1 text-center text-xs text-[var(--ink-3)]">{t('pain.s2.beforeA')}</div>
                  </div>
                )}

                {scene === 's3' && (
                  <div className="flex flex-col items-center gap-3 py-3 text-center">
                    <motion.div
                      animate={{ opacity: [0.5, 1, 0.5] }}
                      transition={{ duration: 2, repeat: Infinity }}
                      className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-500"
                    >
                      <AlertTriangle size={26} />
                    </motion.div>
                    <div className="rounded-xl bg-[var(--surface-solid)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] shadow-xs">
                      {t('pain.s3.beforeA')}
                    </div>
                  </div>
                )}

                {scene === 's4' && (
                  <div className="space-y-2">
                    {['.claude/skills', '.codex/skills', '.agents/skills'].map((dir, i) => (
                      <motion.div
                        key={dir}
                        animate={{ scale: step === i ? 1.02 : 1 }}
                        className="flex items-center justify-between rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 font-mono text-[11px]"
                      >
                        <span>cp SKILL.md → {dir}</span>
                        <span className="text-[10px] font-sans text-red-400">×3</span>
                      </motion.div>
                    ))}
                    <div className="pt-1 text-center text-xs text-[var(--ink-3)]">{t('pain.s4.beforeA')}</div>
                  </div>
                )}

                {scene === 's5' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {['wt-auth-1', 'wt-fix-2', 'wt-ui-3', 'wt-test-4', 'wt-old-97', 'wt-old-98'].map((w, i) => (
                      <motion.div
                        key={w}
                        initial={{ opacity: 0.4 }}
                        animate={{ opacity: i <= step * 2 + 1 ? 1 : 0.35 }}
                        className="flex items-center gap-1.5 rounded-lg border border-red-500/20 bg-[var(--surface-solid)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink-2)]"
                      >
                        <FolderGit2 size={11} className="text-red-400" />
                        {w}
                      </motion.div>
                    ))}
                    <div className="col-span-2 pt-1 text-center text-xs font-medium text-red-500">
                      {t('pain.s5.beforeA')}
                    </div>
                  </div>
                )}

                {scene === 's6' && (
                  <div className="space-y-3 py-2">
                    <div className="rounded-xl border border-red-500/30 bg-[var(--surface-solid)] p-3.5 shadow-xs">
                      <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                        <span>Codex Quota</span>
                        <span className="rounded-full bg-red-500/12 px-2 py-0.5 font-mono text-[11px] font-bold text-red-500">
                          0% left
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-red-500/15">
                        <motion.div
                          initial={{ width: '28%' }}
                          animate={{ width: '4%' }}
                          transition={{ duration: 1.4 }}
                          className="h-full rounded-full bg-red-500"
                        />
                      </div>
                      <div className="mt-2 text-xs font-medium text-red-500">{t('pain.s6.beforeA')}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* CENTER ARROW */}
            <div className="hidden h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] md:inline-flex">
              <ArrowRight size={16} strokeWidth={2.5} />
            </div>

            {/* RIGHT: WITH MUSEDESK (C-STYLE REAL PRODUCT UI) */}
            <div className="flex min-h-[248px] flex-col rounded-2xl border border-[var(--accent)]/25 bg-gradient-to-br from-indigo-500/[0.06] via-[var(--surface-solid)] to-sky-500/[0.06] p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent)]">
                  <Check size={12} strokeWidth={3} />
                  {t('pain.after')}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ink-2)]">
                  <img src="/logo.svg" alt="" width={16} height={16} className="rounded-sm" />
                  MuseDesk
                </span>
              </div>

              <div className="flex flex-1 flex-col justify-center">
                {scene === 's0' && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs">
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11px] font-bold text-[var(--accent)]">
                        <Zap size={12} className="shrink-0 fill-current" />
                        <span className="truncate">{t('pain.s0.afterA')}</span>
                      </span>
                      <motion.span
                        key={step >= 1 ? 'clean' : 'warn'}
                        initial={{ opacity: 0, y: -3 }}
                        animate={{ opacity: 1, y: 0 }}
                        className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                          step >= 1
                            ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                            : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {step >= 1 ? '78% → 12% ✓' : pick('78% 安全点', '78% Safe-Point')}
                      </motion.span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-rose-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-rose-600 dark:text-rose-400">
                        {pick('🔒 2 条红线', '🔒 2 Hard Rules')}
                      </span>
                      <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                        {pick('🚧 3 条避坑', '🚧 3 Dead Ends')}
                      </span>
                      <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-300">
                        {pick('📁 4 个热文件', '📁 4 Hot Files')}
                      </span>
                    </div>
                    <div className="rounded-lg bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      {t('pain.s0.afterB')}
                    </div>
                  </div>
                )}

                {scene === 's1' && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs">
                    <div className="flex items-center justify-between border-b border-[var(--sep)] pb-2">
                      <span className="text-[11px] font-semibold text-[var(--ink-2)]">Unified Thread</span>
                      <motion.span
                        key={step >= 1 ? 'codex' : 'claude'}
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--accent)]"
                      >
                        {step >= 1 ? 'Codex ✓' : 'Claude Code'}
                      </motion.span>
                    </div>
                    <div className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium">
                      <span className="mr-1.5 font-bold text-amber-600 dark:text-amber-400">Claude:</span>
                      {t('pain.s1.afterA')}
                    </div>
                    <motion.div
                      animate={{ opacity: step >= 1 ? 1 : 0.35, y: step >= 1 ? 0 : 4 }}
                      className="rounded-lg bg-emerald-500/12 px-2.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
                    >
                      <span className="mr-1.5 font-bold">Codex:</span>
                      {t('pain.s1.afterB')}
                    </motion.div>
                  </div>
                )}

                {scene === 's2' && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs">
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--fill-2)] px-2.5 py-1.5 text-xs text-[var(--ink-2)]">
                      <Search size={12} className="text-[var(--accent)]" />
                      <span className="font-mono">MCP: musedesk_search_sessions</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {['Claude', 'Codex', 'Antigravity'].map((e, i) => (
                        <motion.div
                          key={e}
                          animate={{
                            scale: step === i ? 1.05 : 1,
                            borderColor: step === i ? 'var(--accent)' : 'var(--sep)',
                          }}
                          className="rounded-lg border px-2 py-1.5 text-center text-[11px] font-semibold"
                        >
                          {e} ✓
                        </motion.div>
                      ))}
                    </div>
                    <div className="rounded-lg bg-sky-500/10 px-2.5 py-1.5 text-xs font-semibold text-sky-600 dark:text-sky-300">
                      {t('pain.s2.afterA')}
                    </div>
                  </div>
                )}

                {scene === 's3' && (
                  <div className="flex items-center justify-center gap-3">
                    <motion.div
                      animate={{ y: step === 1 ? -4 : 0 }}
                      className="w-32 rounded-2xl border border-[var(--accent)]/30 bg-[var(--surface-solid)] p-2.5 shadow-sm"
                    >
                      <div className="mb-1.5 flex items-center gap-1 text-[10px] font-bold text-[var(--accent)]">
                        <Smartphone size={11} /> Mobile
                      </div>
                      <div className="rounded-lg bg-[var(--accent)] px-2 py-1 text-center text-[10.5px] font-semibold text-white">
                        Approve ✓
                      </div>
                    </motion.div>
                    <motion.div
                      animate={{ x: [0, 5, 0] }}
                      transition={{ duration: 1.4, repeat: Infinity }}
                      className="text-[var(--accent)]"
                    >
                      <ArrowRight size={16} />
                    </motion.div>
                    <div className="flex-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      {t('pain.s3.afterA')}
                    </div>
                  </div>
                )}

                {scene === 's4' && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs">
                    <div className="flex items-center justify-between rounded-lg bg-violet-500/12 px-2.5 py-1.5 text-xs font-semibold text-violet-600 dark:text-violet-300">
                      <span>~/.agents/skills/ui-pro</span>
                      <span>1×</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {['Claude ✓', 'Codex ✓', 'Antigravity ✓'].map((lbl) => (
                        <motion.div
                          key={lbl}
                          animate={{ opacity: [0.7, 1, 0.7] }}
                          transition={{ duration: 2.2, repeat: Infinity }}
                          className="rounded-lg bg-emerald-500/10 px-2 py-1.5 text-center text-[11px] font-semibold text-emerald-600 dark:text-emerald-300"
                        >
                          {lbl}
                        </motion.div>
                      ))}
                    </div>
                    <div className="text-center text-xs font-medium text-[var(--ink-2)]">{t('pain.s4.afterA')}</div>
                  </div>
                )}

                {scene === 's5' && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold">
                        <FolderGit2 size={14} className="text-[var(--accent)]" />
                        ~/projects/app
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-300">
                        <Lock size={10} /> WriteLease
                      </span>
                    </div>
                    <div className="rounded-lg bg-[var(--fill-2)] px-2.5 py-2 text-xs font-medium text-[var(--ink-2)]">
                      {t('pain.s5.afterA')}
                    </div>
                  </div>
                )}

                {scene === 's6' && (
                  <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs">
                    {[
                      { name: 'Antigravity', pct: 96, color: 'bg-indigo-500' },
                      { name: 'Claude', pct: 84, color: 'bg-amber-500' },
                      { name: 'Codex', pct: 5, color: 'bg-red-400' },
                    ].map((row) => (
                      <div key={row.name} className="space-y-1">
                        <div className="flex justify-between text-[11px] font-semibold">
                          <span>{row.name}</span>
                          <span>{row.pct}%</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--fill)]">
                          <div className={`h-full rounded-full ${row.color}`} style={{ width: `${row.pct}%` }} />
                        </div>
                      </div>
                    ))}
                    <div className="pt-1 text-xs font-semibold text-[var(--accent)]">{t('pain.s6.afterA')}</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
