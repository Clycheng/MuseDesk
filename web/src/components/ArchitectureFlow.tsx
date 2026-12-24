import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Cpu, Database, Layers, Play, Sparkles, Zap } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

type FlowTab = 'watermark' | 'mcp' | 'skills';

const SESSION_DOTS = Array.from({ length: 24 }, (_, idx) => {
  const engines = ['Claude', 'Codex', 'Antigravity'] as const;
  const hit = idx === 5 || idx === 16;
  return { id: idx, engine: engines[idx % 3], hit };
});

export function ArchitectureFlow() {
  const { locale } = useT();
  const isZh = locale === 'zh-CN';

  const [tab, setTab] = useState<FlowTab>('watermark');
  const [step, setStep] = useState(0);
  const [mcpPhase, setMcpPhase] = useState<0 | 1 | 2>(0);
  const [skillPhase, setSkillPhase] = useState<0 | 1 | 2>(0);

  const flowTabs: Array<{ id: FlowTab; label: string; icon: typeof Zap }> = [
    { id: 'watermark', label: isZh ? '游标增量接力' : 'Watermark Relay', icon: Zap },
    { id: 'mcp', label: isZh ? '本地 MCP 按需检索' : 'Local Memory MCP', icon: Database },
    { id: 'skills', label: isZh ? '全局 Skill 智能调用' : 'Smart Global Skills', icon: Sparkles },
  ];

  const watermarkSteps = isZh
    ? [
        {
          active: 'claude',
          badge: '第 1～2 轮 · Claude 首发',
          ledger: ['你：定 REST 认证规范', 'Claude：已完成 JWT + PKCE 规范'],
          deltaLabel: 'Claude 游标 = #2',
          packet: '写入 MuseDesk 主账本 (#1..#2)',
        },
        {
          active: 'codex',
          badge: '第 3～4 轮 · 一键切 Codex 接手',
          ledger: ['你：定 REST 认证规范', 'Claude：已完成 JWT + PKCE 规范', '你：按截图加限流中间件', 'Codex：已写入 middleware/ratelimit.go'],
          deltaLabel: 'Codex 继承 #1..#2 · 游标 = #4',
          packet: '同目录直改，0 额外 Worktree',
        },
        {
          active: 'claude-back',
          badge: '第 5 轮 · 切回 Claude 审查',
          ledger: ['你：定 REST 认证规范', 'Claude：已完成 JWT + PKCE 规范', '你：按截图加限流中间件', 'Codex：已写入 middleware/ratelimit.go'],
          deltaLabel: '发现 #4 > Claude(#2) → 仅补增量 #3..#4',
          packet: '原会话续接 · 零重复 Token 浪费',
        },
      ]
    : [
        {
          active: 'claude',
          badge: 'Turns 1–2 · Start with Claude',
          ledger: ['You: Define REST auth spec', 'Claude: Drafted JWT + PKCE spec'],
          deltaLabel: 'Claude watermark = #2',
          packet: 'Saved to MuseDesk ledger (#1..#2)',
        },
        {
          active: 'codex',
          badge: 'Turns 3–4 · Hot-swap to Codex',
          ledger: ['You: Define REST auth spec', 'Claude: Drafted JWT + PKCE spec', 'You: Add rate-limit middleware', 'Codex: Wrote middleware/ratelimit.go'],
          deltaLabel: 'Codex inherits #1..#2 · watermark = #4',
          packet: 'Same workspace dir · 0 extra worktrees',
        },
        {
          active: 'claude-back',
          badge: 'Turn 5 · Switch back to Claude',
          ledger: ['You: Define REST auth spec', 'Claude: Drafted JWT + PKCE spec', 'You: Add rate-limit middleware', 'Codex: Wrote middleware/ratelimit.go'],
          deltaLabel: 'Delta #4 > Claude(#2) → Inject only #3..#4',
          packet: 'Native session resumed · zero token bloat',
        },
      ];

  const skillsPool = [
    { name: 'ui-ux-pro-max', desc: isZh ? '苹果风交互与动效规范' : 'Apple-grade UI & motion specs', match: true },
    { name: 'cangjie', desc: isZh ? '知识与访谈蒸馏' : 'Knowledge distillation', match: false },
    { name: 'copywriting', desc: isZh ? '官网卖点与转化文案' : 'Landing & conversion copy', match: true },
    { name: 'e2e-runner', desc: isZh ? '端到端回归测试' : 'Automated E2E verification', match: false },
    { name: 'create-prd', desc: isZh ? '精简需求文档模板' : 'Concise PRD generator', match: false },
    { name: 'pre-mortem', desc: isZh ? '上线前风险预演' : 'Pre-launch risk checklist', match: false },
  ];

  useEffect(() => {
    const id = window.setInterval(() => {
      if (tab === 'watermark') setStep((s) => (s + 1) % watermarkSteps.length);
      if (tab === 'mcp') setMcpPhase((p) => ((p + 1) % 3) as 0 | 1 | 2);
      if (tab === 'skills') setSkillPhase((p) => ((p + 1) % 3) as 0 | 1 | 2);
    }, 3200);
    return () => window.clearInterval(id);
  }, [tab, watermarkSteps.length]);

  const wm = watermarkSteps[step];

  return (
    <div className="mt-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1.5 rounded-2xl p-1.5" style={{ background: 'var(--mood-block)' }}>
          {flowTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setStep(0);
                  setMcpPhase(0);
                  setSkillPhase(0);
                }}
                className={`relative inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-left text-xs font-semibold transition sm:text-sm ${
                  active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="arch-flow-pill"
                    transition={APPLE_SPRING}
                    className="absolute inset-0 rounded-xl shadow-sm"
                    style={{ background: 'var(--mood-surface)' }}
                  />
                )}
                <Icon size={15} className="relative z-10 shrink-0" style={active ? { color: 'var(--mood-accent)' } : undefined} />
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            if (tab === 'watermark') setStep((s) => (s + 1) % watermarkSteps.length);
            if (tab === 'mcp') setMcpPhase((p) => ((p + 1) % 3) as 0 | 1 | 2);
            if (tab === 'skills') setSkillPhase((p) => ((p + 1) % 3) as 0 | 1 | 2);
          }}
          className="tactile-pill inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-semibold"
          style={{ background: 'var(--mood-surface)' }}
        >
          <Play size={12} /> {isZh ? '下一步演示' : 'Next Step'}
        </button>
      </div>

      <div
        className="relative overflow-hidden rounded-[32px] p-5 shadow-[0_32px_80px_-28px_rgba(0,0,0,0.22)] sm:p-8"
        style={{ background: 'var(--mood-surface)' }}
      >
        <AnimatePresence mode="wait">
          {tab === 'watermark' && (
            <motion.div
              key="watermark"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.28 }}
              className="grid items-center gap-6 lg:grid-cols-[1.05fr_0.95fr]"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span
                    className="pill-sheen inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    <Zap size={12} /> {wm.badge}
                  </span>
                  <div className="flex gap-1.5">
                    {watermarkSteps.map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setStep(i)}
                        aria-label={`Step ${i + 1}`}
                        className={`h-2 rounded-full transition-all ${i === step ? 'w-6' : 'w-2 opacity-35'}`}
                        style={{ background: 'var(--mood-accent)' }}
                      />
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 items-center gap-2.5 pt-2">
                  {[
                    {
                      id: 'claude',
                      label: 'Claude Code',
                      sub: step === 2 ? (isZh ? '原会话续接 + Delta' : 'Resumed + Delta') : isZh ? '游标 #2' : 'Mark #2',
                      lit: wm.active === 'claude' || wm.active === 'claude-back',
                    },
                    {
                      id: 'ledger',
                      label: isZh ? 'MuseDesk 账本' : 'MuseDesk Ledger',
                      sub: `SQLite · ${wm.ledger.length} ${isZh ? '轮' : 'turns'}`,
                      lit: true,
                      center: true,
                    },
                    {
                      id: 'codex',
                      label: 'Codex',
                      sub: step >= 1 ? (isZh ? '游标 #4' : 'Mark #4') : isZh ? '待机 0 Token' : 'Idle · 0 tok',
                      lit: wm.active === 'codex',
                    },
                  ].map((node) => (
                    <motion.div
                      key={node.id}
                      animate={{ scale: node.lit ? 1.03 : 0.96, opacity: node.lit ? 1 : 0.55 }}
                      transition={APPLE_SPRING}
                      className="relative rounded-2xl p-3.5 text-center ring-1"
                      style={{
                        background: node.center ? 'var(--mood-accent-soft)' : 'var(--mood-block)',
                        boxShadow: node.lit ? '0 14px 30px -16px var(--mood-accent)' : 'none',
                        borderColor: node.lit ? 'var(--mood-accent)' : 'transparent',
                      }}
                    >
                      {node.lit ? (
                        <motion.span
                          layoutId="wm-active-dot"
                          transition={APPLE_SPRING}
                          className="mx-auto mb-2 block h-2 w-2 rounded-full"
                          style={{ background: 'var(--mood-accent)' }}
                        />
                      ) : (
                        <span className="mx-auto mb-2 block h-2 w-2 rounded-full bg-zinc-400/40" />
                      )}
                      <div className="text-xs font-bold sm:text-sm">{node.label}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">{node.sub}</div>
                    </motion.div>
                  ))}
                </div>

                <div className="relative overflow-hidden rounded-2xl bg-[#12141c] p-3.5 font-mono text-xs text-zinc-200">
                  <motion.div
                    key={step}
                    initial={{ x: '-100%', opacity: 0.9 }}
                    animate={{ x: '220%', opacity: 0 }}
                    transition={{ duration: 1.5, ease: 'easeInOut' }}
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-sky-400/25 to-transparent"
                  />
                  <div className="flex items-center justify-between gap-2 text-sky-300">
                    <span>{wm.deltaLabel}</span>
                    <span className="text-emerald-400">{isZh ? '✓ 同步完成' : '✓ Synced'}</span>
                  </div>
                  <div className="mt-1 text-zinc-400">{wm.packet}</div>
                </div>
              </div>

              <div className="rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
                <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
                  <span>{isZh ? '统一会话主账本（单条对话）' : 'Unified Thread Ledger'}</span>
                  <span className="font-mono text-[11px]">
                    {step === 2 ? (isZh ? '仅发送绿色增量' : 'Delta only') : isZh ? '实时落盘' : 'Persisted'}
                  </span>
                </div>
                <div className="space-y-2">
                  {wm.ledger.map((line, idx) => {
                    const isDelta = step === 2 && idx >= 2;
                    return (
                      <motion.div
                        key={`${idx}-${line}`}
                        layout
                        initial={{ opacity: 0, x: -10 }}
                        animate={{
                          opacity: step === 2 && idx < 2 ? 0.45 : 1,
                          x: 0,
                          scale: isDelta ? 1.01 : 1,
                        }}
                        transition={APPLE_SPRING}
                        className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium ${
                          isDelta ? 'ring-1 ring-emerald-500/60' : ''
                        }`}
                        style={{ background: 'var(--mood-surface)' }}
                      >
                        <span className="truncate">
                          <span className="mr-1.5 font-mono text-[11px] text-[var(--ink-3)]">#{idx + 1}</span>
                          {line}
                        </span>
                        {isDelta && (
                          <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                            {isZh ? 'Delta 补发' : 'Delta'}
                          </span>
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {tab === 'mcp' && (
            <motion.div
              key="mcp"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.28 }}
              className="grid items-center gap-6 lg:grid-cols-[1.1fr_0.9fr]"
            >
              <div className="relative overflow-hidden rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
                <div className="mb-3 flex items-center justify-between text-xs font-semibold">
                  <span>{isZh ? '本机全局会话索引（178 条三端历史）' : 'Local Session Index (178 sessions)'}</span>
                  <span style={{ color: 'var(--mood-accent)' }}>
                    {mcpPhase === 0
                      ? isZh
                        ? '收到跨记忆任务…'
                        : 'Cross-session query…'
                      : mcpPhase === 1
                        ? isZh
                          ? 'SQLite FTS5 毫秒检索中…'
                          : 'Searching SQLite FTS5…'
                        : isZh
                          ? '仅精准读取 2 条 · 省 98% Token'
                          : 'Read 2 hits · 98% fewer tokens'}
                  </span>
                </div>

                {mcpPhase === 1 && (
                  <motion.div
                    initial={{ x: '-20%' }}
                    animate={{ x: '450%' }}
                    transition={{ duration: 1.4, ease: 'easeInOut' }}
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-sky-400/30 to-transparent"
                  />
                )}

                <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
                  {SESSION_DOTS.map((dot) => {
                    const lit = mcpPhase >= 1 && dot.hit;
                    const dimmed = mcpPhase === 2 && !dot.hit;
                    return (
                      <motion.div
                        key={dot.id}
                        animate={{ scale: lit ? 1.12 : dimmed ? 0.92 : 1, opacity: dimmed ? 0.25 : 1 }}
                        transition={APPLE_SPRING}
                        className="flex h-10 flex-col items-center justify-center rounded-xl text-[10px] font-bold"
                        style={{
                          background: lit ? 'var(--mood-accent)' : 'var(--mood-surface)',
                          color: lit ? '#ffffff' : 'var(--ink-2)',
                          boxShadow: lit ? '0 10px 24px -8px var(--mood-accent)' : 'none',
                        }}
                      >
                        <span>{dot.engine.slice(0, 2)}</span>
                        {lit && <span className="mt-0.5 h-1 w-3 rounded-full bg-white/80" />}
                      </motion.div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div className="rounded-2xl bg-[#12141c] p-4 font-mono text-xs leading-relaxed text-zinc-200">
                  <div className="text-zinc-400">
                    {isZh ? '// 当前引擎用自身 AI 大脑自主调本地 MCP' : '// Active engine calls local MCP on demand'}
                  </div>
                  <motion.div animate={{ opacity: mcpPhase >= 0 ? 1 : 0.3 }} className="mt-1 text-sky-300">
                    1. musedesk_search_sessions(&quot;pricing SSO&quot;)
                  </motion.div>
                  <motion.div animate={{ opacity: mcpPhase >= 1 ? 1 : 0.25 }} className="text-amber-300">
                    {isZh ? '2. 命中 2/178 条候选卡片 (~150 tokens)' : '2. Matched 2/178 compact cards (~150 tokens)'}
                  </motion.div>
                  <motion.div animate={{ opacity: mcpPhase >= 2 ? 1 : 0.25 }} className="text-emerald-400">
                    3. musedesk_read_session(relevant_turns) ✓
                  </motion.div>
                </div>

                <div className="space-y-2">
                  {[
                    {
                      tag: 'Codex #104',
                      title: isZh ? 'Q1 增长定价方案讨论' : 'Q1 Pricing Strategy',
                      detail: isZh ? '已按需提取 3 档定价结论' : 'Extracted 3-tier pricing decision',
                    },
                    {
                      tag: 'Claude #19',
                      title: isZh ? 'Google SSO 改造' : 'Google SSO Refactor',
                      detail: isZh ? '已按需提取 PKCE 回调接口' : 'Extracted PKCE callback contract',
                    },
                  ].map((hit, i) => (
                    <motion.div
                      key={hit.tag}
                      animate={{ opacity: mcpPhase === 2 ? 1 : 0.35, x: mcpPhase === 2 ? 0 : 12 }}
                      transition={{ ...APPLE_SPRING, delay: i * 0.08 }}
                      className="flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-xs"
                      style={{ background: 'var(--mood-block)' }}
                    >
                      <div>
                        <span className="font-bold">{hit.title}</span>
                        <span className="ml-2 text-[var(--ink-2)]">{hit.detail}</span>
                      </div>
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                      >
                        {hit.tag}
                      </span>
                    </motion.div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {tab === 'skills' && (
            <motion.div
              key="skills"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.28 }}
              className="grid items-center gap-6 lg:grid-cols-[0.95fr_1.05fr]"
            >
              <div className="space-y-3">
                <div className="rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
                  <div className="mb-2 flex items-center gap-2 text-xs font-bold">
                    <Layers size={14} style={{ color: 'var(--mood-accent)' }} />
                    {isZh ? '用户提问（无需手动输入 /skill 命令）' : 'User prompt (no manual /skill commands)'}
                  </div>
                  <div className="rounded-xl px-3.5 py-2.5 text-sm font-medium" style={{ background: 'var(--mood-surface)' }}>
                    {isZh
                      ? '“帮我重做官网首屏文案和苹果风格动画，让痛点更抓人。”'
                      : '“Redesign our hero copy and Apple-style motion so the pain points hit instantly.”'}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {['Claude Code', 'Codex', 'Antigravity'].map((eng, i) => (
                    <motion.div
                      key={eng}
                      animate={{ y: skillPhase >= 1 ? [0, -4, 0] : 0, scale: skillPhase === 2 ? 1.03 : 1 }}
                      transition={{ ...APPLE_SPRING, delay: i * 0.08 }}
                      className="rounded-2xl p-3 text-center"
                      style={{ background: 'var(--mood-block)' }}
                    >
                      <Cpu size={16} className="mx-auto mb-1" style={{ color: 'var(--mood-accent)' }} />
                      <div className="text-xs font-bold">{eng}</div>
                      <div className="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                        {skillPhase === 2 ? (isZh ? '已自动加载 ✓' : 'Auto-loaded ✓') : isZh ? '目录已同步' : 'Synced'}
                      </div>
                    </motion.div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl p-4" style={{ background: 'var(--mood-block)' }}>
                <div className="mb-2.5 flex items-center justify-between text-xs font-semibold">
                  <span>{isZh ? '全局已安装 Skill（~/.agents/skills）' : 'Installed Skills (~/.agents/skills)'}</span>
                  <span style={{ color: 'var(--mood-accent)' }}>
                    {skillPhase === 0
                      ? isZh
                        ? '分析任务意图…'
                        : 'Matching intent…'
                      : skillPhase === 1
                        ? isZh
                          ? '自动命中 2 个技能'
                          : 'Matched 2 skills'
                        : isZh
                          ? '已按需读 SKILL.md 执行'
                          : 'Loaded SKILL.md ✓'}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {skillsPool.map((sk) => {
                    const active = skillPhase >= 1 && sk.match;
                    const dimmed = skillPhase >= 1 && !sk.match;
                    return (
                      <motion.div
                        key={sk.name}
                        animate={{ scale: active ? 1.03 : 0.98, opacity: dimmed ? 0.42 : 1 }}
                        transition={APPLE_SPRING}
                        className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
                        style={{
                          background: active ? 'var(--mood-accent)' : 'var(--mood-surface)',
                          color: active ? '#ffffff' : 'var(--ink)',
                          boxShadow: active ? '0 12px 26px -12px var(--mood-accent)' : 'none',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-xs font-bold">{sk.name}</div>
                          <div className={`truncate text-[11px] ${active ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                            {sk.desc}
                          </div>
                        </div>
                        {active && (
                          <motion.span
                            initial={{ scale: 0 }}
                            animate={{ scale: 1 }}
                            transition={APPLE_SPRING}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/25"
                          >
                            <Check size={12} strokeWidth={3} />
                          </motion.span>
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
