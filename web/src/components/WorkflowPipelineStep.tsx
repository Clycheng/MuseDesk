import { AlertTriangle, Check, ChevronRight, Clock } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Agent, WorkflowState, WorkflowStepStatus } from '@/types/musedesk';
import {
  formatWorkflowStepTitle,
  getWorkflowStepClasses,
  isWorkflowStepClickable,
  resolveWorkflowHandoffConnector,
} from './workflowPipelineHelpers';

type WorkflowStepItem = WorkflowState['steps'][number];

export interface WorkflowPipelineStepProps {
  step: WorkflowStepItem; nextStep?: WorkflowStepItem; idx: number; owner: Agent | undefined;
  isDense: boolean; maxBounces: number; setStepRef: (el: HTMLElement | null) => void;
  onJumpToStep: (stepId: string, status: WorkflowStepStatus) => void;
}

export function WorkflowPipelineStep({ step, nextStep, idx, owner, isDense, maxBounces, setStepRef, onJumpToStep }: WorkflowPipelineStepProps) {
  const { pick } = useT();
  const ownerName = owner?.name || pick('成员', 'Member');
  const clickable = isWorkflowStepClickable(step.status);
  const { densityCls, pillCls } = getWorkflowStepClasses(step.status, isDense);
  const stepTitle = formatWorkflowStepTitle(idx, step.title, ownerName, owner?.role);
  const connector = nextStep ? resolveWorkflowHandoffConnector(step.status, nextStep.status) : null;

  const inner = (
    <>
      {step.status === 'done' ? (
        <Check className="h-3 w-3 shrink-0" />
      ) : step.status === 'running' ? (
        <span className="workflow-pulse-dot h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)] dark:bg-[#60a5fa]" />
      ) : step.status === 'waiting_approval' ? (
        <Clock className="h-3 w-3 shrink-0" />
      ) : step.status === 'blocked' ? (
        <AlertTriangle className="h-3 w-3 shrink-0" />
      ) : (
        <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-black/8 text-[10px] font-bold dark:bg-white/12">
          {idx + 1}
        </span>
      )}
      <span className="truncate font-semibold">{idx + 1} {step.title}</span>
      {step.status !== 'done' && <span className="hidden truncate opacity-80 sm:inline">· {ownerName}</span>}
      {step.status === 'running' && step.bounceCount > 0 && (
        <span className="ml-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#92400e] dark:text-[#fcd34d]">
          {pick(`返工 ${step.bounceCount}/${maxBounces}`, `Rev ${step.bounceCount}/${maxBounces}`)}
        </span>
      )}
      {step.status === 'waiting_approval' && (
        <span className="hidden shrink-0 whitespace-nowrap text-[10.5px] font-semibold sm:inline">
          · {pick('等你拍板', 'Waiting for You')}
        </span>
      )}
      {step.status === 'blocked' && (
        <span className="hidden shrink-0 whitespace-nowrap text-[10.5px] font-semibold sm:inline">
          · {pick('需要拍板', 'Needs Decision')}
        </span>
      )}
    </>
  );

  return (
    <div className="flex shrink-0 items-center gap-1">
      {clickable ? (
        <button
          ref={setStepRef}
          type="button"
          data-testid={`workflow-pipeline-step-${idx}`}
          title={stepTitle}
          onClick={() => onJumpToStep(step.stepId, step.status)}
          className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full transition ${densityCls} ${pillCls}`}
        >
          {inner}
        </button>
      ) : (
        <span
          ref={setStepRef}
          data-testid={`workflow-pipeline-step-${idx}`}
          title={stepTitle}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full ${densityCls} ${pillCls}`}
        >
          {inner}
        </span>
      )}
      {connector?.kind === 'active_rail' ? (
        <span
          data-testid="workflow-handoff-rail"
          data-handoff-state={connector.state}
          aria-hidden="true"
          className="relative inline-flex h-4 w-7 shrink-0 items-center sm:w-9"
        >
          <span className={`h-[2px] w-full rounded-full bg-gradient-to-r opacity-55 ${connector.track}`} />
          <svg viewBox="0 0 36 8" fill="none" className="pointer-events-none absolute inset-0 h-full w-full">
            <line x1="2" y1="4" x2="30" y2="4" stroke={connector.stroke} strokeWidth="1.75" strokeLinecap="round" className="animate-beam-dash" />
            <path d="M28.5 1.8L32 4L28.5 6.2" stroke={connector.stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      ) : connector?.kind === 'done_arrow' ? (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-0.5 text-emerald-600/70 dark:text-emerald-400/70">
          <span className="h-[1.5px] w-2.5 rounded-full bg-emerald-500/45" />
          <ChevronRight className="h-3 w-3" />
        </span>
      ) : connector?.kind === 'idle_arrow' ? (
        <ChevronRight className="h-3 w-3 shrink-0 text-[var(--ink-3)]" />
      ) : null}
    </div>
  );
}
