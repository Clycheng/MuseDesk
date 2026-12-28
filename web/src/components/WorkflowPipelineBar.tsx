import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronRight, Clock, PauseCircle, Zap } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Agent, WorkflowGateMode, WorkflowState, WorkflowStepStatus } from '@/types/musedesk';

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
    el.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [workflow.currentStepIndex, workflow.steps.length]);

  const agentById = new Map(agents.map((a) => [a.id, a]));

  const handleToggleGate = () => {
    const next: WorkflowGateMode = workflow.gateMode === 'checkpoint' ? 'auto' : 'checkpoint';
    onToggleGateMode(next);
    setGateHint(
      next === 'auto'
        ? pick('已切为全程自动跑完', 'Switched to Auto')
        : pick('已切为关键节点拍板', 'Switched to Step Check'),
    );
    if (gateHintTimerRef.current !== null) {
      window.clearTimeout(gateHintTimerRef.current);
    }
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
      {/* Left/center horizontally scrollable step pills */}
      <div className="relative min-w-0 flex-1">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto py-1 pr-3">
          {workflow.steps.map((step, idx) => {
            const owner = agentById.get(step.agentId);
            const ownerName = owner?.name || pick('成员', 'Member');
            const clickable =
              step.status === 'done' ||
              step.status === 'waiting_approval' ||
              step.status === 'blocked';
            const isFocused =
              step.status === 'running' ||
              step.status === 'waiting_approval' ||
              step.status === 'blocked';
            const densityCls =
              isDense && !isFocused
                ? 'max-w-[164px] px-2 text-[11px]'
                : 'max-w-[216px] sm:max-w-[230px] px-2.5 text-[11.5px]';

          let pillCls =
            'bg-[var(--fill-2)] text-[var(--ink-2)] border border-transparent';
          if (step.status === 'running') {
            pillCls =
              'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/25 dark:text-[#60a5fa]';
          } else if (step.status === 'waiting_approval') {
            pillCls =
              'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]';
          } else if (step.status === 'blocked') {
            pillCls =
              'bg-[#fee2e2] text-[#991b1b] ring-1 ring-red-500/35 dark:bg-[#3a1618] dark:text-[#fca5a5]';
          } else if (step.status === 'done') {
            pillCls =
              'bg-emerald-500/12 text-emerald-800 hover:bg-emerald-500/20 dark:bg-emerald-500/18 dark:text-emerald-300 dark:hover:bg-emerald-500/25';
          }

          const stepTitle = `${idx + 1}. ${step.title} · ${ownerName}${owner?.role ? ` (${owner.role})` : ''}`;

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

              <span className="truncate font-semibold">
                {idx + 1} {step.title}
              </span>

              {step.status !== 'done' && (
                <span className="hidden truncate opacity-80 sm:inline">· {ownerName}</span>
              )}

              {step.status === 'running' && step.bounceCount > 0 && (
                <span className="ml-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#92400e] dark:text-[#fcd34d]">
                  {pick(
                    `返工 ${step.bounceCount}/${workflow.maxBounces}`,
                    `Rev ${step.bounceCount}/${workflow.maxBounces}`,
                  )}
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
              <div key={step.stepId} className="flex shrink-0 items-center gap-1">
                {clickable ? (
                  <button
                    ref={(el) => {
                      stepRefs.current[idx] = el;
                    }}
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
                    ref={(el) => {
                      stepRefs.current[idx] = el;
                    }}
                    data-testid={`workflow-pipeline-step-${idx}`}
                    title={stepTitle}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-full ${densityCls} ${pillCls}`}
                  >
                    {inner}
                  </span>
                )}
                {idx < workflow.steps.length - 1 && (() => {
                  const next = workflow.steps[idx + 1];
                  const active = step.status === 'done' && (next.status === 'running' || next.status === 'waiting_approval' || next.status === 'blocked');
                  if (active) {
                    const track =
                      next.status === 'blocked'
                        ? 'from-emerald-500/45 via-red-500/70 to-red-500'
                        : next.status === 'waiting_approval'
                          ? 'from-emerald-500/45 via-amber-500/70 to-amber-500'
                          : 'from-emerald-500/45 via-[var(--accent)]/75 to-[var(--accent)]';
                    const stroke = next.status === 'blocked' ? '#ef4444' : next.status === 'waiting_approval' ? '#f59e0b' : '#0a84ff';
                    return (
                      <span
                        data-testid="workflow-handoff-rail"
                        data-handoff-state={next.status}
                        aria-hidden="true"
                        className="relative inline-flex h-4 w-7 shrink-0 items-center sm:w-9"
                      >
                        <span className={`h-[2px] w-full rounded-full bg-gradient-to-r opacity-55 ${track}`} />
                        <svg viewBox="0 0 36 8" fill="none" className="pointer-events-none absolute inset-0 h-full w-full">
                          <line x1="2" y1="4" x2="30" y2="4" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" className="animate-beam-dash" />
                          <path d="M28.5 1.8L32 4L28.5 6.2" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    );
                  }
                  if (step.status === 'done' && next.status === 'done') {
                    return (
                      <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-0.5 text-emerald-600/70 dark:text-emerald-400/70">
                        <span className="h-[1.5px] w-2.5 rounded-full bg-emerald-500/45" />
                        <ChevronRight className="h-3 w-3" />
                      </span>
                    );
                  }
                  return <ChevronRight className="h-3 w-3 shrink-0 text-[var(--ink-3)]" />;
                })()}
              </div>
            );
          })}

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

      {/* Right fixed gate-mode toggle pill */}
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
          <span className="hidden sm:inline">
            {isCheckpoint ? pick('节点拍板', 'Step Check') : pick('全自动', 'Auto')}
          </span>
          <span className="sm:hidden">
            {isCheckpoint ? pick('拍板', 'Check') : pick('自动', 'Auto')}
          </span>
        </button>
      </div>
    </div>
  );
}
