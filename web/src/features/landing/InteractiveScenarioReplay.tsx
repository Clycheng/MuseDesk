import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Bot, CheckCircle2, FolderLock, MessageSquare, Pause, Play,
  RotateCcw, ShieldCheck, SkipForward, Sparkles, Workflow,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import {
  DEFAULT_REPLAY_SCENARIO_ID, REPLAY_SCENARIOS, type ReplayActor, type ReplayScenarioId,
  clampReplayStep, getScenarioById, nextReplayStep,
} from './scenarioReplayData';

const AUTO_ADVANCE_MS = 2400;

interface InteractiveScenarioReplayProps {
  initialScenarioId?: ReplayScenarioId;
  initialStep?: number;
}

const ACTOR_BADGE_STYLES: Record<ReplayActor, string> = {
  user: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  secretary: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
  agent: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  guardrail: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  result: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
};

const ACTOR_BORDER_STYLES: Record<ReplayActor, string> = {
  user: 'border-[var(--sep)]',
  secretary: 'border-violet-500/25',
  agent: 'border-[var(--sep)]',
  guardrail: 'border-amber-500/40',
  result: 'border-emerald-500/40',
};

function ActorIcon({ actor }: { actor: ReplayActor }) {
  if (actor === 'user') return <MessageSquare size={14} />;
  if (actor === 'secretary') return <Workflow size={14} />;
  if (actor === 'agent') return <Bot size={14} />;
  if (actor === 'guardrail') return <ShieldCheck size={14} />;
  return <CheckCircle2 size={14} />;
}

export function InteractiveScenarioReplay({
  initialScenarioId = DEFAULT_REPLAY_SCENARIO_ID,
  initialStep = 1,
}: InteractiveScenarioReplayProps) {
  const { pick } = useT();
  const [scenarioId, setScenarioId] = useState<ReplayScenarioId>(initialScenarioId);
  const scenario = getScenarioById(scenarioId);
  const totalSteps = scenario.steps.length;
  const [activeStep, setActiveStep] = useState<number>(() => clampReplayStep(initialStep, totalSteps));
  const [isPlaying, setIsPlaying] = useState(false);

  const safeActiveStep = clampReplayStep(activeStep, totalSteps);
  const isAtEnd = safeActiveStep >= totalSteps - 1;
  const visibleSteps = scenario.steps.slice(0, safeActiveStep + 1);

  useEffect(() => {
    if (!isPlaying || isAtEnd) return undefined;
    const timer = window.setInterval(() => {
      setActiveStep((prev) => nextReplayStep(prev, totalSteps, { wrap: false }).step);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying, isAtEnd, totalSteps]);

  useEffect(() => {
    if (isPlaying && isAtEnd) {
      setIsPlaying(false);
    }
  }, [isPlaying, isAtEnd]);

  const handleSelectScenario = (nextId: ReplayScenarioId) => {
    const target = getScenarioById(nextId);
    setIsPlaying(false);
    setScenarioId(nextId);
    setActiveStep(clampReplayStep(1, target.steps.length));
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (isAtEnd) setActiveStep(0);
    setIsPlaying(true);
  };

  const handleNextStep = () => {
    setIsPlaying(false);
    setActiveStep((prev) => nextReplayStep(prev, totalSteps, { wrap: false }).step);
  };

  const handleReset = () => {
    setIsPlaying(false);
    setActiveStep(0);
  };

  const handleSelectStep = (index: number) => {
    setIsPlaying(false);
    setActiveStep(clampReplayStep(index, totalSteps));
  };

  return (
    <section id="replay" data-chapter="replay" data-mood="violet" data-testid="landing-scenario-replay" className="py-20 sm:py-26">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
        <div className="max-w-[68ch]">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
            style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
          >
            <Sparkles size={13} />
            <span>{pick('0 Token 交互场景回放 · 离线可点', '0-Token Interactive Scenario Replay · Works Offline')}</span>
          </span>

          <h2 className="mt-4 text-[clamp(30px,4.2vw,50px)] leading-[1.12] font-extrabold tracking-[-0.035em] text-[var(--ink)]">
            {pick('3 个高频真实场景，', 'Three real daily workflows,')}
            <br />
            {pick('不花一分 Token 先走一遍。', 'step through with zero tokens.')}
          </h2>

          <p className="mt-3.5 text-[16px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '点选下方场景或按下播放，逐步看清 MuseDesk 如何排班、拦红线、手机语音联动——代码与文件留在你的本机，多项目按空间硬隔离。',
              'Pick a scenario or press Play to trace how MuseDesk schedules roles, blocks risky actions, and links mobile voice—while files stay local and spaces stay isolated.',
            )}
          </p>
        </div>

        {/* Scenario Switcher Tabs */}
        <div
          role="tablist"
          aria-label={pick('交互回放场景选择', 'Interactive replay scenarios')}
          className="mt-8 grid gap-2 rounded-2xl border border-[var(--sep)] p-1.5 sm:grid-cols-3"
          style={{ background: 'var(--surface)' }}
        >
          {REPLAY_SCENARIOS.map((item) => {
            const active = item.id === scenario.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`replay-tab-${item.id}`}
                aria-selected={active}
                aria-controls={`replay-panel-${item.id}`}
                data-testid={`replay-tab-${item.id}`}
                onClick={() => handleSelectScenario(item.id)}
                className={`rounded-xl px-4 py-3 text-left text-[13.5px] font-semibold transition ${
                  active
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-sm ring-1 ring-black/6 dark:ring-white/10'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span className="block truncate">{pick(item.tabLabel.zh, item.tabLabel.en)}</span>
              </button>
            );
          })}
        </div>

        {/* Interactive Mock IM / Workspace Timeline Stage */}
        <div
          id={`replay-panel-${scenario.id}`}
          role="tabpanel"
          aria-labelledby={`replay-tab-${scenario.id}`}
          className="mt-5 overflow-hidden rounded-[28px] border border-[var(--sep)] bg-[var(--surface)] shadow-[0_28px_72px_-30px_rgba(12,18,34,0.2)] backdrop-blur-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3.5 sm:px-6">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
              </div>

              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold text-white"
                style={{ background: 'var(--accent)' }}
              >
                <FolderLock size={12} />
                <span>{pick(scenario.workspaceScope.zh, scenario.workspaceScope.en)}</span>
              </span>

              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck size={12} />
                <span>{pick(scenario.isolationBadge.zh, scenario.isolationBadge.en)}</span>
              </span>
            </div>

            <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ink-2)]">
              <span className="rounded-full px-2.5 py-1" style={{ background: 'var(--mood-block)' }}>
                {pick('0 Token 本地回放', '0-Token Local Replay')}
              </span>
              <span data-testid="replay-step-counter" className="tabular-nums text-[var(--ink)]">
                {safeActiveStep + 1} / {totalSteps}
              </span>
            </div>
          </div>

          <div className="border-b border-[var(--sep)] px-4 py-3 text-[13.5px] leading-relaxed text-[var(--ink-2)] sm:px-6">
            {pick(scenario.summary.zh, scenario.summary.en)}
          </div>

          {/* Visible Steps Timeline (0..activeStep) */}
          <div
            data-testid="replay-timeline"
            className="flex flex-col gap-3 p-4 sm:p-6"
            style={{ background: 'var(--mood-block)' }}
          >
            {visibleSteps.map((step, index) => {
              const isCurrent = index === safeActiveStep;
              return (
                <article
                  key={step.id}
                  data-testid={`replay-step-${step.id}`}
                  data-active={isCurrent ? 'true' : 'false'}
                  className={`rounded-2xl border bg-[var(--surface-solid)] p-4 transition-all duration-300 ${ACTOR_BORDER_STYLES[step.actor]} ${
                    isCurrent
                      ? 'ring-2 ring-[var(--accent)] shadow-[0_14px_34px_-18px_rgba(0,113,227,0.45)]'
                      : 'opacity-90'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${ACTOR_BADGE_STYLES[step.actor]}`}
                      >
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

                  <h3 className="mt-2.5 text-[15px] font-bold text-[var(--ink)]">
                    {pick(step.title.zh, step.title.en)}
                  </h3>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                    {pick(step.content.zh, step.content.en)}
                  </p>
                </article>
              );
            })}
          </div>

          {/* Playback Controls + Step Progress Dots */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3.5 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="replay-play-toggle"
                onClick={handleTogglePlay}
                className="tactile-pill inline-flex h-9 items-center gap-1.5 px-4 text-[13px] font-semibold text-white"
                style={{ background: 'var(--accent)' }}
              >
                {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                <span>
                  {isPlaying ? pick('暂停回放', 'Pause') : isAtEnd ? pick('重新播放', 'Replay') : pick('自动播放', 'Play')}
                </span>
              </button>

              <button
                type="button"
                data-testid="replay-next-step"
                onClick={handleNextStep}
                disabled={isAtEnd}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sep)] px-3.5 text-[13px] font-semibold text-[var(--ink)] transition hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <SkipForward size={14} />
                <span>{pick('下一步', 'Next Step')}</span>
              </button>

              <button
                type="button"
                data-testid="replay-reset"
                onClick={handleReset}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sep)] px-3.5 text-[13px] font-semibold text-[var(--ink-2)] transition hover:text-[var(--ink)]"
              >
                <RotateCcw size={13} />
                <span>{pick('重置', 'Reset')}</span>
              </button>
            </div>

            <div className="flex items-center gap-2" role="group" aria-label={pick('回放步骤进度', 'Replay step progress')}>
              {scenario.steps.map((step, index) => {
                const reached = index <= safeActiveStep;
                const current = index === safeActiveStep;
                return (
                  <button
                    key={step.id}
                    type="button"
                    data-testid={`replay-dot-${index}`}
                    aria-label={pick(`跳到第 ${index + 1} 步：${step.title.zh}`, `Jump to step ${index + 1}: ${step.title.en}`)}
                    aria-current={current ? 'step' : undefined}
                    onClick={() => handleSelectStep(index)}
                    className={`h-2.5 rounded-full transition-all ${
                      current ? 'w-8 bg-[var(--accent)]' : reached ? 'w-2.5 bg-[var(--accent)]/55 hover:bg-[var(--accent)]' : 'w-2.5 bg-[var(--sep)] hover:bg-[var(--ink-2)]'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Conversion CTA Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sep)] bg-[var(--surface)] px-4 py-4 sm:px-6">
            <p className="text-[13px] font-medium text-[var(--ink-2)]">
              {pick(
                '本地文件与账号凭证始终留在你自己的电脑，零云端源码托管。',
                'Local files and credentials always stay on your computer—zero cloud source storage.',
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/demo"
                data-testid="replay-cta-demo"
                className="tactile-pill inline-flex h-10 items-center gap-1.5 border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-[13.5px] font-semibold text-[var(--ink)]"
              >
                <span>{pick('体验完整演示', 'Try Full Demo')}</span>
              </Link>
              <Link
                to="/app"
                data-testid="replay-cta-app"
                className="tactile-pill inline-flex h-10 items-center gap-1.5 px-5 text-[13.5px] font-semibold text-white shadow-sm"
                style={{ background: 'var(--accent)' }}
              >
                <span>{pick('立即进入工作台', 'Open Workbench')}</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
