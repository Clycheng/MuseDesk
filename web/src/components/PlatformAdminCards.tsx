import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Loader2,
  MinusCircle,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { AdminReceipt, ApprovalRequest, Thread } from '@/types/musedesk';

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

function formatPermissionModeLabel(
  mode: string | undefined,
  pick: (zh: string, en: string) => string,
): string {
  if (mode === 'ask') return pick('手动审批', 'Ask');
  if (mode === 'readonly') return pick('只读', 'Read-only');
  return pick('自动执行', 'Auto');
}

function formatWorkspaceLabel(
  workspaceName: string | undefined,
  isGeneral: boolean | undefined,
  pick: (zh: string, en: string) => string,
): string {
  const clean = (workspaceName || '').trim();
  if (isGeneral || !clean || clean === '通用空间' || clean === '__general__') {
    return pick('通用空间', 'General');
  }
  return clean;
}

export function PlatformAdminPlanCard({
  approval,
  uiMode,
  onAnswer,
}: {
  approval: ApprovalRequest;
  uiMode: UIMode;
  onAnswer: (allow: boolean) => void;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [submittingDecision, setSubmittingDecision] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    if (approval.done) {
      setSubmittingDecision(null);
      return;
    }
    if (!submittingDecision) return;
    const timer = window.setTimeout(() => {
      setSubmittingDecision(null);
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [approval.done, submittingDecision]);

  const preview = approval.adminPlanPreview;
  const summaryText = (preview?.summary || approval.cmd || '').trim();

  if (approval.done) {
    const approved = approval.decision === 'approved';
    return (
      <div
        data-testid="approval-card-admin-plan-resolved"
        data-decision={approved ? 'approved' : 'declined'}
        className="flex w-full max-w-[min(640px,94%)] items-center gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/75 px-3.5 py-2.5 text-xs text-[var(--ink-2)]"
      >
        {approved ? (
          <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <MinusCircle size={14} className="shrink-0 text-[var(--ink-3)]" />
        )}
        <span className="min-w-0 flex-1 truncate">
          <span className="font-semibold text-[var(--ink)]">
            {approved ? pick('已批准执行', 'Approved') : pick('已取消执行', 'Declined')}
          </span>
          {summaryText && <span> · {summaryText}</span>}
        </span>
      </div>
    );
  }

  const agents = preview?.createAgents ?? [];
  const groups = preview?.createGroups ?? [];
  const aCount = agents.length;
  const gCount = groups.length;

  const countPillZh =
    aCount > 0 && gCount > 0
      ? `新建 ${aCount} 位员工 · ${gCount} 个群`
      : aCount > 0
        ? `新建 ${aCount} 位员工`
        : gCount > 0
          ? `新建 ${gCount} 个群`
          : '';
  const countPillEn =
    aCount > 0 && gCount > 0
      ? `${aCount} ${aCount === 1 ? 'employee' : 'employees'} · ${gCount} ${gCount === 1 ? 'group' : 'groups'}`
      : aCount > 0
        ? `${aCount} ${aCount === 1 ? 'employee' : 'employees'}`
        : gCount > 0
          ? `${gCount} ${gCount === 1 ? 'group' : 'groups'}`
          : '';

  const handleTrigger = (allow: boolean) => {
    if (submittingDecision !== null) return;
    setSubmittingDecision(allow ? 'approve' : 'reject');
    onAnswer(allow);
  };

  return (
    <div
      data-testid="approval-card-admin-plan"
      data-pending-approval-card="true"
      className="w-full max-w-[min(640px,94%)] space-y-3 rounded-2xl border border-amber-500/40 bg-[var(--surface-solid)] px-4 py-3.5 shadow-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
          <ShieldCheck size={14} className="shrink-0" />
          <span className="truncate">
            {isSimple
              ? pick('需要你确认 · 团队组建方案', 'Approval needed · Team Setup Plan')
              : pick('需要你确认 · 平台编排计划', 'Approval needed · Platform Plan')}
          </span>
        </div>
        {(countPillZh || countPillEn) && (
          <span className="shrink-0 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/18 dark:text-amber-200">
            {pick(countPillZh, countPillEn)}
          </span>
        )}
      </div>

      {summaryText && (
        <p className="break-words text-[13px] font-medium leading-relaxed text-[var(--ink)]">{summaryText}</p>
      )}

      {aCount > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">
            {pick(`拟新建员工（${aCount} 位）`, `New Employees (${aCount})`)}
          </div>
          <div className="space-y-2">
            {agents.map((ag, idx) => {
              const wsLabel = formatWorkspaceLabel(ag.workspaceName, ag.isGeneralWorkspace, pick);
              const engineLabel = (ag.engineDisplayName || ag.engine || '').trim();
              return (
                <div
                  key={`${ag.name}-${idx}`}
                  className="flex items-start gap-2.5 rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-black/5 dark:ring-white/8"
                >
                  <span className="mt-0.5 shrink-0">
                    <AgentAvatar
                      name={ag.name}
                      rawId={ag.name}
                      grad={typeof ag.grad === 'number' ? ag.grad : undefined}
                      size={26}
                    />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="min-w-0 truncate text-xs font-semibold text-[var(--ink)]">
                        {ag.name}
                        <span className="font-normal text-[var(--ink-2)]"> · {ag.role}</span>
                      </div>
                      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                        <span className="truncate">{wsLabel}</span>
                        {!isSimple && engineLabel && (
                          <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
                            {engineLabel}
                          </span>
                        )}
                        {!isSimple && ag.permissionMode && (
                          <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                            {formatPermissionModeLabel(ag.permissionMode, pick)}
                          </span>
                        )}
                      </div>
                    </div>
                    {ag.skillNames && ag.skillNames.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {ag.skillNames.map((skName, sIdx) => (
                          <span
                            key={`${skName}-${sIdx}`}
                            className="inline-flex items-center rounded-full bg-[#eef2ff] px-2 py-0.5 text-[10.5px] font-medium text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]"
                          >
                            {skName}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {gCount > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">
            {pick(`拟新建群聊（${gCount} 个）`, `New Groups (${gCount})`)}
          </div>
          <div className="space-y-2">
            {groups.map((grp, idx) => (
              <div
                key={`${grp.name}-${idx}`}
                className="space-y-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2.5 ring-1 ring-black/5 dark:ring-white/8"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Users size={13} className="shrink-0 text-[var(--ink-2)]" />
                    <span className="truncate text-xs font-semibold text-[var(--ink)]">{grp.name}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        grp.hasWorkflow
                          ? 'bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]'
                          : 'bg-[var(--fill)] text-[var(--ink-2)]'
                      }`}
                    >
                      {grp.hasWorkflow ? pick('自动化项目群', 'Automated Group') : pick('普通群', 'Group')}
                    </span>
                  </div>
                  {grp.workspaceName && (
                    <span className="shrink-0 text-[11px] text-[var(--ink-3)]">
                      {formatWorkspaceLabel(grp.workspaceName, grp.isGeneralWorkspace, pick)}
                    </span>
                  )}
                </div>

                {grp.members && grp.members.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {grp.members.map((mem, mIdx) => (
                      <span
                        key={`${mem.name}-${mIdx}`}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          mem.isNew
                            ? 'bg-[var(--accent-soft)] text-[#005ec2] dark:text-[#60a5fa]'
                            : 'bg-[var(--fill)] text-[var(--ink-2)]'
                        }`}
                      >
                        <span>{mem.name}</span>
                        <span className="text-[10px] opacity-80">
                          · {mem.isNew ? pick('新建', 'New') : pick('已有', 'Existing')}
                        </span>
                        {mem.isLead && (
                          <span className="rounded-full bg-black/8 px-1.5 py-0 text-[9.5px] font-semibold dark:bg-white/12">
                            {pick('组长', 'Lead')}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                {grp.hasWorkflow && grp.steps && grp.steps.length > 0 && (
                  <div className="space-y-1 border-t border-[var(--sep)] pt-1.5 text-[11.5px] text-[var(--ink-2)]">
                    <div className="flex flex-wrap items-center gap-1">
                      {grp.steps.map((st, sIdx) => (
                        <span key={`${st.title}-${sIdx}`} className="inline-flex items-center gap-1">
                          <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--fill-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink)]">
                            <span className="font-mono text-[10px] text-[var(--ink-3)]">{sIdx + 1}</span>
                            <span>{st.title}</span>
                            {st.isReviewStep && (
                              <span className="rounded bg-amber-500/18 px-1 text-[9.5px] font-semibold text-amber-800 dark:text-amber-300">
                                {pick('质检', 'Review')}
                              </span>
                            )}
                          </span>
                          {sIdx < grp.steps!.length - 1 && (
                            <ArrowRight size={11} className="shrink-0 text-[var(--ink-3)]" />
                          )}
                        </span>
                      ))}
                    </div>
                    <div className="text-[11px] text-[var(--ink-3)]">
                      {grp.gateMode === 'auto'
                        ? pick('自动流转', 'Auto handoff')
                        : pick('关键节点需你拍板', 'Pause at each step')}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 pt-0.5 sm:flex-row sm:justify-end">
        <button
          type="button"
          data-testid="admin-plan-reject-btn"
          disabled={submittingDecision !== null}
          data-submitting={submittingDecision === 'reject' ? 'true' : undefined}
          aria-busy={submittingDecision === 'reject' ? 'true' : undefined}
          onClick={() => handleTrigger(false)}
          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-55 sm:h-9 sm:min-h-0"
        >
          {submittingDecision === 'reject' && <Loader2 size={13} className="animate-spin" />}
          <span>
            {submittingDecision === 'reject' ? pick('取消中…', 'Declining…') : pick('暂不执行', 'Decline')}
          </span>
        </button>
        <button
          type="button"
          data-testid="admin-plan-approve-btn"
          disabled={submittingDecision !== null}
          data-submitting={submittingDecision === 'approve' ? 'true' : undefined}
          aria-busy={submittingDecision === 'approve' ? 'true' : undefined}
          onClick={() => handleTrigger(true)}
          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-55 dark:bg-[#0068d6] sm:h-9 sm:min-h-0"
        >
          {submittingDecision === 'approve' ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Check size={13} strokeWidth={2.8} />
          )}
          <span>
            {submittingDecision === 'approve'
              ? pick('创建中…', 'Creating…')
              : pick('批准并创建', 'Approve & Create')}
          </span>
        </button>
      </div>
    </div>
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
  const aCount = createdAgents.length;
  const gCount = createdGroups.length;

  const appliedHeaderZh =
    aCount > 0 && gCount > 0
      ? `已完成组建 · 新建 ${aCount} 位员工、${gCount} 个群`
      : aCount > 0
        ? `已完成组建 · 新建 ${aCount} 位员工`
        : gCount > 0
          ? `已完成组建 · 新建 ${gCount} 个群`
          : '已完成组建';

  const appliedHeaderEn =
    aCount > 0 && gCount > 0
      ? `Created · ${aCount} ${aCount === 1 ? 'employee' : 'employees'}, ${gCount} ${gCount === 1 ? 'group' : 'groups'}`
      : aCount > 0
        ? `Created · ${aCount} ${aCount === 1 ? 'employee' : 'employees'}`
        : gCount > 0
          ? `Created · ${gCount} ${gCount === 1 ? 'group' : 'groups'}`
          : 'Created';

  const displayError = (() => {
    const raw = (receipt.errorMessage || '').trim();
    if (!raw) return '';
    if (locale !== 'zh-CN' && CJK_CHAR_RE.test(raw)) {
      return 'Some items could not be created; completed items remain ready below.';
    }
    return raw;
  })();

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
            isPartial
              ? 'text-[#92400e] dark:text-[#fcd34d]'
              : 'text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {isPartial ? (
            <AlertTriangle size={13.5} className="shrink-0" />
          ) : (
            <CheckCircle2 size={13.5} className="shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">
            {isPartial
              ? pick('部分已完成 · 部分创建未能完成', 'Partially completed · Some items failed')
              : pick(appliedHeaderZh, appliedHeaderEn)}
          </span>
        </div>
        {isPartial && displayError && (
          <p className="mt-1 break-words text-[11.5px] leading-relaxed text-[#92400e]/90 dark:text-[#fcd34d]/90">
            {displayError}
          </p>
        )}
      </div>

      {(createdGroups.length > 0 || createdAgents.length > 0) && (
        <div className="divide-y divide-[var(--sep)] border-t border-[var(--sep)] bg-[var(--surface-solid)]/80">
          {createdGroups.map((grp) => {
            const exists = threads.some((th) => th.id === grp.threadId);
            return (
              <div
                key={grp.threadId}
                className="flex items-center justify-between gap-2.5 px-3.5 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
                    <Users size={13} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--ink)]">{grp.name}</div>
                    <div className="truncate text-[11px] text-[var(--ink-2)]">
                      {grp.hasWorkflow ? pick('自动化项目群', 'Automated Group') : pick('普通群', 'Group')}
                      {' · '}
                      {pick(`${grp.memberCount} 人`, `${grp.memberCount} members`)}
                    </div>
                  </div>
                </div>
                {exists ? (
                  <button
                    type="button"
                    data-testid="admin-receipt-jump"
                    data-target-type="group"
                    onClick={() => onJumpToThread(grp.threadId)}
                    className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[#005ec2] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                  >
                    <span>{pick('进入群聊', 'Open group')}</span>
                    <ArrowUpRight size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    data-testid="admin-receipt-jump"
                    data-target-type="group"
                    className="inline-flex h-7.5 shrink-0 cursor-not-allowed items-center rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-3)]"
                  >
                    {pick('会话已不存在', 'Thread removed')}
                  </button>
                )}
              </div>
            );
          })}

          {createdAgents.map((ag) => {
            const exists = threads.some((th) => th.id === ag.threadId);
            return (
              <div
                key={ag.agentId}
                className="flex items-center justify-between gap-2.5 px-3.5 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="shrink-0">
                    <AgentAvatar
                      name={ag.name}
                      rawId={ag.agentId || ag.name}
                      grad={typeof ag.grad === 'number' ? ag.grad : undefined}
                      size={24}
                    />
                  </span>
                  <div className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--ink)]">
                    <span className="font-semibold">{ag.name}</span>
                    {ag.role && <span className="text-[var(--ink-2)]"> · {ag.role}</span>}
                  </div>
                </div>
                {exists ? (
                  <button
                    type="button"
                    data-testid="admin-receipt-jump"
                    data-target-type="agent"
                    onClick={() => onJumpToThread(ag.threadId)}
                    className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[#005ec2] ring-1 ring-[var(--accent)]/20 transition hover:bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                  >
                    <span>{pick('去聊聊', 'Open chat')}</span>
                    <ArrowUpRight size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    data-testid="admin-receipt-jump"
                    data-target-type="agent"
                    className="inline-flex h-7.5 shrink-0 cursor-not-allowed items-center rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-medium text-[var(--ink-3)]"
                  >
                    {pick('会话已不存在', 'Thread removed')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
