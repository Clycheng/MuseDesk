import { AlertTriangle, Check, CheckCircle2, Loader2, MinusCircle, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type {
  AdminPlanDeleteTargetPreview,
  AdminPlanPreview,
  AdminPlanUpdateGroupPreview,
  ApprovalRequest,
} from '@/types/musedesk';
import { DeleteTargetList, PlatformAdminPlanPreviewSections } from './PlatformAdminPlanSections';
import { buildPlanCountPills } from './platformAdminCardHelpers';

export type { AdminPlanDeleteTargetPreview, AdminPlanUpdateGroupPreview };
export type AdminPlanPreviewExtended = AdminPlanPreview;
export type PlatformAdminPlanApproval = ApprovalRequest;
export { PlatformAdminReceiptCard } from './PlatformAdminReceiptCard';

export function PlatformAdminPlanCard({
  approval,
  uiMode,
  onAnswer,
}: {
  approval: PlatformAdminPlanApproval;
  uiMode: UIMode;
  onAnswer: (allow: boolean) => void;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [submittingDecision, setSubmittingDecision] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    if (approval.done) return setSubmittingDecision(null);
    if (!submittingDecision) return;
    const timer = window.setTimeout(() => setSubmittingDecision(null), 10000);
    return () => window.clearTimeout(timer);
  }, [approval.done, submittingDecision]);

  const preview = approval.adminPlanPreview as AdminPlanPreviewExtended | undefined;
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
          <span className="font-semibold text-[var(--ink)]">{approved ? pick('已批准执行', 'Approved') : pick('已取消执行', 'Declined')}</span>
          {summaryText && <span> · {summaryText}</span>}
        </span>
      </div>
    );
  }

  const agents = preview?.createAgents ?? [];
  const updateAgents = preview?.updateAgents ?? [];
  const groups = preview?.createGroups ?? [];
  const updateGroups = preview?.updateGroups ?? [];
  const deleteAgents = preview?.deleteAgents ?? [];
  const deleteGroups = preview?.deleteGroups ?? [];
  const [aCount, uaCount, gCount, uCount, daCount, dgCount] = [
    agents.length,
    updateAgents.length,
    groups.length,
    updateGroups.length,
    deleteAgents.length,
    deleteGroups.length,
  ];
  const hasDeletes = daCount > 0 || dgCount > 0;
  const hasNonDeletes = aCount > 0 || uaCount > 0 || gCount > 0 || uCount > 0;
  const countPill = buildPlanCountPills({ aCount, uaCount, gCount, uCount, daCount, dgCount }, pick);

  const handleTrigger = (allow: boolean) => {
    if (submittingDecision !== null) return;
    setSubmittingDecision(allow ? 'approve' : 'reject');
    onAnswer(allow);
  };

  const approveIdleLabel = hasDeletes
    ? hasNonDeletes
      ? pick('批准并执行变更', 'Approve & Apply')
      : pick('确认删除', 'Confirm Delete')
    : aCount === 0 && gCount === 0 && uCount > 0
      ? pick('批准并调整', 'Approve & Update')
      : pick('批准并创建', 'Approve & Create');
  const approveBusyLabel =
    hasDeletes || (aCount === 0 && gCount === 0 && uCount > 0) ? pick('执行中…', 'Applying…') : pick('创建中…', 'Creating…');

  return (
    <div
      data-testid="approval-card-admin-plan"
      data-pending-approval-card="true"
      className={`w-full max-w-[min(640px,94%)] space-y-3 rounded-2xl border bg-[var(--surface-solid)] px-4 py-3.5 shadow-md ${
        hasDeletes ? 'border-rose-500/45' : 'border-amber-500/40'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className={`flex min-w-0 items-center gap-1.5 text-xs font-semibold ${
            hasDeletes ? 'text-rose-700 dark:text-rose-300' : 'text-amber-800 dark:text-amber-300'
          }`}
        >
          {hasDeletes ? <AlertTriangle size={14} className="shrink-0" /> : <ShieldCheck size={14} className="shrink-0" />}
          <span className="truncate">
            {hasDeletes
              ? pick('需要你确认 · 含删除操作，请核对后批准', 'Approval needed · Includes destructive deletion')
              : isSimple
                ? pick('需要你确认 · 团队组建方案', 'Approval needed · Team Setup Plan')
                : pick('需要你确认 · 平台编排计划', 'Approval needed · Platform Plan')}
          </span>
        </div>
        {countPill && (
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              hasDeletes
                ? 'bg-rose-500/12 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200'
                : 'bg-amber-500/12 text-amber-800 dark:bg-amber-500/18 dark:text-amber-200'
            }`}
          >
            {countPill}
          </span>
        )}
      </div>

      {summaryText && <p className="break-words text-[13px] font-medium leading-relaxed text-[var(--ink)]">{summaryText}</p>}

      <PlatformAdminPlanPreviewSections
        agents={agents}
        updateAgents={updateAgents}
        groups={groups}
        updateGroups={updateGroups}
        isSimple={isSimple}
        pick={pick}
      />

      {hasDeletes && (
        <div data-testid="admin-plan-delete-warning" className="space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/[0.07] p-3 dark:border-rose-500/30 dark:bg-rose-500/12">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-rose-800 dark:text-rose-200">
            <AlertTriangle size={13.5} className="shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              {daCount > 0 && dgCount > 0
                ? pick(`待删除员工（${daCount}）与群组（${dgCount}）· 请核对所属空间与历史记录`, `Pending Deletion · ${daCount} employees, ${dgCount} groups`)
                : daCount > 0
                  ? pick(`待删除员工（${daCount} 位）· 请核对所属空间与历史记录`, `Delete Employees (${daCount}) · Verify workspace & history`)
                  : pick(`待删除群组（${dgCount} 个）· 请核对所属空间与历史记录`, `Delete Groups (${dgCount}) · Verify workspace & history`)}
            </span>
          </div>
          <DeleteTargetList kind="agent" items={deleteAgents} showSubheading={daCount > 0 && dgCount > 0} pick={pick} />
          <DeleteTargetList kind="group" items={deleteGroups} showSubheading={daCount > 0 && dgCount > 0} pick={pick} />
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
          <span>{submittingDecision === 'reject' ? pick('取消中…', 'Declining…') : pick('暂不执行', 'Decline')}</span>
        </button>
        <button
          type="button"
          data-testid="admin-plan-approve-btn"
          disabled={submittingDecision !== null}
          data-submitting={submittingDecision === 'approve' ? 'true' : undefined}
          aria-busy={submittingDecision === 'approve' ? 'true' : undefined}
          onClick={() => handleTrigger(true)}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-4.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-55 sm:h-9 sm:min-h-0 ${
            hasDeletes ? 'bg-[#d92d20] dark:bg-[#dc2626]' : 'bg-[var(--accent)] dark:bg-[#0068d6]'
          }`}
        >
          {submittingDecision === 'approve' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} strokeWidth={2.8} />}
          <span>{submittingDecision === 'approve' ? approveBusyLabel : approveIdleLabel}</span>
        </button>
      </div>
    </div>
  );
}
