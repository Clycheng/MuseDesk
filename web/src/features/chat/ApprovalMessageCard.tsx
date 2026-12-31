import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, Pencil, Terminal } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { ChatMessage } from '@/types/musedesk';
import {
  APPROVAL_BTN_GROUP_CLS,
  APPROVAL_PRIMARY_BTN_CLS,
  APPROVAL_SECONDARY_BTN_CLS,
  type ApprovalSubmitKey,
  RelayHandoffApprovalCard,
} from './RelayHandoffApprovalCard';

const SUBMIT_LOCK_TIMEOUT_MS = 6000;

export function createApprovalSubmitGuard(timeoutMs = SUBMIT_LOCK_TIMEOUT_MS) {
  let locked = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    tryInvoke(fn: () => void, onRelease?: () => void): boolean {
      if (locked) return false;
      locked = true;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        locked = false;
        onRelease?.();
      }, timeoutMs);
      fn();
      return true;
    },
    reset() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      locked = false;
    },
    isLocked: () => locked,
  };
}

export function ApprovalMessageCard({
  message,
  isSimple,
  isOpen,
  onToggleExpand,
  onAnswer,
}: {
  message: ChatMessage;
  isSimple: boolean;
  isOpen: boolean;
  onToggleExpand: () => void;
  onAnswer: (allow: boolean, trustTarget?: boolean) => void;
}) {
  const { pick } = useT();
  const [submitting, setSubmitting] = useState<ApprovalSubmitKey | null>(null);
  const guardRef = useRef<ReturnType<typeof createApprovalSubmitGuard> | null>(null);
  if (!guardRef.current) guardRef.current = createApprovalSubmitGuard(SUBMIT_LOCK_TIMEOUT_MS);
  const approval = message.approval;

  useEffect(() => {
    guardRef.current?.reset();
    setSubmitting(null);
  }, [message.id, approval?.done]);

  useEffect(() => () => guardRef.current?.reset(), []);

  if (!approval || approval.done || approval.kind === 'platform_admin_plan') return null;

  const handleAnswer = (key: ApprovalSubmitKey, allow: boolean, trustTarget?: boolean) => {
    guardRef.current?.tryInvoke(
      () => {
        setSubmitting(key);
        onAnswer(allow, trustTarget);
      },
      () => setSubmitting(null),
    );
  };

  if (approval.kind === 'relay_handoff') {
    return (
      <RelayHandoffApprovalCard
        approval={approval}
        isSimple={isSimple}
        isOpen={isOpen}
        submitting={submitting}
        onToggleExpand={onToggleExpand}
        onAnswer={handleAnswer}
      />
    );
  }

  const disabled = Boolean(submitting);
  const rawCmd = String(approval.cmd || '').trim();
  const isFileWrite = /^(fs_write|write_file)\b/i.test(rawCmd);
  const isRunCmd = !isFileWrite && (/^run_command\b/i.test(rawCmd) || rawCmd.length > 0);
  const geekTitle = isFileWrite
    ? pick('需要你确认 · 写入工作区文件', 'Approval needed · Write file')
    : isRunCmd
      ? pick('需要你确认 · 执行本机命令', 'Approval needed · Run command')
      : pick('需要你确认', 'Approval needed');
  const simpleDesc = isFileWrite
    ? pick('成员请求在工作区创建或修改一份文件，确认后才会写入。', 'The team member wants to create or update a workspace file. Confirm to proceed.')
    : isRunCmd
      ? pick('成员请求在你的电脑上运行一项命令，确认后才会执行。', 'The team member wants to run a local command on your computer. Confirm to proceed.')
      : pick('成员请求执行一项本机操作，确认后才会继续。', 'The team member requested a local action and needs your confirmation to proceed.');

  return isSimple ? (
    <div
      data-testid="approval-card-simple"
      data-pending-approval-card="true"
      className="w-full space-y-2.5 rounded-2xl border border-amber-500/35 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
            {pick('需要你的确认才能继续', 'Confirmation needed to continue')}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{simpleDesc}</p>
          <button type="button" onClick={onToggleExpand} className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]">
            <span>{isOpen ? pick('收起内容', 'Hide details') : pick('查看操作内容', 'Show details')}</span>
            <ChevronDown size={12} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
        <div className={APPROVAL_BTN_GROUP_CLS}>
          <button type="button" data-testid="approval-approve-btn" disabled={disabled} onClick={() => handleAnswer('approve', true)} className={APPROVAL_PRIMARY_BTN_CLS}>
            {submitting === 'approve' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            <span>{submitting === 'approve' ? pick('提交中…', 'Submitting…') : pick('确认继续', 'Approve')}</span>
          </button>
          <button type="button" data-testid="approval-decline-btn" disabled={disabled} onClick={() => handleAnswer('decline', false)} className={APPROVAL_SECONDARY_BTN_CLS}>
            {submitting === 'decline' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            <span>{submitting === 'decline' ? pick('提交中…', 'Submitting…') : pick('暂不执行', 'Decline')}</span>
          </button>
        </div>
      </div>
      {isOpen && (
        <div className="rounded-xl bg-[var(--fill-2)] px-3 py-2 font-mono text-[11.5px] break-all text-[var(--ink-2)]">{rawCmd}</div>
      )}
    </div>
  ) : (
    <div
      data-testid="approval-card-geek"
      data-pending-approval-card="true"
      className="w-full space-y-2.5 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3 shadow-md"
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
        {isFileWrite ? <Pencil size={12.5} className="shrink-0" /> : <Terminal size={12.5} className="shrink-0" />}
        <span>{geekTitle}</span>
      </div>
      <div className="rounded-xl bg-[var(--fill-2)] px-2.5 py-1.5 font-mono text-xs break-all text-[var(--ink)]">{rawCmd}</div>
      <div className={APPROVAL_BTN_GROUP_CLS}>
        <button type="button" data-testid="approval-approve-btn" disabled={disabled} onClick={() => handleAnswer('approve', true)} className={APPROVAL_PRIMARY_BTN_CLS}>
          {submitting === 'approve' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
          <span>{submitting === 'approve' ? pick('提交中…', 'Submitting…') : pick('允许', 'Approve')}</span>
        </button>
        <button type="button" data-testid="approval-decline-btn" disabled={disabled} onClick={() => handleAnswer('decline', false)} className={APPROVAL_SECONDARY_BTN_CLS}>
          {submitting === 'decline' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
          <span>{submitting === 'decline' ? pick('提交中…', 'Submitting…') : pick('拒绝', 'Decline')}</span>
        </button>
      </div>
    </div>
  );
}
