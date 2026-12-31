import { ChevronDown, FolderGit2, FolderOpen, Forward, Info, Loader2, Paperclip, ShieldAlert } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { ApprovalRequest } from '@/types/musedesk';

export type ApprovalSubmitKey = 'approve' | 'trust' | 'decline';

export const APPROVAL_BTN_GROUP_CLS =
  'flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row-reverse sm:flex-wrap sm:items-center sm:justify-start';
export const APPROVAL_PRIMARY_BTN_CLS =
  'inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto';
export const APPROVAL_SECONDARY_BTN_CLS =
  'inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto';

export interface RelayHandoffApprovalCardProps {
  approval: ApprovalRequest;
  isSimple: boolean;
  isOpen: boolean;
  submitting?: ApprovalSubmitKey | null;
  onToggleExpand: () => void;
  onAnswer: (key: ApprovalSubmitKey, allow: boolean, trustTarget?: boolean) => void;
}

export function RelayHandoffApprovalCard({
  approval,
  isSimple,
  isOpen,
  submitting = null,
  onToggleExpand,
  onAnswer,
}: RelayHandoffApprovalCardProps) {
  const { pick } = useT();
  const disabled = Boolean(submitting);
  const preview = approval.relayPreview;
  const targetName = preview?.targetName || approval.cmd;
  const isReadonlySender = Boolean(preview?.senderReadonly);
  const isGroupTarget = preview?.targetType === 'group';
  const fullText = preview?.fullContent || preview?.summary || '';
  const canExpand = Boolean(
    fullText && (isSimple || (preview?.fullContent && preview.fullContent.length > (preview?.summary?.length ?? 0))),
  );
  const titleText = isReadonlySender
    ? isSimple
      ? pick('需要你确认 · 只读成员发起正式转交', 'Approval needed · Read-only member handoff')
      : pick('需要你确认 · 只读助手发起正式转交', 'Approval needed · Read-only handoff')
    : isSimple
      ? pick('需要你确认后再转交任务', 'Confirm before handing off this task')
      : pick('需要你确认 · 正式转交任务', 'Approval needed · Task handoff');

  return (
    <div
      data-testid="approval-card-relay"
      data-pending-approval-card="true"
      className="w-full max-w-[min(620px,96%)] space-y-2.5 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
        {isReadonlySender ? <ShieldAlert size={13.5} className="shrink-0" /> : <Forward size={13.5} className="shrink-0" />}
        <span>{titleText}</span>
      </div>
      {isReadonlySender ? (
        <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-xs leading-relaxed text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          <Info size={13} className="mt-0.5 shrink-0" />
          <span>
            {isSimple
              ? pick('当前成员处于只读模式，为防止绕过只读限制，每次正式转交都需要你单独确认。', 'This member is in read-only mode. Each task handoff requires your confirmation so read-only limits stay enforced.')
              : pick('当前助手处于只读模式，为防止绕过只读限制，每次正式转交都需要你单独确认。', 'This assistant is in read-only mode. Each task handoff requires your confirmation so read-only limits stay enforced.')}
          </span>
        </div>
      ) : isSimple ? (
        <p className="text-xs leading-relaxed text-[var(--ink-2)]">
          {pick(`当前成员想把一项任务正式转交给「${targetName}」，确认后才会发送。`, `This member wants to hand off a task to "${targetName}". Confirm before sending.`)}
        </p>
      ) : null}

      <div className="space-y-1.5 rounded-xl bg-[var(--fill-2)] px-3 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[var(--ink-3)]">{pick('转交目标：', 'Target:')}</span>
          <span className="font-semibold text-[var(--ink)]">{targetName}</span>
          <span className="rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
            {isGroupTarget ? pick('群聊', 'Group') : pick('单聊', 'DM')}
          </span>
          {preview?.crossWorkspace && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/14 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/18 dark:text-amber-300">
              {isSimple ? (
                <>
                  <FolderOpen size={11} />
                  <span>{pick('跨项目协作', 'Different project')}</span>
                </>
              ) : (
                <>
                  <FolderGit2 size={11} />
                  <span>{pick(`跨工作区 → ${preview.targetWorkspaceName || '其他目录'}`, `Cross-workspace → ${preview.targetWorkspaceName || 'other folder'}`)}</span>
                </>
              )}
            </span>
          )}
        </div>
        {preview?.summary && (
          <p className={`break-words leading-relaxed text-[var(--ink-2)] ${isOpen ? 'whitespace-pre-wrap' : 'line-clamp-2'}`}>
            {isOpen && fullText ? fullText : preview.summary}
          </p>
        )}
        {((preview?.artifactCount ?? 0) > 0 || canExpand) && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11.5px] text-[var(--ink-3)]">
            {(preview?.artifactCount ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1">
                <Paperclip size={11.5} />
                {pick(`附带 ${preview?.artifactCount} 个参考文件`, preview?.artifactCount === 1 ? '1 reference file' : `${preview?.artifactCount} reference files`)}
              </span>
            )}
            {canExpand && (
              <button type="button" onClick={onToggleExpand} className="inline-flex items-center gap-0.5 font-semibold text-[#005ec2] hover:underline dark:text-[#60a5fa]">
                <span>{isOpen ? pick('收起内容', 'Hide details') : pick('查看完整转交内容', 'Show full message')}</span>
                <ChevronDown size={12} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className={APPROVAL_BTN_GROUP_CLS}>
        <button type="button" data-testid="relay-approve-once" disabled={disabled} onClick={() => onAnswer('approve', true, false)} className={APPROVAL_PRIMARY_BTN_CLS}>
          {submitting === 'approve' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
          <span>{submitting === 'approve' ? pick('提交中…', 'Submitting…') : pick('确认转交', 'Approve once')}</span>
        </button>
        {!isReadonlySender && (
          <button
            type="button"
            data-testid="relay-approve-trust"
            disabled={disabled}
            onClick={() => onAnswer('trust', true, true)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[#005ec2] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px] sm:w-auto dark:border-[#60a5fa]/35 dark:text-[#93c5fd]"
          >
            {submitting === 'trust' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            <span>{submitting === 'trust' ? pick('提交中…', 'Submitting…') : pick('允许并加入常用搭档', 'Approve & trust partner')}</span>
          </button>
        )}
        <button type="button" data-testid="relay-approve-decline" disabled={disabled} onClick={() => onAnswer('decline', false, false)} className={APPROVAL_SECONDARY_BTN_CLS}>
          {submitting === 'decline' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
          <span>{submitting === 'decline' ? pick('提交中…', 'Submitting…') : pick('暂不转交', 'Decline')}</span>
        </button>
      </div>
    </div>
  );
}
