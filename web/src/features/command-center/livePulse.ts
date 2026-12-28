import { GENERAL_WORKSPACE_ID, matchesSelectedWorkspace } from '@/features/sidebar/workspaceScope';
import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { Agent, DraftPlanItem, RuntimeRecoveryCard, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface LiveWorkingAgent {
  agentId: string;
  agentName: string;
  role?: string;
  threadId: string;
  threadName: string;
  threadType: 'dm' | 'group';
  stepLabel: string;
  stepLabelEn: string;
}

export interface LiveHandoffEdge {
  id: string;
  threadId: string;
  threadName: string;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string;
  toAgentName: string;
  kind: 'workflow' | 'group_relay';
  label?: string;
}

export type ProposalKind = 'draft_plan' | 'permission_approval' | 'awaiting_approval' | 'stalled' | 'relay_paused';

export interface CeoProposalItem {
  id: string;
  kind: ProposalKind;
  priority: number;
  title: string;
  summary: string;
  threadId: string;
  threadName: string;
  workspaceId?: string;
  workspaceName?: string;
  createdAt: number;
  statusLabelZh: string;
  statusLabelEn: string;
  tone: 'amber' | 'rose';
  hasDestructiveDelete?: boolean;
  deleteCount?: number;
  draft?: DraftPlanItem;
}

export interface LivePulseInput {
  threads: Thread[];
  agents: Agent[];
  pendingDrafts: DraftPlanItem[];
  activeWorkspaceId?: string;
  workspaces?: WorkspaceInfo[];
  runtimeRecoveryByThread?: Record<string, RuntimeRecoveryCard | null>;
  hostId?: string;
  locale?: 'zh-CN' | 'en-US';
}

export interface LivePulseSummary {
  workingAgents: LiveWorkingAgent[];
  handoffEdges: LiveHandoffEdge[];
  proposalItems: CeoProposalItem[];
  headlineStatus: string;
  headlineStatusZh: string;
  headlineStatusEn: string;
  hasUrgentDecision: boolean;
}

const clip = (s: string, max = 48) => {
  const c = s.replace(/\s+/g, ' ').trim();
  return c.length <= max ? c : `${c.slice(0, max - 1)}…`;
};
const isGeneralWs = (id: string) => id === GENERAL_WORKSPACE_ID || id === 'ws_general' || id === 'ws_shared';

function matchesScope(sel: string | undefined, workspaces: WorkspaceInfo[] | undefined, wsPath?: string, wsId?: string): boolean {
  const cleanSel = (sel || 'all').trim();
  if (!cleanSel || cleanSel === 'all') return true;
  if (workspaces && workspaces.length > 0) return matchesSelectedWorkspace(cleanSel, workspaces, wsPath, wsId);
  const cleanId = (wsId || '').trim();
  return isGeneralWs(cleanSel) ? !cleanId || isGeneralWs(cleanId) : cleanId === cleanSel;
}

function resolveWsLabel(wsId: string | undefined, workspaces: WorkspaceInfo[] | undefined): string {
  const clean = (wsId || '').trim();
  return !clean ? '' : workspaces?.find((w) => w.id === clean)?.name || (isGeneralWs(clean) ? '通用空间' : clean);
}

function extractDraftMeta(draft: DraftPlanItem): { summary: string; deleteCount: number } {
  let summary = clip(draft.title || '待批准方案草案', 84);
  let deleteCount = 0;
  if (draft.payloadJson) {
    try {
      const obj = JSON.parse(draft.payloadJson) as Record<string, unknown>;
      const txt = String(obj.summary || obj.title || '').trim();
      if (txt) summary = clip(txt, 84);
      const countArr = (v: unknown) => (Array.isArray(v) ? v.length : 0);
      const agDel = Math.max(countArr(obj.deleteAgents), countArr(obj.deleteAgentIds));
      const grpDel = Math.max(countArr(obj.deleteGroups), countArr(obj.deleteGroupIds));
      deleteCount = agDel + grpDel;
    } catch { /* fallback to draft.title */ }
  }
  return { summary, deleteCount };
}

function extractStepLabel(thread: Thread, ids: Set<string>): string | null {
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    const m = thread.messages[i];
    if (!m.streaming || (!ids.has(m.from) && !(thread.type === 'dm' && m.from !== 'user' && m.from !== 'system'))) continue;
    if (m.workLog?.length) {
      const e = [...m.workLog].reverse().find((w) => w.status === 'running') ?? m.workLog[m.workLog.length - 1];
      if ((e.summary || e.name || '').trim()) return clip(e.summary || e.name, 42);
    }
    if (m.steps?.trim()) {
      const lines = m.steps.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 0) return clip(lines[lines.length - 1], 42);
    }
  }
  const step = thread.workflow?.status === 'running' ? thread.workflow.steps.find((s) => s.status === 'running' && ids.has(s.agentId)) : undefined;
  return step?.title ? clip(step.title, 42) : null;
}

function latestTs(t: Thread): number {
  for (let i = t.messages.length - 1; i >= 0; i -= 1) {
    if (typeof t.messages[i].ts === 'number' && (t.messages[i].ts ?? 0) > 0) return t.messages[i].ts as number;
  }
  return t.workflow?.updatedAt ?? t.relayCheckpoint?.pausedAt ?? 0;
}

export function deriveLivePulseSummary({
  threads, agents, pendingDrafts, activeWorkspaceId, workspaces, runtimeRecoveryByThread, hostId, locale,
}: LivePulseInput): LivePulseSummary {
  const hostAgents = hostId ? agents.filter((a) => a.hostId === hostId) : agents;
  const agentMap = new Map<string, Agent>();
  for (const a of hostAgents) { agentMap.set(a.id, a); if (a.rawId) agentMap.set(a.rawId, a); }
  const nameOf = (id: string) => agentMap.get(id)?.name || (id.includes(':') ? id.slice(id.indexOf(':') + 1) : id);
  const titleOf = (t: Thread) => (t.type === 'group' ? t.name || '项目群' : agentMap.get(t.agentId)?.name || t.name || '对话');
  const hostThreads = hostId ? threads.filter((t) => t.hostId === hostId) : threads;
  const scopedThreads = hostThreads.filter((t) => matchesScope(activeWorkspaceId, workspaces, t.workspace, t.workspaceId));

  const workingAgents: LiveWorkingAgent[] = [];
  const seenWork = new Set<string>();
  const seenAgents = new Set<string>();
  for (const t of scopedThreads) {
    const activeIds = new Set<string>(t.typing || []);
    for (const m of t.messages) if (m.streaming && m.from !== 'user' && m.from !== 'system' && m.from !== 'relay') activeIds.add(m.from);
    for (const rawId of activeIds) {
      const ag = agentMap.get(rawId);
      const cid = ag?.id ?? rawId;
      if (seenWork.has(`${cid}::${t.id}`)) continue;
      seenWork.add(`${cid}::${t.id}`);
      seenAgents.add(cid);
      if (ag?.rawId) seenAgents.add(ag.rawId);
      const step = extractStepLabel(t, new Set<string>([rawId, cid, ...(ag?.rawId ? [ag.rawId] : [])]));
      workingAgents.push({
        agentId: cid, agentName: ag?.name || nameOf(rawId), role: ag?.role, threadId: t.id,
        threadName: titleOf(t), threadType: t.type, stepLabel: step ?? '处理中', stepLabelEn: step ?? 'Working',
      });
    }
  }
  for (const ag of hostAgents) {
    if (ag.status !== 'working' || seenAgents.has(ag.id) || (ag.rawId && seenAgents.has(ag.rawId))) continue;
    const th = scopedThreads.find((t) => t.type === 'dm' && (t.agentId === ag.id || t.agentId === ag.rawId)) ??
      scopedThreads.find((t) => t.members.includes(ag.id) || (ag.rawId ? t.members.includes(ag.rawId) : false));
    if (!th && !matchesScope(activeWorkspaceId, workspaces, ag.workspace)) continue;
    seenAgents.add(ag.id);
    workingAgents.push({
      agentId: ag.id, agentName: ag.name, role: ag.role, threadId: th?.id ?? '',
      threadName: th ? titleOf(th) : ag.name, threadType: th?.type ?? 'dm', stepLabel: '处理中', stepLabelEn: 'Working',
    });
  }

  const handoffEdges: LiveHandoffEdge[] = [];
  const seenEdges = new Set<string>();
  const addEdge = (e: LiveHandoffEdge) => {
    const key = `${e.threadId}:${e.fromAgentId}->${e.toAgentId}`;
    if (e.fromAgentId && e.toAgentId && e.fromAgentId !== e.toAgentId && !seenEdges.has(key)) { seenEdges.add(key); handoffEdges.push(e); }
  };
  for (const t of scopedThreads) {
    const wf = t.workflow;
    if (wf && (wf.status === 'running' || wf.status === 'waiting_approval')) {
      const idx = wf.steps.findIndex((s) => s.status === 'running' || s.status === 'waiting_approval');
      const curIdx = idx >= 0 ? idx : wf.currentStepIndex;
      const prev = curIdx > 0 ? [...wf.steps.slice(0, curIdx)].reverse().find((s) => s.status === 'done') : undefined;
      const cur = wf.steps[curIdx];
      if (prev && cur) {
        addEdge({
          id: `wf_${t.id}_${cur.stepId}`, threadId: t.id, threadName: titleOf(t),
          fromAgentId: agentMap.get(prev.agentId)?.id ?? prev.agentId, fromAgentName: nameOf(prev.agentId),
          toAgentId: agentMap.get(cur.agentId)?.id ?? cur.agentId, toAgentName: nameOf(cur.agentId), kind: 'workflow', label: cur.title,
        });
      }
    }
    if (t.type === 'group' && (t.typing?.length ?? 0) > 0) {
      for (const rawTo of t.typing) {
        const toAg = agentMap.get(rawTo);
        const toId = toAg?.id ?? rawTo;
        for (let i = t.messages.length - 1; i >= 0; i -= 1) {
          const m = t.messages[i];
          if (m.from === 'user' || m.from === 'system' || (m.streaming && (m.from === rawTo || m.from === toId || m.from === toAg?.rawId))) continue;
          const rawFrom = m.relayMeta?.fromAgentId || (m.from !== 'relay' ? m.from : '');
          const fromId = rawFrom ? (agentMap.get(rawFrom)?.id ?? rawFrom) : '';
          if (!fromId || fromId === toId) continue;
          addEdge({
            id: `relay_${t.id}_${fromId}_${toId}`, threadId: t.id, threadName: titleOf(t),
            fromAgentId: fromId, fromAgentName: m.relayMeta?.fromAgentName || nameOf(rawFrom),
            toAgentId: toId, toAgentName: toAg?.name || nameOf(rawTo), kind: 'group_relay', label: titleOf(t),
          });
          break;
        }
      }
    }
  }

  const proposalItems: CeoProposalItem[] = [];
  for (const d of pendingDrafts) {
    if (d.status !== 'pending' || (hostId && d.hostId && d.hostId !== hostId)) continue;
    const fullTid = d.sourceThreadId ? scopedThreadKey(d.hostId || hostId || '', d.sourceThreadId) : '';
    const src = hostThreads.find((t) => t.id === fullTid || (d.sourceThreadId && t.rawId === d.sourceThreadId));
    if (!matchesScope(activeWorkspaceId, workspaces, src?.workspace, d.workspaceId || src?.workspaceId)) continue;
    const meta = extractDraftMeta(d);
    const hasDelete = meta.deleteCount > 0;
    proposalItems.push({
      id: `draft:${d.id}`, kind: 'draft_plan', priority: 1, title: d.title || '待批准方案草案', summary: meta.summary,
      threadId: src?.id || fullTid, threadName: src ? titleOf(src) : '全局秘书', workspaceId: d.workspaceId || src?.workspaceId,
      workspaceName: resolveWsLabel(d.workspaceId || src?.workspaceId, workspaces), createdAt: d.createdAt || 0,
      statusLabelZh: hasDelete ? '含删除审批' : '方案草案', statusLabelEn: hasDelete ? 'Delete Approval' : 'Plan Draft',
      tone: hasDelete ? 'rose' : 'amber', hasDestructiveDelete: hasDelete, deleteCount: meta.deleteCount, draft: d,
    });
  }
  const addThreadProposal = (
    t: Thread, id: string, kind: ProposalKind, priority: number, summary: string, createdAt: number,
    statusLabelZh: string, statusLabelEn: string, tone: 'amber' | 'rose',
  ) => {
    const name = titleOf(t);
    proposalItems.push({
      id, kind, priority, title: name, summary: clip(summary, 72), threadId: t.id, threadName: name,
      workspaceId: t.workspaceId, workspaceName: resolveWsLabel(t.workspaceId, workspaces), createdAt, statusLabelZh, statusLabelEn, tone,
    });
  };
  for (const t of scopedThreads) {
    const ts = latestTs(t);
    const perm = [...t.messages].reverse().find((m) => m.approval && !m.approval.done);
    if (perm?.approval) {
      const desc = perm.approval.relayPreview?.summary || perm.approval.adminPlanPreview?.summary || perm.approval.cmd || '等待确认执行权限';
      addThreadProposal(t, `perm:${t.id}:${perm.id}`, 'permission_approval', 2, desc, perm.ts ?? ts, '权限审批', 'Permission', 'amber');
    }
    const rec = runtimeRecoveryByThread?.[t.id] ?? null;
    if (t.runStatus === 'awaiting_approval' || rec?.status === 'awaiting_approval' || t.workflow?.status === 'waiting_approval') {
      const step = t.workflow?.steps[t.workflow.currentStepIndex];
      const reason = rec?.pausedReason || t.runPausedReason || (step ? `阶段「${step.title}」已完成，等你拍板` : '关键节点等待你确认继续');
      addThreadProposal(t, `await:${t.id}`, 'awaiting_approval', 3, reason, t.workflow?.updatedAt ?? ts, '待拍板', 'Awaiting Approval', 'amber');
    } else if (t.runStatus === 'stalled' || rec?.status === 'stalled' || t.workflow?.status === 'blocked') {
      const reason = rec?.pausedReason || t.runPausedReason || t.workflow?.blockedReason || '任务已阻塞，等待你拍板恢复';
      addThreadProposal(t, `stall:${t.id}`, 'stalled', 4, reason, t.workflow?.updatedAt ?? ts, '已阻塞', 'Stalled', 'rose');
    } else if (t.relayCheckpoint?.status === 'paused') {
      addThreadProposal(t, `relay:${t.id}`, 'relay_paused', 5, `自动接力已跑 ${t.relayCheckpoint.executedTurns} 轮，等待确认是否继续`, t.relayCheckpoint.pausedAt || ts, '接力暂停', 'Relay Paused', 'rose');
    }
  }

  proposalItems.sort((a, b) => a.priority - b.priority || b.createdAt - a.createdAt);
  const [w, p] = [workingAgents.length, proposalItems.length];
  const headlineStatusZh = w > 0 && p > 0 ? `${w} 位员工协同中 · ${p} 项待拍板` : p > 0 ? `${p} 项待拍板` : w > 0 ? `${w} 位员工协同中` : '全部静默就绪';
  const headlineStatusEn = w > 0 && p > 0 ? `${w} active · ${p} awaiting decision` : p > 0 ? `${p} awaiting decision` : w > 0 ? `${w} active now` : 'All systems calm & ready';
  return {
    workingAgents, handoffEdges, proposalItems,
    headlineStatus: locale === 'en-US' ? headlineStatusEn : headlineStatusZh,
    headlineStatusZh, headlineStatusEn, hasUrgentDecision: proposalItems.some((item) => item.tone === 'rose'),
  };
}
