import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileText,
  Layers,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { AIBadge } from './AIBadge';
import { AgentAvatar } from './Avatar';
import { MarkdownBody } from './MarkdownBody';
import { getWorkflowTemplateById } from '@/lib/workflowTemplates';
import { useT } from '@/lib/i18n';
import type {
  Agent,
  ChatMessage,
  WorkflowDeliverable,
  WorkflowState,
  WorkflowStep,
} from '@/types/musedesk';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatClock(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* 1. Empty state welcome card for a newly created automated project group    */
/* -------------------------------------------------------------------------- */

interface WorkflowEmptyWelcomeProps {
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
                  <AgentAvatar name={owner?.name || '?'} rawId={owner?.rawId || step.agentId} grad={owner?.grad} size={28} />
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

/* -------------------------------------------------------------------------- */
/* 2. Simple-mode folded revision process strip                               */
/* -------------------------------------------------------------------------- */

interface WorkflowProcessFoldProps {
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
/* 3. Stage deliverable card                                                  */
/* -------------------------------------------------------------------------- */

interface WorkflowDeliverableCardProps {
  deliverable: WorkflowDeliverable;
  step: WorkflowStep;
  stepIndex: number;
  totalSteps: number;
  agent?: Agent;
  isSimple: boolean;
  highlighted?: boolean;
  onPreviewFile?: (filePath: string, fileName: string) => void;
  onDownloadFile?: (filePath: string, fileName: string) => void;
}

export function WorkflowDeliverableCard({
  deliverable,
  step,
  stepIndex,
  totalSteps,
  agent,
  isSimple,
  highlighted,
  onPreviewFile,
  onDownloadFile,
}: WorkflowDeliverableCardProps) {
  const { pick } = useT();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const isFinal = stepIndex === totalSteps - 1 && step.status === 'done';
  const ownerName = agent?.name || deliverable.agentName;
  const ownerRole = agent?.role || '';
  const bodyContent = deliverable.content || deliverable.summary;
  const canExpand = bodyContent.length > 180 || bodyContent.includes('\n');

  const handleCopy = async () => {
    const ok = await copyPlainText(bodyContent);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      data-testid="workflow-deliverable-card"
      data-workflow-deliverable-step={deliverable.stepId || step.stepId}
      className={`rounded-[20px] border border-[var(--sep)] bg-[var(--surface-solid)] p-4 shadow-[0_2px_12px_rgba(0,0,0,0.04)] transition-shadow duration-300 ${
        highlighted ? 'workflow-deliverable-highlight ring-2 ring-[var(--accent)]/60' : ''
      }`}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-300">
            <Check className="h-3 w-3" />
            {isFinal
              ? pick('最终交付物', 'Final Deliverable')
              : pick(`第 ${stepIndex + 1} 步成果`, `Step ${stepIndex + 1} Deliverable`)}
          </span>
          <AgentAvatar name={ownerName} grad={agent?.grad ?? stepIndex} size={22} />
          <span className="truncate text-[13px] font-semibold text-[var(--ink)]">{ownerName}</span>
          {isSimple && <AIBadge />}
          {ownerRole && (
            <span className="hidden truncate text-[12px] text-[var(--ink-2)] sm:inline">
              · {ownerRole}
            </span>
          )}
        </div>
        <span className="text-[11px] text-[var(--ink-3)]">{formatClock(deliverable.ts)}</span>
      </div>

      {/* Deliverable title & preview/body */}
      <div className="mt-3">
        <div className="text-[14px] font-bold text-[var(--ink)]">{deliverable.title || step.title}</div>
        {expanded ? (
          <div className="mt-2 text-[13.5px] leading-relaxed text-[var(--ink)]">
            <MarkdownBody text={bodyContent} />
          </div>
        ) : (
          <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-[var(--ink-2)]">
            {deliverable.summary || bodyContent}
          </p>
        )}
      </div>

      {/* Optional workspace file attachment (NEVER shows absolute path in simple mode) */}
      {deliverable.fileName && deliverable.filePath && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate font-semibold text-[var(--ink)]">{deliverable.fileName}</span>
            {deliverable.fileSize ? (
              <span className="shrink-0 text-[11px] text-[var(--ink-2)]">
                · {formatBytes(deliverable.fileSize)}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onPreviewFile && (
              <button
                type="button"
                onClick={() => onPreviewFile(deliverable.filePath!, deliverable.fileName!)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] ring-1 ring-[var(--sep)] hover:bg-[var(--fill)]"
              >
                <Eye className="h-3 w-3" />
                {pick('预览', 'Preview')}
              </button>
            )}
            {onDownloadFile && (
              <button
                type="button"
                onClick={() => onDownloadFile(deliverable.filePath!, deliverable.fileName!)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] ring-1 ring-[var(--sep)] hover:bg-[var(--fill)]"
              >
                <Download className="h-3 w-3" />
                {pick('下载', 'Download')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Action bar */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--sep)] pt-2.5">
        {canExpand && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
          >
            <span>{expanded ? pick('收起', 'Collapse') : pick('展开全文', 'Show full text')}</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        )}
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? pick('已复制', 'Copied') : pick('复制内容', 'Copy')}</span>
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Checkpoint approval card                                                */
/* -------------------------------------------------------------------------- */

interface WorkflowApprovalCardProps {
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

/* -------------------------------------------------------------------------- */
/* 5. Circuit-breaker 3-way decision card                                     */
/* -------------------------------------------------------------------------- */

interface WorkflowBlockedCardProps {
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
