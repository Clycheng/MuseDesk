import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Database, GitBranch, MessageSquare, ShieldAlert, Smartphone } from 'lucide-react';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import type { SeoLocale } from '@/content/seoRegistry';
import { HERO_ENGINE_INFO } from '@/features/landing/landingStageData';
import type { StageId, VisualStageSpec } from '@/features/useCases/useCasesStageData';

function HandoffCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between border-b border-[var(--sep)] pb-2.5">
        <div className="flex items-center gap-2">
          <AgentAvatar name={isZh ? '后端工程师' : 'Engineer'} rawId="uc-dev" grad={3} size={26} status="working" />
          <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '支付接口修复' : 'Checkout Fix'}</span>
        </div>
        <EnginePill engine={step === 0 ? 'Claude' : 'Codex'} info={step === 0 ? HERO_ENGINE_INFO.Claude : HERO_ENGINE_INFO.Codex} />
      </div>

      <div className="space-y-2.5 text-xs">
        <div className={`rounded-xl border px-3 py-2.5 transition ${step === 0 ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert size={13} />
            <span>{isZh ? 'Claude Code 触发 5 小时限流上限' : 'Claude Code hit the 5-hour usage limit'}</span>
          </div>
        </div>

        <div className={`rounded-xl border px-3 py-2.5 transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 text-[var(--ink)]' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span>{isZh ? '切换引擎：Claude Code → Codex' : 'Engine switch: Claude Code → Codex'}</span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
              {isZh ? '本地历史已同步' : 'Local history synced'}
            </span>
          </div>
        </div>

        <div className={`rounded-xl border px-3 py-2.5 transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center gap-1.5 font-semibold">
            <Check size={13} />
            <span>{isZh ? 'Codex 续写完成 · vitest 18/18 通过' : 'Codex finished patch · vitest 18/18 passed'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function SpacesCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const workActive = step === 0;
  return (
    <div className="grid h-full grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5">
      <div className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${workActive ? 'border-[#0055E5] bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
        <div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '公司项目' : 'Work Space'}</span>
            <span className="h-2 w-2 rounded-full bg-[#0055E5]" />
          </div>
          <div className="mt-2.5 space-y-1.5 font-mono text-[11px] text-[var(--ink-2)]">
            <div className={`flex items-center gap-1.5 rounded-lg px-2 py-1 ${step === 1 ? 'bg-[#0055E5]/15 text-[var(--ink)] font-semibold' : 'bg-[var(--fill-2)]'}`}>
              <Database size={11} />
              <span className="truncate">work.sqlite</span>
            </div>
            <div className={`flex items-center gap-1.5 rounded-lg px-2 py-1 ${step === 2 ? 'bg-[#0055E5]/15 text-[var(--ink)] font-semibold' : 'bg-[var(--fill-2)]'}`}>
              <GitBranch size={11} />
              <span className="truncate">demo@acme.com</span>
            </div>
          </div>
        </div>
        <span className="mt-3 text-[10.5px] font-medium text-[var(--ink-3)]">~/work/acme-repo</span>
      </div>

      <div className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${!workActive ? 'border-teal-600 bg-teal-500/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
        <div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '个人项目' : 'Personal Space'}</span>
            <span className="h-2 w-2 rounded-full bg-teal-600" />
          </div>
          <div className="mt-2.5 space-y-1.5 font-mono text-[11px] text-[var(--ink-2)]">
            <div className={`flex items-center gap-1.5 rounded-lg px-2 py-1 ${step === 1 ? 'bg-teal-500/15 text-[var(--ink)] font-semibold' : 'bg-[var(--fill-2)]'}`}>
              <Database size={11} />
              <span className="truncate">personal.sqlite</span>
            </div>
            <div className={`flex items-center gap-1.5 rounded-lg px-2 py-1 ${step === 2 ? 'bg-teal-500/15 text-[var(--ink)] font-semibold' : 'bg-[var(--fill-2)]'}`}>
              <GitBranch size={11} />
              <span className="truncate">me@personal.dev</span>
            </div>
          </div>
        </div>
        <span className="mt-3 text-[10.5px] font-medium text-[var(--ink-3)]">~/side/indie-app</span>
      </div>
    </div>
  );
}

function MobileCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  return (
    <div className="grid h-full grid-cols-1 gap-3 p-4 sm:grid-cols-[0.9fr_1.1fr] sm:p-5">
      <div className="flex flex-col justify-between rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5 text-xs">
        <div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
          <Smartphone size={13} className="text-[#0055E5]" />
          <span>{isZh ? '手机 · 微信 / 安卓' : 'Phone · Android / Web'}</span>
        </div>
        <div className={`my-2 rounded-xl px-2.5 py-2 text-[11.5px] ${step === 0 ? 'bg-[#0055E5] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center gap-1.5">
            <MessageSquare size={12} />
            <span>{isZh ? '语音：修一下登录报错并跑测试' : 'Fix login error and run tests'}</span>
          </div>
        </div>
        <div className={`inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-semibold ${step === 2 ? 'bg-emerald-600 text-white' : 'border border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink)]'}`}>
          <Check size={12} />
          <span>{step === 2 ? (isZh ? '已确认执行' : 'Approved') : (isZh ? '确认修改' : 'Tap Approve')}</span>
        </div>
      </div>

      <div className="flex flex-col justify-between rounded-xl border border-[var(--sep)] bg-[#0f172a] p-3.5 font-mono text-[11px] text-slate-200">
        <div className="text-[10.5px] text-slate-400">git diff · auth/session.ts</div>
        <div className={`my-2 space-y-1 rounded-lg p-2 ${step === 1 ? 'ring-1 ring-emerald-400/50 bg-slate-900' : 'bg-slate-950/60'}`}>
          <div className="text-rose-400">- return token.trim();</div>
          <div className="text-emerald-400">+ return token?.trim() ?? '';</div>
        </div>
        <div className={`text-[11px] ${step === 2 ? 'font-semibold text-emerald-400' : 'text-slate-400'}`}>
          {step === 2 ? (isZh ? '✓ 电脑端已跑完并回传结果' : '✓ Machine finished & reported back') : (isZh ? '等待手机确认…' : 'Waiting for approval…')}
        </div>
      </div>
    </div>
  );
}

function renderStageCanvas(stageId: StageId, step: number, isZh: boolean) {
  if (stageId === 'handoff') return <HandoffCanvas step={step} isZh={isZh} />;
  if (stageId === 'spaces') return <SpacesCanvas step={step} isZh={isZh} />;
  return <MobileCanvas step={step} isZh={isZh} />;
}

export function UseCasesVisualStage({ stage, locale }: { stage: VisualStageSpec; locale: SeoLocale }) {
  const isZh = locale === 'zh-CN';
  const [activeStep, setActiveStep] = useState(0);

  return (
    <section
      data-testid={`use-case-stage-${stage.id}`}
      className="rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-[0_14px_38px_-26px_rgba(15,23,42,0.16)] sm:p-7"
    >
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-xs font-bold text-[#0055E5]">{stage.indexLabel}</span>
          <h2 className="text-[clamp(22px,2.8vw,30px)] leading-tight font-extrabold tracking-[-0.03em] text-[var(--ink)]">
            {isZh ? stage.title.zh : stage.title.en}
          </h2>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.85fr_1fr] lg:items-stretch">
        <div
          data-testid={`use-case-canvas-${stage.id}`}
          className={`w-full overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--bg)] ${
            stage.videoSrc ? 'aspect-[16/10] sm:aspect-[16/9]' : 'flex min-h-[250px] flex-col justify-center'
          }`}
        >
          {stage.videoSrc ? (
            <video autoPlay muted loop playsInline poster={stage.posterSrc} className="h-full w-full object-cover">
              <source src={stage.videoSrc} type="video/mp4" />
            </video>
          ) : (
            renderStageCanvas(stage.id, activeStep, isZh)
          )}
        </div>

        <div className="flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            {stage.steps.map((st, idx) => {
              const active = idx === activeStep;
              return (
                <button
                  key={st.id}
                  type="button"
                  data-testid={`use-case-step-${st.id}`}
                  aria-pressed={active}
                  onClick={() => setActiveStep(idx)}
                  className={`flex w-full items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition ${
                    active
                      ? 'border-[#0055E5] bg-[#0055E5]/8 text-[var(--ink)]'
                      : 'border-[var(--sep)] bg-[var(--bg)]/60 text-[var(--ink-2)] hover:border-[var(--ink-3)]'
                  }`}
                >
                  <span className={`mt-0.5 shrink-0 font-mono text-[11px] font-bold ${active ? 'text-[#0055E5]' : 'text-[var(--ink-3)]'}`}>
                    {st.timeRange}
                  </span>
                  <span className="text-[14px] leading-snug font-semibold">
                    {isZh ? st.caption.zh : st.caption.en}
                  </span>
                </button>
              );
            })}
          </div>

          <Link
            to={isZh ? stage.guideLink.zh : stage.guideLink.en}
            data-testid={`use-case-guide-link-${stage.id}`}
            className="inline-flex items-center text-xs font-semibold text-[#0055E5] hover:underline underline-offset-4"
          >
            {isZh ? stage.guideLabel.zh : stage.guideLabel.en}
          </Link>
        </div>
      </div>
    </section>
  );
}
