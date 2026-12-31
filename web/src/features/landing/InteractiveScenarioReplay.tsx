import { useEffect, useState } from 'react';
import { FolderLock, ShieldCheck, Sparkles } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { ReplayControlsFooter, ReplayTimelineList } from './ReplayStageView';
import {
  clampReplayStep,
  DEFAULT_REPLAY_SCENARIO_ID,
  getScenarioById,
  nextReplayStep,
  REPLAY_SCENARIOS,
  type ReplayScenarioId,
} from './scenarioReplayData';

const AUTO_ADVANCE_MS = 2400;

interface InteractiveScenarioReplayProps {
  initialScenarioId?: ReplayScenarioId;
  initialStep?: number;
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
    if (isPlaying && isAtEnd) setIsPlaying(false);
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

              <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold text-white" style={{ background: 'var(--accent)' }}>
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

          <ReplayTimelineList visibleSteps={visibleSteps} safeActiveStep={safeActiveStep} />
          <ReplayControlsFooter
            steps={scenario.steps}
            safeActiveStep={safeActiveStep}
            isPlaying={isPlaying}
            isAtEnd={isAtEnd}
            onTogglePlay={handleTogglePlay}
            onNextStep={handleNextStep}
            onReset={handleReset}
            onSelectStep={handleSelectStep}
          />
        </div>
      </div>
    </section>
  );
}
