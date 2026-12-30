import { ArrowRight, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Agent, ChatMessage, WorkflowState } from '@/types/musedesk';
import { AgentAvatar } from './Avatar';
import { MarkdownBody } from './MarkdownBody';
import { formatClock } from './workflowCardUtils';

export { WorkflowBlockedCard, type WorkflowBlockedCardProps } from './WorkflowBlockedCard';
export { WorkflowDeliverableCard, type WorkflowDeliverableCardProps } from './WorkflowDeliverableCard';
export { WorkflowEmptyWelcome, type WorkflowEmptyWelcomeProps } from './WorkflowEmptyWelcome';

/* -------------------------------------------------------------------------- */
/* Simple-mode folded revision process strip                                  */
/* -------------------------------------------------------------------------- */

export interface WorkflowProcessFoldProps {
  messages: ChatMessage[];
  agents: Agent[];
}

export function WorkflowProcessFold({ messages, agents }: WorkflowProcessFoldProps) {
  const { pick } = useT();
  const [expanded, setExpanded] = useState(false);
  const agentMap = new Map(agents.map((a) => [a.id, a]));

  const participantNames: string[] = [];
  const seen = new Set<string>();
  let maxAttempt = 1;
  for (const m of messages) {
    const a = agentMap.get(m.from);
    const name = a?.name;
    if (name && !seen.has(name)) {
      seen.add(name);
      participantNames.push(name);
    }
    if (m.workflowMeta?.attempt && m.workflowMeta.attempt > maxAttempt) {
      maxAttempt = m.workflowMeta.attempt;
    }
  }
  const namesLabel =
    participantNames.length > 0
      ? participantNames.join(pick('与', ' & '))
      : pick('团队成员', 'Team members');

  return (
    <div data-testid="workflow-process-fold" className="mx-auto w-full max-w-[640px]">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/80 px-3.5 py-2 text-xs text-[var(--ink-2)]">
        <span className="min-w-0 flex-1">
          {pick(
            `${namesLabel}完成了 ${maxAttempt} 轮修订（共 ${messages.length} 条过程消息）`,
            `${namesLabel} completed ${maxAttempt} revision rounds (${messages.length} messages)`,
          )}
        </span>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
        >
          <span>
            {expanded
              ? pick('收起过程', 'Hide details')
              : pick('展开查看过程', 'Show details')}
          </span>
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="mt-2 ml-3 space-y-2.5 border-l-2 border-[var(--sep)] pl-3">
          {messages.map((m) => {
            const a = agentMap.get(m.from);
            const isReject = m.workflowMeta?.kind === 'review_reject';
            const tag = isReject
              ? pick('质检修改意见', 'Review notes')
              : pick(
                  `第 ${m.workflowMeta?.attempt || 1} 轮草稿`,
                  `Draft #${m.workflowMeta?.attempt || 1}`,
                );
            return (
              <div
                key={m.id}
                className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 py-2.5 text-xs"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <AgentAvatar name={a?.name || '?'} grad={a?.grad ?? 0} size={20} />
                    <span className="font-semibold text-[var(--ink)]">{a?.name || m.from}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isReject
                          ? 'bg-[#fef3c7] text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]'
                          : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
                      }`}
                    >
                      {tag}
                    </span>
                  </div>
                  {m.ts && <span className="text-[10.5px] text-[var(--ink-3)]">{formatClock(m.ts)}</span>}
                </div>
                <div className="text-[12.5px] leading-relaxed text-[var(--ink)]">
                  <MarkdownBody text={m.text} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Checkpoint approval card                                                   */
/* -------------------------------------------------------------------------- */

export interface WorkflowApprovalCardProps {
  workflow: WorkflowState;
  agents: Agent[];
  onApprove: () => void;
  onRequestRevise: () => void;
}

export function WorkflowApprovalCard({
  workflow,
  agents,
  onApprove,
  onRequestRevise,
}: WorkflowApprovalCardProps) {
  const { pick } = useT();
  const [pendingAction, setPendingAction] = useState<'approve' | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearPendingTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    clearPendingTimer();
    setPendingAction(null);
  }, [workflow.status, workflow.currentStepIndex, workflow.updatedAt]);

  useEffect(() => {
    return () => clearPendingTimer();
  }, []);

  const handleApprove = () => {
    if (pendingAction) return;
    setPendingAction('approve');
    clearPendingTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setPendingAction(null);
    }, 6000);
    onApprove();
  };

  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const stepNum = workflow.currentStepIndex + 1;
  const nextStep = workflow.steps[workflow.currentStepIndex + 1];
  const nextAgent = nextStep ? agentMap.get(nextStep.agentId) : undefined;
  const nextName = nextAgent?.name || pick('下一位成员', 'next member');
  const isSubmitting = pendingAction === 'approve';

  return (
    <div
      data-testid="workflow-approval-card"
      className="mt-2.5 rounded-[18px] border border-amber-500/35 bg-[#fffbeb] p-3.5 dark:border-amber-500/25 dark:bg-[#2a2112]"
    >
      <div className="flex items-start gap-2">
        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-amber-500" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-[#92400e] dark:text-[#fcd34d]">
            {pick(
              `第 ${stepNum} 步成果已就绪，等你拍板`,
              `Step ${stepNum} is ready for your sign-off`,
            )}
          </div>
          {nextStep && (
            <div className="mt-0.5 text-[12px] text-[#92400e]/85 dark:text-[#fcd34d]/85">
              {pick(
                `确认后将自动交给 ${nextName} 继续「${nextStep.title}」`,
                `Next up: ${nextName} for "${nextStep.title}"`,
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <button
          type="button"
          data-testid="workflow-approve-btn"
          disabled={Boolean(pendingAction)}
          aria-busy={isSubmitting || undefined}
          data-submitting={isSubmitting ? 'true' : undefined}
          onClick={handleApprove}
          className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px] sm:w-auto dark:bg-[#0068d6]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>{pick('提交中…', 'Submitting…')}</span>
            </>
          ) : (
            <>
              <span>{pick('不错，继续下一步', 'Looks good, continue')}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </>
          )}
        </button>
        <button
          type="button"
          data-testid="workflow-revise-btn"
          disabled={Boolean(pendingAction)}
          onClick={onRequestRevise}
          className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px] sm:w-auto"
        >
          {pick('提修改意见', 'Request changes')}
        </button>
      </div>
    </div>
  );
}
