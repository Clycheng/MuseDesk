import { ArrowRight, Trash2, Users } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import type { AdminPlanDeleteTargetPreview, AdminPlanPreview, AdminPlanUpdateGroupPreview } from '@/types/musedesk';
import { formatPermissionModeLabel, formatWorkspaceLabel } from './platformAdminCardHelpers';

export function DeleteTargetList({ kind, items, showSubheading, pick }: {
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

export function PlatformAdminPlanPreviewSections({ agents, updateAgents, groups, updateGroups, isSimple, pick }: {
  agents: NonNullable<AdminPlanPreview['createAgents']>;
  updateAgents: NonNullable<AdminPlanPreview['updateAgents']>;
  groups: NonNullable<AdminPlanPreview['createGroups']>;
  updateGroups: AdminPlanUpdateGroupPreview[];
  isSimple: boolean;
  pick: (zh: string, en: string) => string;
}) {
  return (
    <>
      {agents.length > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`拟新建员工（${agents.length} 位）`, `New Employees (${agents.length})`)}</div>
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

      {updateAgents.length > 0 && (
        <div data-testid="admin-plan-update-agents" className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3">
          <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">{pick(`拟更新员工信息（${updateAgents.length} 位）`, `Update Employees (${updateAgents.length})`)}</div>
          {updateAgents.map((ua, idx) => (
            <div key={`${ua.agentId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-solid)] px-3 py-2 text-xs ring-1 ring-amber-500/20">
              <span className="truncate font-semibold text-[var(--ink)]">{ua.newName && ua.newName !== ua.currentName ? `${ua.currentName} → ${ua.newName}` : ua.currentName}</span>
              {ua.newRole && <span className="truncate text-[11px] text-[var(--ink-2)]">{ua.currentRole ? `${ua.currentRole} → ${ua.newRole}` : ua.newRole}</span>}
            </div>
          ))}
        </div>
      )}

      {groups.length > 0 && (
        <div className="space-y-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick(`拟新建群聊（${groups.length} 个）`, `New Groups (${groups.length})`)}</div>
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
                      <span key={`${mem.name}-${mIdx}`} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${mem.isNew ? 'bg-[var(--accent-soft)] text-[#005ec2] dark:text-[#60a5fa]' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>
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
                    <div className="text-[11px] text-[var(--ink-3)]">{grp.gateMode === 'auto' ? pick('自动流转', 'Auto handoff') : pick('关键节点需你拍板', 'Pause at each step')}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {updateGroups.length > 0 && (
        <div data-testid="admin-plan-update-groups" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 dark:border-amber-400/25 dark:bg-amber-500/10">
          <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">{pick(`拟调整群成员/组长（${updateGroups.length} 个）`, `Update Group Members / Lead (${updateGroups.length})`)}</div>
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
                        <span key={`add-${name}-${mIdx}`} className="inline-flex items-center rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">+ {name}</span>
                      ))}
                      {removed.map((name, mIdx) => (
                        <span key={`rm-${name}-${mIdx}`} className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/25 dark:text-amber-200">- {name}</span>
                      ))}
                      {leadLabel && <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)]">{pick(`组长 → ${leadLabel}`, `Lead → ${leadLabel}`)}</span>}
                    </div>
                  )}
                  {grp.summary && <div className="text-[11px] text-[var(--ink-2)]">{grp.summary}</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
