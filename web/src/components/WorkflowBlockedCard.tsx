import { AlertTriangle, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Agent, WorkflowState } from '@/types/musedesk';

export interface WorkflowBlockedCardProps {
  workflow: WorkflowState;
  agents: Agent[];
  onAcceptBlocked: () => void;
  onRetryStep?: () => void;
  onSupplement: () => void;
  onCancelTask: () => void;
}

export function WorkflowBlockedCard({
  workflow,
  agents,
  onAcceptBlocked,
  onRetryStep,
  onSupplement,
  onCancelTask,
}: WorkflowBlockedCardProps) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const [pendingAction, setPendingAction] = useState<'accept_blocked' | 'retry' | 'cancel' | null>(null);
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

  const triggerLockedAction = (action: 'accept_blocked' | 'retry' | 'cancel', fn: () => void) => {
    if (pendingAction) return;
    setPendingAction(action);
    clearPendingTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setPendingAction(null);
    }, 6000);
    fn();
  };

  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const curStep = workflow.steps[workflow.currentStepIndex];
  const curAgent = curStep ? agentMap.get(curStep.agentId) : undefined;
  const actorName = curAgent?.name || pick('当前成员', 'Assignee');
  const isFinalStep = workflow.currentStepIndex >= workflow.steps.length - 1;
  const curBounces = curStep?.bounceCount ?? 0;
  const reasonText = (workflow.blockedReason || '').trim();
  const isRestartBlocked = /^(?:本机服务已重启|(?:local\s+)?service restarted)/i.test(reasonText);
  const isExecErrorBlocked = /^(?:步骤执行出错：|当前步骤未收到有效输出)/.test(reasonText);
  const isReviewBounceBlocked =
    !isRestartBlocked &&
    !isExecErrorBlocked &&
    Boolean(curStep?.isReviewStep && workflow.maxBounces > 0 && curBounces >= workflow.maxBounces);

  const displayReason = !reasonText
    ? ''
    : isZh
      ? reasonText
      : /^本机服务已重启/.test(reasonText)
        ? 'Local service restarted. Workflow paused safely—click Retry This Step to resume.'
        : /^当前步骤未收到有效输出/.test(reasonText)
          ? 'No valid output was received for this step. Check your model engine and retry or add instructions.'
          : /^步骤执行出错：/.test(reasonText)
            ? reasonText.replace(/^步骤执行出错：\s*/, '') || 'Step execution failed.'
            : reasonText;

  const isBusy = Boolean(pendingAction);

  return (
    <div
      data-testid="workflow-blocked-card"
      data-blocked-kind={isReviewBounceBlocked ? 'review_limit' : 'step_error'}
      role="alert"
      className="rounded-[20px] border border-red-500/30 bg-[#fef2f2] p-4 dark:border-red-500/30 dark:bg-[#2f1517]"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#991b1b] dark:text-[#fca5a5]" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-bold text-[#991b1b] dark:text-[#fca5a5]">
            {isReviewBounceBlocked
              ? pick(
                  `质检打回已达上限（${curBounces}/${workflow.maxBounces} 次），需要你来拍板`,
                  `Review limit reached (${curBounces}/${workflow.maxBounces}). Your call.`,
                )
              : isRestartBlocked
                ? pick(
                    '本机服务已重启，流水线已安全暂停',
                    'Local service restarted. Workflow paused safely.',
                  )
                : pick(
                    '当前步骤执行异常，流水线已暂停',
                    'Step execution failed. Workflow paused.',
                  )}
          </div>
          <p className="mt-1 text-[12px] leading-relaxed text-[#991b1b]/85 dark:text-[#fca5a5]/85">
            {isReviewBounceBlocked
              ? pick(
                  `${actorName}（${curStep?.title || ''}）连续提出修改意见，流水线已自动暂停防止空转。`,
                  `${actorName} (${curStep?.title || ''}) requested repeated changes; the workflow paused to prevent loops.`,
                )
              : isRestartBlocked
                ? pick(
                    '前序步骤成果已完整保留，点击「重试当前步骤」即可从当前步骤继续。',
                    'Previous deliverables are preserved. Click Retry This Step to continue.',
                  )
                : pick(
                    `${actorName}（${curStep?.title || ''}）本步未能正常产出，可重试当前步骤或补充说明后继续。`,
                    `${actorName} (${curStep?.title || ''}) could not complete this step. Retry or add instructions to continue.`,
                  )}
          </p>
        </div>
      </div>

      {(displayReason || workflow.blockedDraftSummary) && (
        <div className="mt-3 space-y-1.5 rounded-2xl border border-red-500/20 bg-[var(--surface-solid)]/90 p-3 text-xs text-[var(--ink)]">
          {displayReason && (
            <div>
              <span className="font-semibold text-[#991b1b] dark:text-[#fca5a5]">
                {isReviewBounceBlocked
                  ? pick('最新审稿争议点：', 'Latest review notes: ')
                  : isRestartBlocked
                    ? pick('暂停说明：', 'Pause note: ')
                    : pick('失败原因：', 'Failure reason: ')}
              </span>
              <span>{displayReason}</span>
            </div>
          )}
          {workflow.blockedDraftSummary && (
            <div className="text-[var(--ink-2)]">
              <span className="font-semibold text-[var(--ink)]">
                {pick('最新版本摘要：', 'Latest draft summary: ')}
              </span>
              <span>{workflow.blockedDraftSummary}</span>
            </div>
          )}
        </div>
      )}

      <div className="mt-3.5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {isReviewBounceBlocked ? (
          <button
            type="button"
            data-testid="workflow-blocked-accept"
            disabled={isBusy}
            aria-busy={pendingAction === 'accept_blocked' || undefined}
            data-submitting={pendingAction === 'accept_blocked' ? 'true' : undefined}
            onClick={() => triggerLockedAction('accept_blocked', onAcceptBlocked)}
            className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto dark:bg-[#0068d6]"
          >
            {pendingAction === 'accept_blocked' ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>{pick('提交中…', 'Submitting…')}</span>
              </>
            ) : isFinalStep ? (
              pick('采纳当前版本并定稿', 'Accept as Final')
            ) : (
              pick('采纳当前版本继续', 'Accept & Continue')
            )}
          </button>
        ) : (
          <button
            type="button"
            data-testid="workflow-blocked-retry"
            disabled={isBusy}
            aria-busy={pendingAction === 'retry' || undefined}
            data-submitting={pendingAction === 'retry' ? 'true' : undefined}
            onClick={() => triggerLockedAction('retry', () => (onRetryStep ? onRetryStep() : onAcceptBlocked()))}
            className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto dark:bg-[#0068d6]"
          >
            {pendingAction === 'retry' ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>{pick('提交中…', 'Submitting…')}</span>
              </>
            ) : (
              pick('重试当前步骤', 'Retry This Step')
            )}
          </button>
        )}
        <button
          type="button"
          data-testid="workflow-blocked-supplement"
          disabled={isBusy}
          onClick={onSupplement}
          className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
        >
          {pick('我来补充要求', 'Add My Instructions')}
        </button>
        <button
          type="button"
          data-testid="workflow-blocked-cancel"
          disabled={isBusy}
          aria-busy={pendingAction === 'cancel' || undefined}
          data-submitting={pendingAction === 'cancel' ? 'true' : undefined}
          onClick={() => triggerLockedAction('cancel', onCancelTask)}
          className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-red-500/10 px-4 text-xs font-semibold text-[#991b1b] transition hover:bg-red-500/18 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto dark:bg-red-500/15 dark:text-[#fca5a5]"
        >
          {pendingAction === 'cancel' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>{pick('结束中…', 'Ending…')}</span>
            </>
          ) : (
            pick('结束本次任务', 'End Task')
          )}
        </button>
      </div>
    </div>
  );
}
