import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { SeoLocale } from '@/content/seoRegistry';
import {
  A2aCanvas,
  AiTeamCanvas,
  AutomationCanvas,
  MultiEngineCanvas,
  SharedContextCanvas,
} from '@/features/useCases/UseCasesStageCanvasA';
import {
  AutoCleanupCanvas,
  MultiDeviceCanvas,
  SchedulesCanvas,
  TeamSpacesCanvas,
} from '@/features/useCases/UseCasesStageCanvasB';
import type { StageId, VisualStageSpec } from '@/features/useCases/useCasesStageData';

function renderStageCanvas(stageId: StageId, step: number, isZh: boolean) {
  switch (stageId) {
    case 'ai-team':
      return <AiTeamCanvas step={step} isZh={isZh} />;
    case 'automation':
      return <AutomationCanvas step={step} isZh={isZh} />;
    case 'a2a':
      return <A2aCanvas step={step} isZh={isZh} />;
    case 'shared-context':
      return <SharedContextCanvas step={step} isZh={isZh} />;
    case 'multi-engine':
      return <MultiEngineCanvas step={step} isZh={isZh} />;
    case 'multi-device':
      return <MultiDeviceCanvas step={step} isZh={isZh} />;
    case 'team-spaces':
      return <TeamSpacesCanvas step={step} isZh={isZh} />;
    case 'schedules':
      return <SchedulesCanvas step={step} isZh={isZh} />;
    case 'auto-cleanup':
      return <AutoCleanupCanvas step={step} isZh={isZh} />;
  }
}

export function UseCasesVisualStage({ stage, locale }: { stage: VisualStageSpec; locale: SeoLocale }) {
  const isZh = locale === 'zh-CN';
  const [activeStep, setActiveStep] = useState(0);

  return (
    <section
      data-testid={`use-case-stage-${stage.id}`}
      className="rounded-3xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-[0_14px_38px_-26px_rgba(15,23,42,0.14)] sm:p-7"
    >
      <div className="mb-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-xs font-bold text-[#0055E5]">{stage.indexLabel}</span>
          <span className="rounded-full border border-[var(--sep)] bg-[var(--bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
            {isZh ? stage.capability.zh : stage.capability.en}
          </span>
        </div>
        <h2 className="mt-2 text-[clamp(22px,2.8vw,30px)] leading-tight font-extrabold tracking-[-0.03em] text-[var(--ink)]">
          {isZh ? stage.title.zh : stage.title.en}
        </h2>
        <p className="mt-1.5 max-w-[68ch] text-[14.5px] leading-relaxed text-[var(--ink-2)]">
          {isZh ? stage.summary.zh : stage.summary.en}
        </p>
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
                    {st.stepLabel}
                  </span>
                  <span className="text-[14px] leading-snug font-semibold">
                    {isZh ? st.caption.zh : st.caption.en}
                  </span>
                </button>
              );
            })}
          </div>

          {stage.guideLink && stage.guideLabel ? (
            <Link
              to={isZh ? stage.guideLink.zh : stage.guideLink.en}
              data-testid={`use-case-guide-link-${stage.id}`}
              className="inline-flex items-center text-xs font-semibold text-[#0055E5] hover:underline underline-offset-4"
            >
              {isZh ? stage.guideLabel.zh : stage.guideLabel.en}
            </Link>
          ) : (
            <Link
              to="/demo"
              data-testid={`use-case-demo-link-${stage.id}`}
              className="inline-flex items-center text-xs font-semibold text-[#0055E5] hover:underline underline-offset-4"
            >
              {isZh ? '去在线演示亲自点一遍 →' : 'Try this workflow in live demo →'}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
