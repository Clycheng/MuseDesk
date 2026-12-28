import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, ArrowUpRight, Check, CheckCircle2, Loader2, MinusCircle, ShieldCheck, Trash2, Users } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type {
  AdminPlanDeleteTargetPreview,
  AdminPlanPreview,
  AdminPlanUpdateGroupPreview,
  AdminReceipt,
  ApprovalRequest,
  Thread,
} from '@/types/musedesk';

export type { AdminPlanDeleteTargetPreview, AdminPlanUpdateGroupPreview };
export type AdminPlanPreviewExtended = AdminPlanPreview;
export type PlatformAdminPlanApproval = ApprovalRequest;

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;
const pl = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;

function formatPermissionModeLabel(mode: string | undefined, pick: (zh: string, en: string) => string): string {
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
  return isGeneral || !clean || clean === '通用空间' || clean === '__general__' ? pick('通用空间', 'General') : clean;
}

function buildPlanCountPills(
  c: { aCount: number; uaCount: number; gCount: number; uCount: number; daCount: number; dgCount: number },
  pick: (zh: string, en: string) => string,
): string {
  const zh: string[] = [];
  const en: string[] = [];
  if (c.aCount > 0 && c.gCount > 0) {
    zh.push(`新建 ${c.aCount} 位员工 · ${c.gCount} 个群`);
    en.push(`${pl(c.aCount, 'employee', 'employees')} · ${pl(c.gCount, 'group', 'groups')}`);
  } else if (c.aCount > 0) {
    zh.push(`新建 ${c.aCount} 位员工`);
    en.push(pl(c.aCount, 'employee', 'employees'));
  } else if (c.gCount > 0) {
    zh.push(`新建 ${c.gCount} 个群`);
    en.push(pl(c.gCount, 'group', 'groups'));
  }
  if (c.uaCount > 0) {
    zh.push(`更新 ${c.uaCount} 位员工`);
    en.push(`update ${pl(c.uaCount, 'employee', 'employees')}`);
  }
  if (c.uCount > 0) {
    zh.push(`调整 ${c.uCount} 个群`);
    en.push(`update ${pl(c.uCount, 'group', 'groups')}`);
  }
  if (c.daCount > 0) {
    zh.push(`删除 ${c.daCount} 位员工`);
    en.push(`delete ${pl(c.daCount, 'employee', 'employees')}`);
  }
  if (c.dgCount > 0) {
    zh.push(`删除 ${c.dgCount} 个群`);
    en.push(`delete ${pl(c.dgCount, 'group', 'groups')}`);
  }
  return pick(zh.join(' · '), en.join(' · '));
}

function DeleteTargetList({
  kind,
  items,
  showSubheading,
  pick,
}: {
  kind: 'agent' | 'group';
  items: AdminPlanDeleteTargetPreview[];
  showSubheading: boolean;
  pick: (zh: string, en: string) => string;
}) {
  if (items.length === 0) return null;
  return (
    <div data-testid={kind === 'agent' ? 'admin-plan-delete-agents' : 'admin-plan-delete-groups'} className="space-y-1.5">
      {showSubheading && (
        <div className="text-[11px] font-semibold text-rose-800 dark:text-rose-200">
          {kind === 'agent'
            ? pick(`待删除员工（${items.length} 位）`, `Employees to Delete (${items.length})`)
            : pick(`待删除群组（${items.length} 个）`, `Groups to Delete (${items.length})`)}
        </div>
      )}
      {items.map((item, idx) => {
        const wsLabel = formatWorkspaceLabel(item.workspaceLabel || item.workspaceName || item.workspaceId, item.isGeneralWorkspace, pick);
        const msgCount = item.messageCount ?? 0;
        const memCount = item.memoryCount ?? 0;
        const windowHint = item.withinFreeWindow
          ? pick('30 分钟内新建', 'Created ≤30m ago')
          : typeof item.ageMinutes === 'number'
            ? pick(`已创建 ${item.ageMinutes} 分钟`, `${item.ageMinutes}m old`)
            : '';
        return (
          <div
            key={`${item.id || item.name}-${idx}`}
            data-testid={kind === 'agent' ? 'admin-plan-delete-agent-item' : 'admin-plan-delete-group-item'}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-rose-500/20 dark:ring-rose-400/20"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {kind === 'group' ? (
                <Users size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />
              ) : (
                <Trash2 size={12.5} className="shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <span className="truncate text-xs font-semibold text-[var(--ink)]">{item.name}</span>
              {item.role && <span className="truncate text-[11px] text-[var(--ink-2)]">· {item.role}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
              <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">{wsLabel}</span>
              <span className="rounded-full bg-rose-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
                {pick(`${msgCount} 条消息`, `${msgCount} msgs`)}
              </span>
              <span className="rounded-full bg-rose-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
                {pick(`${memCount} 条记忆`, `${memCount} memories`)}
              </span>
              {windowHint && <span className="text-[10.5px] text-[var(--ink-3)]">{windowHint}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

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
        {approved ? <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" /> : <MinusCircle size={14} className="shrink-0 text-[var(--ink-3)]" />}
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
    agents.length, updateAgents.length, groups.length, updateGroups.length, deleteAgents.length, deleteGroups.length,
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
        <div className={`flex min-w-0 items-center gap-1.5 text-xs font-semibold ${hasDeletes ? 'text-rose-700 dark:text-rose-300' : 'text-amber-800 dark:text-amber-300'}`}>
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
              hasDeletes ? 'bg-rose-500/12 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200' : 'bg-amber-500/12 text-amber-800 dark:bg-amber-500/18 dark:text-amber-200'
            }`}
          >
            {countPill}
          </span>
        )}
      </div>

      {summaryText && <p className="break-words text-[13px] font-medium leading-relaxed text-[var(--ink)]">{summaryText}</p>}

      {aCount > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`拟新建员工（${aCount} 位）`, `New Employees (${aCount})`)}</div>
          <div className="space-y-2">
            {agents.map((ag, idx) => {
              const wsLabel = formatWorkspaceLabel(ag.workspaceName, ag.isGeneralWorkspace, pick);
              const engineLabel = (ag.engineDisplayName || ag.engine || '').trim();
              return (
                <div key={`${ag.name}-${idx}`} className="flex items-start gap-2.5 rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-black/5 dark:ring-white/8">
                  <span className="mt-0.5 shrink-0">
                    <AgentAvatar name={ag.name} rawId={ag.name} grad={typeof ag.grad === 'number' ? ag.grad : undefined} size={26} />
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
                          <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">{engineLabel}</span>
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
                          <span key={`${skName}-${sIdx}`} className="inline-flex items-center rounded-full bg-[#eef2ff] px-2 py-0.5 text-[10.5px] font-medium text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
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

      {uaCount > 0 && (
        <div data-testid="admin-plan-update-agents" className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3">
          <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">{pick(`拟更新员工信息（${uaCount} 位）`, `Update Employees (${uaCount})`)}</div>
          {updateAgents.map((ua, idx) => (
            <div key={`${ua.agentId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2 text-xs ring-1 ring-amber-500/20">
              <span className="truncate font-semibold text-[var(--ink)]">{ua.newName && ua.newName !== ua.currentName ? `${ua.currentName} → ${ua.newName}` : ua.currentName}</span>
              {ua.newRole && <span className="truncate text-[11px] text-[var(--ink-2)]">{ua.currentRole ? `${ua.currentRole} → ${ua.newRole}` : ua.newRole}</span>}
            </div>
          ))}
        </div>
      )}

      {gCount > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`拟新建群聊（${gCount} 个）`, `New Groups (${gCount})`)}</div>
          <div className="space-y-2">
            {groups.map((grp, idx) => (
              <div key={`${grp.name}-${idx}`} className="space-y-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2.5 ring-1 ring-black/5 dark:ring-white/8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Users size={13} className="shrink-0 text-[var(--ink-2)]" />
                    <span className="truncate text-xs font-semibold text-[var(--ink)]">{grp.name}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${grp.hasWorkflow ? 'bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>
                      {grp.hasWorkflow ? pick('自动化项目群', 'Automated Group') : pick('普通群', 'Group')}
                    </span>
                  </div>
                  {grp.workspaceName && <span className="shrink-0 text-[11px] text-[var(--ink-3)]">{formatWorkspaceLabel(grp.workspaceName, grp.isGeneralWorkspace, pick)}</span>}
                </div>
                {grp.members && grp.members.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {grp.members.map((mem, mIdx) => (
                      <span
                        key={`${mem.name}-${mIdx}`}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${mem.isNew ? 'bg-[var(--accent-soft)] text-[#005ec2] dark:text-[#60a5fa]' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}
                      >
                        <span>{mem.name}</span>
                        <span className="text-[10px] opacity-80">· {mem.isNew ? pick('新建', 'New') : pick('已有', 'Existing')}</span>
                        {mem.isLead && <span className="rounded-full bg-black/8 px-1.5 py-0 text-[9.5px] font-semibold dark:bg-white/12">{pick('组长', 'Lead')}</span>}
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
                            {st.isReviewStep && <span className="rounded bg-amber-500/18 px-1 text-[9.5px] font-semibold text-amber-800 dark:text-amber-300">{pick('质检', 'Review')}</span>}
                          </span>
                          {sIdx < grp.steps!.length - 1 && <ArrowRight size={11} className="shrink-0 text-[var(--ink-3)]" />}
                        </span>
                      ))}
                    </div>
                    <div className="text-[11px] text-[var(--ink-3)]">
                      {grp.gateMode === 'auto' ? pick('自动流转', 'Auto handoff') : pick('关键节点需你拍板', 'Pause at each step')}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {uCount > 0 && (
        <div data-testid="admin-plan-update-groups" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 dark:border-amber-400/25 dark:bg-amber-500/10">
          <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
            {pick(`拟调整群成员/组长（${uCount} 个）`, `Update Group Members / Lead (${uCount})`)}
          </div>
          <div className="space-y-2">
            {updateGroups.map((grp, idx) => {
              const added = grp.addMemberNames ?? grp.addMembers ?? [];
              const removed = grp.removeMemberNames ?? grp.removeMembers ?? [];
              const leadLabel = (grp.leadAgentName || grp.leadAgentId || '').trim();
              const wsLabel = formatWorkspaceLabel(grp.workspaceLabel || grp.workspaceName || grp.workspaceId, grp.isGeneralWorkspace, pick);
              return (
                <div key={`${grp.groupId || grp.id || grp.name}-${idx}`} data-testid="admin-plan-update-group-item" className="space-y-1.5 rounded-xl bg-[var(--surface-solid)] px-3 py-2 ring-1 ring-amber-500/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Users size={13} className="shrink-0 text-amber-700 dark:text-amber-300" />
                      <span className="truncate text-xs font-semibold text-[var(--ink)]">{grp.name}</span>
                    </div>
                    <span className="shrink-0 text-[11px] text-[var(--ink-3)]">{wsLabel}</span>
                  </div>
                  {(added.length > 0 || removed.length > 0 || leadLabel) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {added.map((name, mIdx) => (
                        <span key={`add-${name}-${mIdx}`} className="inline-flex items-center rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
                          + {name}
                        </span>
                      ))}
                      {removed.map((name, mIdx) => (
                        <span key={`rm-${name}-${mIdx}`} className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/25 dark:text-amber-200">
                          - {name}
                        </span>
                      ))}
                      {leadLabel && (
                        <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                          {pick(`组长 → ${leadLabel}`, `Lead → ${leadLabel}`)}
                        </span>
                      )}
                    </div>
                  )}
                  {grp.summary && <div className="text-[11px] text-[var(--ink-2)]">{grp.summary}</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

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
        isPartial ? 'border-amber-500/35 bg-[#fffbeb] dark:border-amber-500/25 dark:bg-[#2a2112]' : 'border-emerald-500/28 bg-emerald-500/[0.06] dark:border-emerald-400/25 dark:bg-emerald-500/10'
      }`}
    >
      <div className="px-3.5 py-2.5">
        <div className={`flex items-center gap-1.5 text-xs font-semibold ${isPartial ? 'text-[#92400e] dark:text-[#fcd34d]' : 'text-emerald-800 dark:text-emerald-300'}`}>
          {isPartial ? <AlertTriangle size={13.5} className="shrink-0" /> : <CheckCircle2 size={13.5} className="shrink-0" />}
          <span className="min-w-0 flex-1 truncate">
            {isPartial ? pick('部分已完成 · 部分创建未能完成', 'Partially completed · Some items failed') : appliedHeader}
          </span>
        </div>
        {isPartial && displayError && <p className="mt-1 break-words text-[11.5px] leading-relaxed text-[#92400e]/90 dark:text-[#fcd34d]/90">{displayError}</p>}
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
