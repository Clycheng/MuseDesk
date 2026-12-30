import { AlertTriangle, ArrowUpRight, CheckCircle2, Users } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { AdminReceipt, Thread } from '@/types/musedesk';
import { CJK_CHAR_RE, pl } from './platformAdminCardHelpers';

function ReceiptJumpButton({
  exists,
  targetType,
  label,
  removedLabel,
  onClick,
}: {
  exists: boolean;
  targetType: 'group' | 'agent';
  label: string;
  removedLabel: string;
  onClick: () => void;
}) {
  return exists ? (
    <button
      type="button"
      data-testid="admin-receipt-jump"
      data-target-type={targetType}
      onClick={onClick}
      className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[#005ec2] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
    >
      <span>{label}</span>
      <ArrowUpRight size={12} />
    </button>
  ) : (
    <button
      type="button"
      disabled
      data-testid="admin-receipt-jump"
      data-target-type={targetType}
      className="inline-flex h-7.5 shrink-0 cursor-not-allowed items-center rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-3)]"
    >
      {removedLabel}
    </button>
  );
}

export function PlatformAdminReceiptCard({
  receipt,
  threads,
  onJumpToThread,
}: {
  receipt: AdminReceipt;
  threads: Thread[];
  onJumpToThread: (threadId: string) => void;
}) {
  const { pick, locale } = useT();
  const isPartial = receipt.status === 'partial_failed';
  const createdGroups = receipt.createdGroups ?? [];
  const createdAgents = receipt.createdAgents ?? [];
  const updatedAgents = receipt.updatedAgents ?? [];
  const [aCount, uaCount, gCount] = [createdAgents.length, updatedAgents.length, createdGroups.length];
  const appliedHeader = pick(
    aCount > 0 && gCount > 0
      ? `已完成组建 · 新建 ${aCount} 位员工、${gCount} 个群`
      : aCount > 0
        ? `已完成组建 · 新建 ${aCount} 位员工`
        : gCount > 0
          ? `已完成组建 · 新建 ${gCount} 个群`
          : uaCount > 0
            ? `已完成更新 · 更新 ${uaCount} 位员工`
            : /删除|清理|移除/.test(receipt.summary || '')
              ? '已完成清理'
              : /调整|更新|成员|组长/.test(receipt.summary || '')
                ? '已完成调整'
                : '已完成编排变更',
    aCount > 0 && gCount > 0
      ? `Created · ${pl(aCount, 'employee', 'employees')}, ${pl(gCount, 'group', 'groups')}`
      : aCount > 0
        ? `Created · ${pl(aCount, 'employee', 'employees')}`
        : gCount > 0
          ? `Created · ${pl(gCount, 'group', 'groups')}`
          : uaCount > 0
            ? `Updated · ${pl(uaCount, 'employee', 'employees')}`
            : /delete|clean|remove|删除|清理/i.test(receipt.summary || '')
              ? 'Deletion Applied'
              : 'Changes Applied',
  );
  const rawErr = (receipt.errorMessage || '').trim();
  const displayError =
    rawErr && locale !== 'zh-CN' && CJK_CHAR_RE.test(rawErr)
      ? 'Some items could not be created; completed items remain ready below.'
      : rawErr;

  return (
    <div
      data-testid="admin-receipt-card"
      data-receipt-status={receipt.status}
      className={`w-full max-w-[min(580px,94%)] overflow-hidden rounded-2xl border ${
        isPartial
          ? 'border-amber-500/35 bg-[#fffbeb] dark:border-amber-500/25 dark:bg-[#2a2112]'
          : 'border-emerald-500/28 bg-emerald-500/[0.06] dark:border-emerald-400/25 dark:bg-emerald-500/10'
      }`}
    >
      <div className="px-3.5 py-2.5">
        <div
          className={`flex items-center gap-1.5 text-xs font-semibold ${
            isPartial ? 'text-[#92400e] dark:text-[#fcd34d]' : 'text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {isPartial ? <AlertTriangle size={13.5} className="shrink-0" /> : <CheckCircle2 size={13.5} className="shrink-0" />}
          <span className="min-w-0 flex-1 truncate">
            {isPartial ? pick('部分已完成 · 部分创建未能完成', 'Partially completed · Some items failed') : appliedHeader}
          </span>
        </div>
        {isPartial && displayError && (
          <p className="mt-1 break-words text-[11.5px] leading-relaxed text-[#92400e]/90 dark:text-[#fcd34d]/90">{displayError}</p>
        )}
      </div>

      {(createdGroups.length > 0 || createdAgents.length > 0) && (
        <div className="divide-y divide-[var(--sep)] border-t border-[var(--sep)] bg-[var(--surface-solid)]/80">
          {createdGroups.map((grp) => (
            <div key={grp.threadId} className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
                  <Users size={13} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[var(--ink)]">{grp.name}</div>
                  <div className="truncate text-[11px] text-[var(--ink-2)]">
                    {grp.hasWorkflow ? pick('自动化项目群', 'Automated Group') : pick('普通群', 'Group')} · {pick(`${grp.memberCount} 人`, `${grp.memberCount} members`)}
                  </div>
                </div>
              </div>
              <ReceiptJumpButton
                exists={threads.some((th) => th.id === grp.threadId)}
                targetType="group"
                label={pick('进入群聊', 'Open group')}
                removedLabel={pick('会话已不存在', 'Thread removed')}
                onClick={() => onJumpToThread(grp.threadId)}
              />
            </div>
          ))}
          {createdAgents.map((ag) => (
            <div key={ag.agentId} className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0">
                  <AgentAvatar name={ag.name} rawId={ag.agentId || ag.name} grad={typeof ag.grad === 'number' ? ag.grad : undefined} size={24} />
                </span>
                <div className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--ink)]">
                  <span className="font-semibold">{ag.name}</span>
                  {ag.role && <span className="text-[var(--ink-2)]"> · {ag.role}</span>}
                </div>
              </div>
              <ReceiptJumpButton
                exists={threads.some((th) => th.id === ag.threadId)}
                targetType="agent"
                label={pick('去聊聊', 'Open chat')}
                removedLabel={pick('会话已不存在', 'Thread removed')}
                onClick={() => onJumpToThread(ag.threadId)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
