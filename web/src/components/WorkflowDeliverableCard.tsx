import { Check, ChevronDown, ChevronUp, Copy, Download, Eye, FileText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Agent, WorkflowDeliverable, WorkflowStep } from '@/types/musedesk';
import { AIBadge } from './AIBadge';
import { AgentAvatar } from './Avatar';
import { MarkdownBody } from './MarkdownBody';
import { copyPlainText, formatBytes, formatClock } from './workflowCardUtils';

export interface WorkflowDeliverableCardProps {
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
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const isFinal = stepIndex === totalSteps - 1 && step.status === 'done';
  const ownerName = agent?.name || deliverable.agentName;
  const ownerRole = agent?.role || '';
  const bodyContent = deliverable.content || deliverable.summary;
  const canExpand = bodyContent.length > 180 || bodyContent.includes('\n');

  const handleCopy = async () => {
    const ok = await copyPlainText(bodyContent);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 2000);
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
