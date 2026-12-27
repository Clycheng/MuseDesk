import {
  ChevronDown,
  FolderGit2,
  FolderOpen,
  Forward,
  Info,
  Paperclip,
  Pencil,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { ChatMessage } from '@/types/musedesk';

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
  const approval = message.approval;
  if (!approval || approval.done || approval.kind === 'platform_admin_plan') return null;

  if (approval.kind === 'relay_handoff') {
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
        className="w-full max-w-[min(620px,92%)] space-y-2.5 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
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
                ? pick(
                    '当前成员处于只读模式，为防止绕过只读限制，每次正式转交都需要你单独确认。',
                    'This member is in read-only mode. Each task handoff requires your confirmation so read-only limits stay enforced.',
                  )
                : pick(
                    '当前助手处于只读模式，为防止绕过只读限制，每次正式转交都需要你单独确认。',
                    'This assistant is in read-only mode. Each task handoff requires your confirmation so read-only limits stay enforced.',
                  )}
            </span>
          </div>
        ) : isSimple ? (
          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
            {pick(
              `当前成员想把一项任务正式转交给「${targetName}」，确认后才会发送。`,
              `This member wants to hand off a task to "${targetName}". Confirm before sending.`,
            )}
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
                    <span>
                      {pick(
                        `跨工作区 → ${preview.targetWorkspaceName || '其他目录'}`,
                        `Cross-workspace → ${preview.targetWorkspaceName || 'other folder'}`,
                      )}
                    </span>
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
                  {pick(
                    `附带 ${preview?.artifactCount} 个参考文件`,
                    preview?.artifactCount === 1 ? '1 reference file' : `${preview?.artifactCount} reference files`,
                  )}
                </span>
              )}
              {canExpand && (
                <button
                  type="button"
                  onClick={onToggleExpand}
                  className="inline-flex items-center gap-0.5 font-semibold text-[#005ec2] hover:underline dark:text-[#60a5fa]"
                >
                  <span>{isOpen ? pick('收起内容', 'Hide details') : pick('查看完整转交内容', 'Show full message')}</span>
                  <ChevronDown size={12} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            data-testid="relay-approve-decline"
            onClick={() => onAnswer(false, false)}
            className="h-9 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
          >
            {pick('暂不转交', 'Decline')}
          </button>
          {!isReadonlySender && (
            <button
              type="button"
              data-testid="relay-approve-trust"
              onClick={() => onAnswer(true, true)}
              className="h-9 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[#005ec2] transition hover:brightness-95 dark:border-[#60a5fa]/35 dark:text-[#93c5fd]"
            >
              {pick('允许并加入常用搭档', 'Approve & trust partner')}
            </button>
          )}
          <button
            type="button"
            data-testid="relay-approve-once"
            onClick={() => onAnswer(true, false)}
            className="h-9 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:brightness-110"
          >
            {pick('确认转交', 'Approve once')}
          </button>
        </div>
      </div>
    );
  }

  const rawCmd = String(approval.cmd || '').trim();
  const isFileWrite = /^(fs_write|write_file)\b/i.test(rawCmd);
  const isRunCmd = !isFileWrite && (/^run_command\b/i.test(rawCmd) || rawCmd.length > 0);
  const geekTitle = isFileWrite
    ? pick('需要你确认 · 写入工作区文件', 'Approval needed · Write file')
    : isRunCmd
      ? pick('需要你确认 · 执行本机命令', 'Approval needed · Run command')
      : pick('需要你确认', 'Approval needed');
  const simpleDesc = isFileWrite
    ? pick(
        '成员请求在工作区创建或修改一份文件，确认后才会写入。',
        'The team member wants to create or update a workspace file. Confirm to proceed.',
      )
    : isRunCmd
      ? pick(
          '成员请求在你的电脑上运行一项命令，确认后才会执行。',
          'The team member wants to run a local command on your computer. Confirm to proceed.',
        )
      : pick(
          '成员请求执行一项本机操作，确认后才会继续。',
          'The team member requested a local action and needs your confirmation to proceed.',
        );

  return isSimple ? (
    <div
      data-testid="approval-card-simple"
      data-pending-approval-card="true"
      className="w-full space-y-2.5 rounded-2xl border border-amber-500/35 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
            {pick('需要你的确认才能继续', 'Confirmation needed to continue')}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{simpleDesc}</p>
          <button
            type="button"
            onClick={onToggleExpand}
            className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
          >
            <span>{isOpen ? pick('收起内容', 'Hide details') : pick('查看操作内容', 'Show details')}</span>
            <ChevronDown size={12} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={() => onAnswer(false)}
            className="h-9 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
          >
            {pick('暂不执行', 'Decline')}
          </button>
          <button
            type="button"
            onClick={() => onAnswer(true)}
            className="h-9 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white"
          >
            {pick('确认继续', 'Approve')}
          </button>
        </div>
      </div>
      {isOpen && (
        <div className="rounded-xl bg-[var(--fill-2)] px-3 py-2 font-mono text-[11.5px] break-all text-[var(--ink-2)]">
          {rawCmd}
        </div>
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
      <div className="rounded-xl bg-[var(--fill-2)] px-2.5 py-1.5 font-mono text-xs break-all text-[var(--ink)]">
        {rawCmd}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => onAnswer(false)}
          className="h-8.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
        >
          {pick('拒绝', 'Decline')}
        </button>
        <button
          type="button"
          onClick={() => onAnswer(true)}
          className="h-8.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:brightness-110"
        >
          {pick('允许', 'Approve')}
        </button>
      </div>
    </div>
  );
}
