import { ArrowRight, Check, FileText, Layers, RefreshCw, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { HERO_ENGINE_INFO } from '@/features/landing/landingStageData';

export function AiTeamCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const roles = [
    {
      rawId: 'uc-team-res',
      name: isZh ? '调研员' : 'Researcher',
      task: isZh ? '查 5 家竞品定价' : 'Check 5 pricing pages',
      engine: 'Claude' as const,
      grad: 1,
    },
    {
      rawId: 'uc-team-write',
      name: isZh ? '内容编辑' : 'Writer',
      task: isZh ? '起草对比简报' : 'Draft comparison brief',
      engine: 'DeepSeek' as const,
      grad: 4,
    },
    {
      rawId: 'uc-team-rev',
      name: isZh ? '把关评审' : 'Reviewer',
      task: isZh ? '核对数据原链' : 'Verify source links',
      engine: 'Codex' as const,
      grad: 3,
    },
  ];

  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="flex items-center gap-2">
          <GroupAvatar fallbackName={isZh ? '新品调研群' : 'Launch Group'} threadId="uc-ai-team" size={28} />
          <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '新品调研群' : 'Launch Research Group'}</span>
        </div>
        <span className="rounded-full bg-[#0055E5]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0055E5]">
          {step === 0
            ? isZh ? '已配齐 3 位角色' : '3 roles ready'
            : step === 1
              ? isZh ? '并行执行中' : 'Running in parallel'
              : isZh ? '已汇总成简报' : 'Brief ready'}
        </span>
      </div>

      <div className={`rounded-xl border px-3 py-2 text-xs transition ${step === 0 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
        {isZh ? '指令：“整理 5 家竞品定价，做成一页对比表。”' : 'Prompt: “Compare 5 competitor pricing pages in a 1-page brief.”'}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {roles.map((r) => (
          <div
            key={r.rawId}
            className={`rounded-xl border p-2.5 transition ${step === 1 ? 'border-[#0055E5]/50 bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}
          >
            <div className="flex items-center gap-2">
              <AgentAvatar name={r.name} rawId={r.rawId} grad={r.grad} size={24} status={step === 1 ? 'working' : 'idle'} />
              <span className="truncate text-xs font-bold text-[var(--ink)]">{r.name}</span>
            </div>
            <div className="mt-1.5 truncate text-[11px] text-[var(--ink-2)]">{r.task}</div>
            <div className="mt-2">
              <EnginePill engine={r.engine} info={HERO_ENGINE_INFO[r.engine]} />
            </div>
          </div>
        ))}
      </div>

      <div className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-3)]'}`}>
        <span className="inline-flex items-center gap-1.5">
          <Check size={13} />
          {isZh ? '1 页竞品定价简报已汇总，等你查看' : '1-page pricing brief compiled for review'}
        </span>
        <span className="font-mono text-[10.5px]">pricing-brief.md</span>
      </div>
    </div>
  );
}

export function AutomationCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const nodes = [
    { label: isZh ? '1. 自动出稿' : '1. Draft', active: step === 0 },
    { label: isZh ? '2. 自动把关' : '2. Review', active: step === 1 },
    { label: isZh ? '3. 你来拍板' : '3. Sign-off', active: step === 2 },
  ];

  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sep)] pb-3">
        {nodes.map((node, i) => (
          <div key={node.label} className="flex items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                node.active
                  ? 'bg-[#0055E5] text-white'
                  : 'border border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'
              }`}
            >
              {node.label}
            </span>
            {i < nodes.length - 1 ? <ArrowRight size={13} className="text-[var(--ink-3)]" /> : null}
          </div>
        ))}
      </div>

      <div className="space-y-2.5 text-xs">
        <div className={`rounded-xl border px-3 py-2.5 transition ${step === 0 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          {isZh ? '编辑完成初稿 → 自动转给评审检查口径与链接' : 'Writer finished draft → auto-routed to Reviewer'}
        </div>

        <div className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${step === 1 ? 'border-amber-500/55 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <RotateCcw size={13} className="shrink-0" />
          <span>{isZh ? '发现缺少 2 处价格出处 → 自动打回补齐后通过' : 'Missing 2 source links → sent back & fixed automatically'}</span>
        </div>

        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <span>{isZh ? '发布前自动停下：等待你点击确认' : 'Paused before publish: waiting for your click'}</span>
          <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${step === 2 ? 'bg-emerald-600 text-white' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>
            {step === 2 ? (isZh ? '已确认' : 'Approved') : (isZh ? '待确认' : 'Pending')}
          </span>
        </div>
      </div>
    </div>
  );
}

export function A2aCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const groups = [
    { name: isZh ? '内容脚本群' : 'Content Group', status: isZh ? '脚本已定稿' : 'Script ready', ok: true },
    { name: isZh ? '产品评审群' : 'Product Group', status: step === 1 ? (isZh ? '秘书正在催补参数…' : 'Secretary requesting spec…') : (isZh ? '参数已对齐' : 'Spec aligned'), ok: step !== 1 },
    { name: isZh ? '研发联调群' : 'Dev Group', status: isZh ? '主流程通过' : 'Checks green', ok: true },
  ];

  return (
    <div className="grid h-full grid-cols-1 gap-3 p-4 sm:grid-cols-[0.85fr_1.15fr] sm:p-5">
      <div className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${step === 0 ? 'border-[#0055E5] bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
        <div className="flex items-center gap-2">
          <AgentAvatar name={isZh ? '平台秘书' : 'Secretary'} rawId="uc-a2a-sec" grad={2} size={28} status="working" />
          <div>
            <div className="text-xs font-bold text-[var(--ink)]">{isZh ? '平台秘书' : 'Secretary'}</div>
            <div className="text-[10.5px] text-[var(--ink-2)]">{isZh ? '跨 3 个群盯进度' : 'Watching 3 groups'}</div>
          </div>
        </div>
        <div className={`mt-3 rounded-lg px-2.5 py-2 text-[11px] leading-snug ${step === 2 ? 'bg-emerald-500/12 font-semibold text-emerald-800 dark:text-emerald-300' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
          {step === 2
            ? isZh ? '✓ 3 条线进展已汇总到主群，只剩发布时间等你定。' : '✓ All 3 tracks summarized into your main thread.'
            : isZh ? '自动轮询各群状态，缺资料主动跨群去要。' : 'Polls sibling threads and fetches missing files.'}
        </div>
      </div>

      <div className="flex flex-col justify-between gap-2">
        {groups.map((g, idx) => (
          <div
            key={g.name}
            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
              step === 1 && idx === 1
                ? 'border-[#0055E5]/60 bg-[#0055E5]/10 text-[var(--ink)] font-semibold'
                : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink)]'
            }`}
          >
            <span className="font-semibold">{g.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${g.ok ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}`}>
              {g.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SharedContextCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
          <Layers size={14} className="text-[#0055E5]" />
          <span>{isZh ? '项目共享记忆区' : 'Shared Space Context'}</span>
        </div>
        <span className="font-mono text-[11px] text-[var(--ink-3)]">
          {step === 1 ? (isZh ? '68 轮 → 6 条重点' : '68 turns → 6 notes') : (isZh ? '3 份共享文档' : '3 shared docs')}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
        {[
          { label: isZh ? '项目规范.md' : 'project-rules.md', tag: isZh ? '全局共享' : 'Shared' },
          { label: isZh ? '竞品定价表.md' : 'pricing-table.md', tag: isZh ? '实时同步' : 'Live' },
          { label: isZh ? '会议结论.md' : 'decisions.md', tag: isZh ? '自动更新' : 'Updated' },
        ].map((doc) => (
          <div
            key={doc.label}
            className={`rounded-xl border p-2.5 transition ${step === 0 ? 'border-[#0055E5]/55 bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}
          >
            <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--ink)]">
              <FileText size={12} className="text-[#0055E5]" />
              <span className="truncate">{doc.label}</span>
            </div>
            <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">{doc.tag}</div>
          </div>
        ))}
      </div>

      <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
        <span className="inline-flex items-center gap-1.5">
          <Sparkles size={13} />
          {step === 2
            ? isZh ? '新加入的 Codex 直接读取上述记录，续跑第 69 轮' : 'Codex joins and picks up turn 69 with zero recapping'
            : isZh ? '长对话自动提炼重点，窗口清爽不失忆' : 'Compacts long history into key takeaways automatically'}
        </span>
      </div>
    </div>
  );
}

export function MultiEngineCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="flex items-center gap-2">
          <AgentAvatar name={isZh ? '核心执行' : 'Builder'} rawId="uc-eng-dev" grad={3} size={26} status="working" />
          <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '多模型混编会话' : 'Multi-Model Thread'}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <EnginePill engine={step === 0 ? 'Claude' : 'Codex'} info={step === 0 ? HERO_ENGINE_INFO.Claude : HERO_ENGINE_INFO.Codex} />
          <EnginePill engine="DeepSeek" info={HERO_ENGINE_INFO.DeepSeek} />
        </div>
      </div>

      <div className="space-y-2 text-xs">
        <div className={`rounded-xl border px-3 py-2 transition ${step === 0 ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold' : 'border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center gap-1.5">
            <ShieldAlert size={13} />
            <span>{isZh ? 'Claude 写长文触发限流，同群还有 Codex / DeepSeek / Kimi 可切' : 'Claude hit its rate limit; Codex, DeepSeek & Kimi stand by'}</span>
          </div>
        </div>

        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)] font-semibold' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <span className="inline-flex items-center gap-1.5">
            <RefreshCw size={12} />
            {isZh ? '同对话一键切换：Claude → Codex' : 'Switch in-thread: Claude → Codex'}
          </span>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
            {isZh ? '历史已续接' : 'History kept'}
          </span>
        </div>

        <div className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <Check size={13} />
          <span>{isZh ? 'Codex 顺着前面结论做完，不用重讲背景' : 'Codex completes the task with full prior context'}</span>
        </div>
      </div>
    </div>
  );
}
