import { useState } from 'react';
import { Check, Loader2, ShieldAlert, Trash2, Users, UserPlus, X } from 'lucide-react';
import { parseDraftPayloadPreview } from './draftPlanPreview';
import { useT } from '@/lib/i18n';
import type { DraftActionBusyState } from '@/stores/slices/wsDispatchDrafts';
import type { DraftPlanItem } from '@/types/musedesk';

export function DraftPlanApprovalCard({
  draft,
  busyState,
  hostOffline,
  onApprove,
  onReject,
}: {
  draft: DraftPlanItem;
  busyState?: DraftActionBusyState;
  hostOffline: boolean;
  onApprove: (draftId: string, ownerNote?: string) => void;
  onReject: (draftId: string, ownerNote?: string) => void;
}) {
  const { pick } = useT();
  const [ownerNote, setOwnerNote] = useState('');
  const preview = parseDraftPayloadPreview(draft);
  const disabled = hostOffline || Boolean(busyState);

  return (
    <div
      data-testid="draft-plan-approval-card"
      data-draft-id={draft.id}
      className="my-2 w-full max-w-[680px] rounded-2xl border border-amber-500/35 bg-[var(--surface-2)] p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <ShieldAlert size={14} />
          </span>
          <span className="text-[13.5px] font-semibold text-[var(--ink)]">
            {pick('待批准方案草案', 'Pending Plan Draft')}
          </span>
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            {pick('需你确认生效', 'Approval Required')}
          </span>
        </div>
        <span className="font-mono text-[11px] text-[var(--ink-3)]">{draft.id}</span>
      </div>

      <p className="mt-2.5 text-[13.5px] leading-relaxed font-medium text-[var(--ink)]">
        {preview.summary}
      </p>

      {(preview.groups.length > 0 || preview.agents.length > 0) && (
        <div className="mt-3 space-y-1.5 rounded-xl bg-[var(--surface)]/80 p-3 text-[12.5px] text-[var(--ink-2)]">
          {preview.groups.map((g) => (
            <div key={`grp_${g.name}`} className="flex items-center gap-2">
              <Users size={13} className="shrink-0 text-[var(--accent)]" />
              <span className="font-medium text-[var(--ink)]">
                {pick('新建群组', 'New group')}: {g.name}
              </span>
              {g.memberCount > 0 && (
                <span className="text-[var(--ink-3)]">
                  · {g.memberCount} {pick('名成员', 'members')}
                </span>
              )}
              {g.workflowStepCount > 0 && (
                <span className="text-[var(--ink-3)]">
                  · {g.workflowStepCount} {pick('步流水线', 'steps')}
                </span>
              )}
            </div>
          ))}
          {preview.agents.map((a) => (
            <div key={`ag_${a.name}_${a.role || ''}`} className="flex items-center gap-2">
              <UserPlus size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="font-medium text-[var(--ink)]">
                {pick('新建员工', 'New agent')}: {a.name}
              </span>
              {a.role && <span className="text-[var(--ink-3)]">({a.role})</span>}
              {a.engine && <span className="font-mono text-[11px] text-[var(--ink-3)]">{a.engine}</span>}
            </div>
          ))}
        </div>
      )}

      {preview.updateGroups.length > 0 && (
        <div
          data-testid="draft-plan-update-groups"
          className="mt-3 space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-[12px] text-amber-800 dark:text-amber-200"
        >
          <div className="font-semibold">
            {pick(`调整已有群组（${preview.updateGroups.length} 个）`, `Update Existing Groups (${preview.updateGroups.length})`)}
          </div>
          {preview.updateGroups.map((u) => (
            <div key={`upd_${u.groupId}`} className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="font-mono text-[11px] text-[var(--ink)]">{u.groupId}</span>
              {u.addCount > 0 && <span>+{u.addCount}</span>}
              {u.removeCount > 0 && <span>-{u.removeCount}</span>}
              {u.leadAgentId && <span>{pick(`新组长 ${u.leadAgentId}`, `Lead ${u.leadAgentId}`)}</span>}
            </div>
          ))}
        </div>
      )}

      {(preview.deleteAgents.length > 0 || preview.deleteGroups.length > 0) && (
        <div
          data-testid="draft-plan-delete-warning"
          className="mt-3 space-y-1.5 rounded-xl border border-rose-500/35 bg-rose-500/[0.08] p-3 text-[12px] text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <Trash2 size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              {pick(
                `待删除对象（${preview.deleteAgents.length} 员工 / ${preview.deleteGroups.length} 群组）`,
                `Pending Deletion (${preview.deleteAgents.length} agents / ${preview.deleteGroups.length} groups)`,
              )}
            </span>
          </div>
          {[...preview.deleteAgents, ...preview.deleteGroups].map((item) => (
            <div key={`del_${item.id || item.name}`} className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <span className="font-medium text-[var(--ink)]">{item.name}</span>
              {item.workspaceLabel && <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px]">{item.workspaceLabel}</span>}
              {typeof item.messageCount === 'number' && (
                <span>{pick(`${item.messageCount} 条消息`, `${item.messageCount} msgs`)}</span>
              )}
              {typeof item.memoryCount === 'number' && (
                <span>{pick(`${item.memoryCount} 条记忆`, `${item.memoryCount} memories`)}</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mt-3">
        <input
          type="text"
          value={ownerNote}
          onChange={(e) => setOwnerNote(e.target.value)}
          disabled={disabled}
          maxLength={500}
          placeholder={pick('可选：补充一句批准或驳回备注…', 'Optional note for approval or rejection…')}
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onReject(draft.id, ownerNote)}
          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 text-[12.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {busyState === 'rejecting' ? <Loader2 size={13} className="animate-spin" /> : <X size={13} />}
          <span>{busyState === 'rejecting' ? pick('驳回中…', 'Rejecting…') : pick('驳回草案', 'Reject')}</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onApprove(draft.id, ownerNote)}
          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white shadow-xs transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {busyState === 'approving' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
          <span>
            {busyState === 'approving'
              ? pick('执行中…', 'Applying…')
              : pick('批准并执行', 'Approve & Apply')}
          </span>
        </button>
      </div>
    </div>
  );
}
