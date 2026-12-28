import { useState } from 'react';
import { Check, Loader2, ShieldAlert, Trash2, Users, UserPlus, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { DraftActionBusyState } from '@/stores/slices/wsDispatchDrafts';
import type { DraftPlanItem } from '@/types/musedesk';

interface ParsedDraftAgent {
  name: string;
  role?: string;
  engine?: string;
}

interface ParsedDraftGroup {
  name: string;
  memberCount: number;
  workflowStepCount: number;
}

interface ParsedDraftDeleteItem {
  id: string;
  name: string;
  workspaceLabel?: string;
  messageCount?: number;
  memoryCount?: number;
}

interface ParsedDraftUpdateGroup {
  groupId: string;
  addCount: number;
  removeCount: number;
  leadAgentId?: string;
}

interface ParsedDraftPreview {
  summary: string;
  agents: ParsedDraftAgent[];
  groups: ParsedDraftGroup[];
  updateGroups: ParsedDraftUpdateGroup[];
  deleteAgents: ParsedDraftDeleteItem[];
  deleteGroups: ParsedDraftDeleteItem[];
}

function parseDraftUpdateGroups(raw: unknown): ParsedDraftUpdateGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      groupId: String(item.groupId || item.id || '').trim() || '未知群组',
      addCount: Array.isArray(item.addAgentIds) ? item.addAgentIds.length : 0,
      removeCount: Array.isArray(item.removeAgentIds) ? item.removeAgentIds.length : 0,
      leadAgentId: typeof item.leadAgentId === 'string' && item.leadAgentId.trim() ? item.leadAgentId.trim() : undefined,
    }));
}

function parseDraftDeleteList(raw: unknown): ParsedDraftDeleteItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: String(item.id || '').trim(),
      name: String(item.name || item.id || '').trim() || '未命名对象',
      workspaceLabel: typeof item.workspaceLabel === 'string' && item.workspaceLabel.trim() ? item.workspaceLabel.trim() : undefined,
      messageCount: typeof item.messageCount === 'number' ? item.messageCount : undefined,
      memoryCount: typeof item.memoryCount === 'number' ? item.memoryCount : undefined,
    }));
}

function parseDraftPayloadPreview(draft: DraftPlanItem): ParsedDraftPreview {
  const fallback: ParsedDraftPreview = {
    summary: draft.title || '待批准方案草案',
    agents: [],
    groups: [],
    updateGroups: [],
    deleteAgents: [],
    deleteGroups: [],
  };
  if (!draft.payloadJson) return fallback;
  try {
    const obj = JSON.parse(draft.payloadJson) as Record<string, unknown>;
    const rawAgents = Array.isArray(obj.createAgents) ? obj.createAgents : [];
    const rawGroups = Array.isArray(obj.createGroups) ? obj.createGroups : [];
    const agents: ParsedDraftAgent[] = rawAgents
      .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
      .map((a) => ({
        name: String(a.name || '').trim() || '未命名员工',
        role: typeof a.role === 'string' && a.role.trim() ? a.role.trim() : undefined,
        engine: typeof a.engine === 'string' && a.engine.trim() ? a.engine.trim() : undefined,
      }));
    const groups: ParsedDraftGroup[] = rawGroups
      .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object'))
      .map((g) => {
        const refs = Array.isArray(g.memberRefs) ? g.memberRefs.length : 0;
        const existing = Array.isArray(g.existingAgentIds) ? g.existingAgentIds.length : 0;
        const members = Array.isArray(g.members) ? g.members.length : 0;
        const wf = g.workflow && typeof g.workflow === 'object' ? (g.workflow as Record<string, unknown>) : null;
        const steps = wf && Array.isArray(wf.steps) ? wf.steps.length : 0;
        return {
          name: String(g.name || '').trim() || '未命名群组',
          memberCount: Math.max(refs + existing, members),
          workflowStepCount: steps,
        };
      });
    const updateGroups = parseDraftUpdateGroups(obj.updateGroups);
    const deleteAgents = parseDraftDeleteList(obj.deleteAgents);
    const deleteGroups = parseDraftDeleteList(obj.deleteGroups);
    const summary = String(obj.summary || obj.title || draft.title || '').trim() || fallback.summary;
    return { summary, agents, groups, updateGroups, deleteAgents, deleteGroups };
  } catch {
    return fallback;
  }
}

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
