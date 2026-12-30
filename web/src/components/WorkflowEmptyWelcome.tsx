import { Layers, Send, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { getWorkflowTemplateById } from '@/lib/workflowTemplates';
import type { Agent, WorkflowState } from '@/types/musedesk';
import { AIBadge } from './AIBadge';
import { AgentAvatar } from './Avatar';

export interface WorkflowEmptyWelcomeProps {
  threadName: string;
  workflow: WorkflowState;
  agents: Agent[];
  isSimple: boolean;
  onSendPrompt: (text: string) => void;
  onFillPrompt: (text: string) => void;
}

export function WorkflowEmptyWelcome({
  threadName,
  workflow,
  agents,
  isSimple,
  onSendPrompt,
  onFillPrompt,
}: WorkflowEmptyWelcomeProps) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const template = getWorkflowTemplateById(workflow.templateId);
  const examples = template
    ? isZh
      ? template.examplePromptsZh
      : template.examplePromptsEn
    : isZh
      ? [
          '帮我从头梳理并完成这周的核心交付方案，每步出结果后等我确认。',
          '我有一份原始业务资料，帮我按流水线先整理、再执行、最后把关定稿。',
        ]
      : [
          'Take this project brief from research to final deliverable, pausing at each milestone.',
          'Review my source material, draft the deliverable, and run a final quality check.',
        ];

  const stepCount = workflow.steps.length;
  const cardWidthCls =
    stepCount >= 5 ? 'max-w-[600px]' : stepCount === 4 ? 'max-w-[580px]' : 'max-w-[560px]';
  const gridColsCls =
    stepCount <= 2
      ? 'grid-cols-1 gap-2 sm:grid-cols-2'
      : stepCount === 3
        ? 'grid-cols-1 gap-2 sm:grid-cols-3'
        : stepCount === 4
          ? 'grid-cols-1 gap-2 sm:grid-cols-2'
          : 'grid-cols-1 gap-2 sm:grid-cols-6';

  return (
    <div className="flex flex-1 items-start justify-center px-3 py-6 sm:px-6 sm:py-10">
      <div
        data-testid="workflow-empty-welcome"
        className={`w-full ${cardWidthCls} rounded-[24px] bg-[var(--surface-solid)] p-5 shadow-[0_8px_28px_rgba(0,0,0,0.06)] ring-1 ring-black/6 dark:ring-white/10`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-bold tracking-tight text-[var(--ink)]">{threadName}</h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
            <Layers className="h-3 w-3" />
            {pick('自动化项目群', 'Automated Project Group')}
          </span>
        </div>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
          {pick(
            '发一句话交代目标，团队会按下面顺序自动分工协作；运行中你随时可以发消息插话纠偏。',
            'Send one prompt to start. Your team will follow the steps below—send a message anytime to steer.',
          )}
        </p>

        {/* Step lineup cards */}
        <div data-step-count={stepCount} className={`mt-4 grid ${gridColsCls}`}>
          {workflow.steps.map((step, idx) => {
            const owner = agentMap.get(step.agentId);
            const spanCls = stepCount >= 5 ? (idx < 3 ? 'sm:col-span-2' : 'sm:col-span-3') : '';
            return (
              <div
                key={step.stepId}
                className={`flex items-center gap-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/65 p-3 sm:flex-col sm:items-start sm:gap-2 ${spanCls}`}
              >
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-bold text-[var(--accent)] dark:text-[#60a5fa]">
                    {idx + 1}
                  </span>
                  <AgentAvatar
                    name={owner?.name || '?'}
                    rawId={owner?.rawId || step.agentId}
                    grad={owner?.grad}
                    size={28}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-[13px] font-semibold text-[var(--ink)]">
                      {owner?.name || pick('成员', 'Member')}
                    </span>
                    {isSimple && <AIBadge />}
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-[var(--ink-2)]">{step.title}</div>
                  {step.isReviewStep && (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#fef3c7] px-2 py-0.5 text-[10px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
                      <ShieldCheck className="h-2.5 w-2.5" />
                      {pick('质检把关', 'Review Gate')}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Example prompts */}
        <div className="mt-4 space-y-2 border-t border-[var(--sep)] pt-4">
          <div className="text-[11.5px] font-semibold text-[var(--ink-2)]">
            {pick('试试直接这样派活', 'Try sending a task')}
          </div>
          {examples.map((prompt, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--surface)] px-3 py-2.5 transition hover:border-[var(--accent)]/40"
            >
              <button
                type="button"
                onClick={() => onSendPrompt(prompt)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-[12.5px] leading-snug text-[var(--ink)]"
              >
                <Send className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="line-clamp-2">{prompt}</span>
              </button>
              <button
                type="button"
                onClick={() => onFillPrompt(prompt)}
                className="shrink-0 cursor-pointer rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                {pick('填入', 'Fill')}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
