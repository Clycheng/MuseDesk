import { ArrowRight, Bot, CheckCircle2, MessageSquare, Pause, Play, RotateCcw, ShieldCheck, SkipForward, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useT } from '@/lib/i18n';
import type { ReplayActor, ReplayStep } from './scenarioReplayData';

export const ACTOR_BADGE_STYLES: Record<ReplayActor, string> = {
  user: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  secretary: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
  agent: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  guardrail: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  result: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
};

export const ACTOR_BORDER_STYLES: Record<ReplayActor, string> = {
  user: 'border-[var(--sep)]',
  secretary: 'border-violet-500/25',
  agent: 'border-[var(--sep)]',
  guardrail: 'border-amber-500/40',
  result: 'border-emerald-500/40',
};

export function ActorIcon({ actor }: { actor: ReplayActor }) {
  if (actor === 'user') return <MessageSquare size={14} />;
  if (actor === 'secretary') return <Workflow size={14} />;
  if (actor === 'agent') return <Bot size={14} />;
  if (actor === 'guardrail') return <ShieldCheck size={14} />;
  return <CheckCircle2 size={14} />;
}

export interface ReplayTimelineListProps {
  visibleSteps: readonly ReplayStep[];
  safeActiveStep: number;
}

export function ReplayTimelineList({ visibleSteps, safeActiveStep }: ReplayTimelineListProps) {
  const { pick } = useT();
  return (
    <div data-testid="replay-timeline" className="flex flex-col gap-3 p-4 sm:p-6" style={{ background: 'var(--mood-block)' }}>
      {visibleSteps.map((step, index) => {
        const isCurrent = index === safeActiveStep;
        return (
          <article
            key={step.id}
            data-testid={`replay-step-${step.id}`}
            data-active={isCurrent ? 'true' : 'false'}
            className={`rounded-2xl border bg-[var(--surface-solid)] p-4 transition-all duration-300 ${ACTOR_BORDER_STYLES[step.actor]} ${
              isCurrent ? 'ring-2 ring-[var(--accent)] shadow-[0_14px_34px_-18px_rgba(0,113,227,0.45)]' : 'opacity-90'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${ACTOR_BADGE_STYLES[step.actor]}`}>
                  <ActorIcon actor={step.actor} />
                  <span>{pick(step.actorName.zh, step.actorName.en)}</span>
                </span>
                <span className="rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] dark:bg-white/8">
                  {pick(step.badge.zh, step.badge.en)}
                </span>
                {isCurrent && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                    <span>{pick('当前步骤', 'Active Step')}</span>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                <span className="rounded-full border border-[var(--sep)] px-2.5 py-0.5 text-[var(--ink-2)]">
                  {pick(step.workspaceTag.zh, step.workspaceTag.en)}
                </span>
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[var(--accent)]">
                  {pick(step.metricTag.zh, step.metricTag.en)}
                </span>
              </div>
            </div>
            <h3 className="mt-2.5 text-[15px] font-bold text-[var(--ink)]">{pick(step.title.zh, step.title.en)}</h3>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-2)]">{pick(step.content.zh, step.content.en)}</p>
          </article>
        );
      })}
    </div>
  );
}

export interface ReplayControlsFooterProps {
  steps: readonly ReplayStep[];
  safeActiveStep: number;
  isPlaying: boolean;
  isAtEnd: boolean;
  onTogglePlay: () => void;
  onNextStep: () => void;
  onReset: () => void;
  onSelectStep: (index: number) => void;
}

export function ReplayControlsFooter({
  steps, safeActiveStep, isPlaying, isAtEnd, onTogglePlay, onNextStep, onReset, onSelectStep,
}: ReplayControlsFooterProps) {
  const { pick } = useT();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="replay-play-toggle" onClick={onTogglePlay} className="tactile-pill inline-flex h-9 items-center gap-1.5 px-4 text-[13px] font-semibold text-white" style={{ background: 'var(--accent)' }}>
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
            <span>{isPlaying ? pick('暂停回放', 'Pause') : isAtEnd ? pick('重新播放', 'Replay') : pick('自动播放', 'Play')}</span>
          </button>
          <button type="button" data-testid="replay-next-step" onClick={onNextStep} disabled={isAtEnd} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sep)] px-3.5 text-[13px] font-semibold text-[var(--ink)] transition hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-45">
            <SkipForward size={14} />
            <span>{pick('下一步', 'Next Step')}</span>
          </button>
          <button type="button" data-testid="replay-reset" onClick={onReset} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sep)] px-3.5 text-[13px] font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]">
            <RotateCcw size={13} />
            <span>{pick('重置', 'Reset')}</span>
          </button>
        </div>

        <div className="flex items-center gap-2" role="group" aria-label={pick('回放步骤进度', 'Replay step progress')}>
          {steps.map((step, index) => {
            const reached = index <= safeActiveStep;
            const current = index === safeActiveStep;
            return (
              <button
                key={step.id}
                type="button"
                data-testid={`replay-dot-${index}`}
                aria-label={pick(`跳到第 ${index + 1} 步：${step.title.zh}`, `Jump to step ${index + 1}: ${step.title.en}`)}
                aria-current={current ? 'step' : undefined}
                onClick={() => onSelectStep(index)}
                className={`h-2.5 rounded-full transition-all ${
                  current ? 'w-8 bg-[var(--accent)]' : reached ? 'w-2.5 bg-[var(--accent)]/55 hover:bg-[var(--accent)]' : 'w-2.5 bg-[var(--sep)] hover:bg-[var(--ink-2)]'
                }`}
              />
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sep)] bg-[var(--surface)] px-4 py-4 sm:px-6">
        <p className="text-[13px] font-medium text-[var(--ink-2)]">
          {pick('本地文件与账号凭证始终留在你自己的电脑，零云端源码托管。', 'Local files and credentials always stay on your computer—zero cloud source storage.')}
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link to="/demo" data-testid="replay-cta-demo" className="tactile-pill inline-flex h-10 items-center gap-1.5 border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-[13.5px] font-semibold text-[var(--ink)]">
            <span>{pick('体验完整演示', 'Try Full Demo')}</span>
          </Link>
          <Link to="/app" data-testid="replay-cta-app" className="tactile-pill inline-flex h-10 items-center gap-1.5 px-5 text-[13.5px] font-semibold text-white shadow-sm" style={{ background: 'var(--accent)' }}>
            <span>{pick('立即进入工作台', 'Open Workbench')}</span>
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </>
  );
}
