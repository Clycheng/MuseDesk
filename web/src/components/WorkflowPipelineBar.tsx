import { useEffect, useRef, useState } from 'react';
import { PauseCircle, Zap } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Agent, WorkflowGateMode, WorkflowState, WorkflowStepStatus } from '@/types/musedesk';
import { getNextWorkflowGateMode } from './workflowPipelineHelpers';
import { WorkflowPipelineStep } from './WorkflowPipelineStep';

interface WorkflowPipelineBarProps {
  workflow: WorkflowState;
  agents: Agent[];
  onJumpToStep: (stepId: string, status: WorkflowStepStatus) => void;
  onToggleGateMode: (nextMode: WorkflowGateMode) => void;
}

export function WorkflowPipelineBar({
  workflow,
  agents,
  onJumpToStep,
  onToggleGateMode,
}: WorkflowPipelineBarProps) {
  const { pick } = useT();
  const [gateHint, setGateHint] = useState<string>('');
  const gateHintTimerRef = useRef<number | null>(null);
  const stepRefs = useRef<Array<HTMLElement | null>>([]);

  useEffect(() => {
    return () => {
      if (gateHintTimerRef.current !== null) {
        window.clearTimeout(gateHintTimerRef.current);
        gateHintTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const el = stepRefs.current[workflow.currentStepIndex];
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, [workflow.currentStepIndex, workflow.steps.length]);

  const agentById = new Map(agents.map((a) => [a.id, a]));

  const handleToggleGate = () => {
    const next = getNextWorkflowGateMode(workflow.gateMode);
    onToggleGateMode(next);
    setGateHint(
      next === 'auto'
        ? pick('已切为全程自动跑完', 'Switched to Auto')
        : pick('已切为关键节点拍板', 'Switched to Step Check'),
    );
    if (gateHintTimerRef.current !== null) window.clearTimeout(gateHintTimerRef.current);
    gateHintTimerRef.current = window.setTimeout(() => {
      gateHintTimerRef.current = null;
      setGateHint('');
    }, 2000);
  };

  const isCheckpoint = workflow.gateMode === 'checkpoint';
  const isDense = workflow.steps.length >= 4;

  return (
    <div
      data-testid="workflow-pipeline-bar"
      role="region"
      aria-label={pick('项目群任务进度', 'Project workflow progress')}
      className="relative z-10 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--sep)] bg-[var(--surface)]/92 px-3 backdrop-blur-md sm:px-5"
    >
      <div className="relative min-w-0 flex-1">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto py-1 pr-3">
          {workflow.steps.map((step, idx) => (
            <WorkflowPipelineStep
              key={step.stepId}
              step={step}
              nextStep={workflow.steps[idx + 1]}
              idx={idx}
              owner={agentById.get(step.agentId)}
              isDense={isDense}
              maxBounces={workflow.maxBounces}
              setStepRef={(el) => { stepRefs.current[idx] = el; }}
              onJumpToStep={onJumpToStep}
            />
          ))}

          {workflow.status === 'completed' && (
            <span className="ml-1 shrink-0 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-300">
              {pick('已完成', 'Completed')}
            </span>
          )}
          {workflow.status === 'cancelled' && (
            <span className="ml-1 shrink-0 rounded-full bg-[var(--fill-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
              {pick('已结束', 'Ended')}
            </span>
          )}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-3 bg-gradient-to-l from-[var(--surface)] to-transparent"
        />
      </div>

      <div className="relative flex shrink-0 items-center gap-1.5">
        {gateHint && (
          <span className="hidden rounded-full bg-[var(--ink)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--surface-solid)] shadow-sm md:inline-block">
            {gateHint}
          </span>
        )}
        <button
          type="button"
          data-testid="pipeline-gate-toggle"
          onClick={handleToggleGate}
          title={
            isCheckpoint
              ? pick('当前：关键节点等我拍板（点击切为全自动）', 'Mode: Step Check (click for Auto)')
              : pick('当前：全程自动跑完（点击切为节点拍板）', 'Mode: Auto (click for Step Check)')
          }
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
        >
          {isCheckpoint ? (
            <PauseCircle className="h-3.5 w-3.5 text-[var(--accent)]" />
          ) : (
            <Zap className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          )}
          <span className="hidden sm:inline">{isCheckpoint ? pick('节点拍板', 'Step Check') : pick('全自动', 'Auto')}</span>
          <span className="sm:hidden">{isCheckpoint ? pick('拍板', 'Check') : pick('自动', 'Auto')}</span>
        </button>
      </div>
    </div>
  );
}
