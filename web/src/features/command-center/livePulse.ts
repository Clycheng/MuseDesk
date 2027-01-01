import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { Agent, DraftPlanItem, RuntimeRecoveryCard, Thread, WorkspaceInfo } from '@/types/musedesk';
import {
  type CeoProposalItem, clip, extractDraftMeta, extractStepLabel, latestTs,
  type LiveHandoffEdge, type LivePulseInput, type LivePulseSummary, type LiveWorkingAgent,
  matchesScope, type ProposalKind, resolveWsLabel,
} from './livePulseTypes';

export type {
  CeoProposalItem, LiveHandoffEdge, LivePulseInput, LivePulseSummary, LiveWorkingAgent, ProposalKind,
} from './livePulseTypes';

interface PulseLookup {
  agentMap: Map<string, Agent>;
  nameOf: (id: string) => string;
  titleOf: (t: Thread) => string;
}

function deriveWorkingAgents(
  scopedThreads: Thread[], hostAgents: Agent[], lookup: PulseLookup, activeWorkspaceId?: string, workspaces?: WorkspaceInfo[],
): LiveWorkingAgent[] {
  const workingAgents: LiveWorkingAgent[] = [];
  const seenWork = new Set<string>();
  const seenAgents = new Set<string>();
  for (const t of scopedThreads) {
    const activeIds = new Set<string>(t.typing || []);
    for (const m of t.messages) if (m.streaming && m.from !== 'user' && m.from !== 'system' && m.from !== 'relay') activeIds.add(m.from);
    for (const rawId of activeIds) {
      const ag = lookup.agentMap.get(rawId);
      const cid = ag?.id ?? rawId;
      if (seenWork.has(`${cid}::${t.id}`)) continue;
      seenWork.add(`${cid}::${t.id}`);
      seenAgents.add(cid);
      if (ag?.rawId) seenAgents.add(ag.rawId);
      const step = extractStepLabel(t, new Set<string>([rawId, cid, ...(ag?.rawId ? [ag.rawId] : [])]));
      workingAgents.push({
        agentId: cid, agentName: ag?.name || lookup.nameOf(rawId), role: ag?.role, threadId: t.id,
        threadName: lookup.titleOf(t), threadType: t.type, stepLabel: step ?? '处理中', stepLabelEn: step ?? 'Working',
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
      threadName: th ? lookup.titleOf(th) : ag.name, threadType: th?.type ?? 'dm', stepLabel: '处理中', stepLabelEn: 'Working',
    });
  }
  return workingAgents;
}

function deriveHandoffEdges(scopedThreads: Thread[], lookup: PulseLookup): LiveHandoffEdge[] {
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
          id: `wf_${t.id}_${cur.stepId}`, threadId: t.id, threadName: lookup.titleOf(t),
          fromAgentId: lookup.agentMap.get(prev.agentId)?.id ?? prev.agentId, fromAgentName: lookup.nameOf(prev.agentId),
          toAgentId: lookup.agentMap.get(cur.agentId)?.id ?? cur.agentId, toAgentName: lookup.nameOf(cur.agentId), kind: 'workflow', label: cur.title,
        });
      }
    }
    if (t.type === 'group' && (t.typing?.length ?? 0) > 0) {
      for (const rawTo of t.typing) {
        const toAg = lookup.agentMap.get(rawTo);
        const toId = toAg?.id ?? rawTo;
        for (let i = t.messages.length - 1; i >= 0; i -= 1) {
          const m = t.messages[i];
          if (m.from === 'user' || m.from === 'system' || (m.streaming && (m.from === rawTo || m.from === toId || m.from === toAg?.rawId))) continue;
          const rawFrom = m.relayMeta?.fromAgentId || (m.from !== 'relay' ? m.from : '');
          const fromId = rawFrom ? (lookup.agentMap.get(rawFrom)?.id ?? rawFrom) : '';
          if (!fromId || fromId === toId) continue;
          addEdge({
            id: `relay_${t.id}_${fromId}_${toId}`, threadId: t.id, threadName: lookup.titleOf(t),
            fromAgentId: fromId, fromAgentName: m.relayMeta?.fromAgentName || lookup.nameOf(rawFrom),
            toAgentId: toId, toAgentName: toAg?.name || lookup.nameOf(rawTo), kind: 'group_relay', label: lookup.titleOf(t),
          });
          break;
        }
      }
    }
  }
  return handoffEdges;
}

function deriveProposalItems(
  hostThreads: Thread[], scopedThreads: Thread[], pendingDrafts: DraftPlanItem[], lookup: PulseLookup,
  opts: { hostId?: string; activeWorkspaceId?: string; workspaces?: WorkspaceInfo[]; runtimeRecoveryByThread?: Record<string, RuntimeRecoveryCard | null> },
): CeoProposalItem[] {
  const proposalItems: CeoProposalItem[] = [];
  for (const d of pendingDrafts) {
    if (d.status !== 'pending' || (opts.hostId && d.hostId && d.hostId !== opts.hostId)) continue;
    const fullTid = d.sourceThreadId ? scopedThreadKey(d.hostId || opts.hostId || '', d.sourceThreadId) : '';
    const src = hostThreads.find((t) => t.id === fullTid || (d.sourceThreadId && t.rawId === d.sourceThreadId));
    if (!matchesScope(opts.activeWorkspaceId, opts.workspaces, src?.workspace, d.workspaceId || src?.workspaceId)) continue;
    const meta = extractDraftMeta(d);
    const hasDelete = meta.deleteCount > 0;
    proposalItems.push({
      id: `draft:${d.id}`, kind: 'draft_plan', priority: 1, title: d.title || '待批准方案草案', summary: meta.summary,
      threadId: src?.id || fullTid, threadName: src ? lookup.titleOf(src) : '全局秘书', workspaceId: d.workspaceId || src?.workspaceId,
      workspaceName: resolveWsLabel(d.workspaceId || src?.workspaceId, opts.workspaces), createdAt: d.createdAt || 0,
      statusLabelZh: hasDelete ? '含删除审批' : '方案草案', statusLabelEn: hasDelete ? 'Delete Approval' : 'Plan Draft',
      tone: hasDelete ? 'rose' : 'amber', hasDestructiveDelete: hasDelete, deleteCount: meta.deleteCount, draft: d,
    });
  }
  const addProp = (t: Thread, id: string, kind: ProposalKind, priority: number, summary: string, createdAt: number, statusLabelZh: string, statusLabelEn: string, tone: 'amber' | 'rose') => {
    const name = lookup.titleOf(t);
    proposalItems.push({ id, kind, priority, title: name, summary: clip(summary, 72), threadId: t.id, threadName: name, workspaceId: t.workspaceId, workspaceName: resolveWsLabel(t.workspaceId, opts.workspaces), createdAt, statusLabelZh, statusLabelEn, tone });
  };
  for (const t of scopedThreads) {
    const ts = latestTs(t);
    const perm = [...t.messages].reverse().find((m) => m.approval && !m.approval.done);
    if (perm?.approval) {
      const desc = perm.approval.relayPreview?.summary || perm.approval.adminPlanPreview?.summary || perm.approval.cmd || '等待确认执行权限';
      addProp(t, `perm:${t.id}:${perm.id}`, 'permission_approval', 2, desc, perm.ts ?? ts, '权限审批', 'Permission', 'amber');
    }
    const rec = opts.runtimeRecoveryByThread?.[t.id] ?? null;
    if (t.runStatus === 'awaiting_approval' || rec?.status === 'awaiting_approval' || t.workflow?.status === 'waiting_approval') {
      const step = t.workflow?.steps[t.workflow.currentStepIndex];
      const reason = rec?.pausedReason || t.runPausedReason || (step ? `阶段「${step.title}」已完成，等你拍板` : '关键节点等待你确认继续');
      addProp(t, `await:${t.id}`, 'awaiting_approval', 3, reason, t.workflow?.updatedAt ?? ts, '待拍板', 'Awaiting Approval', 'amber');
    } else if (t.runStatus === 'stalled' || rec?.status === 'stalled' || t.workflow?.status === 'blocked') {
      const reason = rec?.pausedReason || t.runPausedReason || t.workflow?.blockedReason || '任务已阻塞，等待你拍板恢复';
      addProp(t, `stall:${t.id}`, 'stalled', 4, reason, t.workflow?.updatedAt ?? ts, '已阻塞', 'Stalled', 'rose');
    } else if (t.relayCheckpoint?.status === 'paused') {
      addProp(t, `relay:${t.id}`, 'relay_paused', 5, `自动接力已跑 ${t.relayCheckpoint.executedTurns} 轮，等待确认是否继续`, t.relayCheckpoint.pausedAt || ts, '接力暂停', 'Relay Paused', 'rose');
    }
  }
  return proposalItems.sort((a, b) => a.priority - b.priority || b.createdAt - a.createdAt);
}

export function deriveLivePulseSummary({ threads, agents, pendingDrafts, activeWorkspaceId, workspaces, runtimeRecoveryByThread, hostId, locale }: LivePulseInput): LivePulseSummary {
  const hostAgents = hostId ? agents.filter((a) => a.hostId === hostId) : agents;
  const agentMap = new Map<string, Agent>();
  for (const a of hostAgents) { agentMap.set(a.id, a); if (a.rawId) agentMap.set(a.rawId, a); }
  const lookup: PulseLookup = {
    agentMap,
    nameOf: (id) => agentMap.get(id)?.name || (id.includes(':') ? id.slice(id.indexOf(':') + 1) : id),
    titleOf: (t) => (t.type === 'group' ? t.name || '项目群' : agentMap.get(t.agentId)?.name || t.name || '对话'),
  };
  const hostThreads = hostId ? threads.filter((t) => t.hostId === hostId) : threads;
  const scopedThreads = hostThreads.filter((t) => matchesScope(activeWorkspaceId, workspaces, t.workspace, t.workspaceId));
  const workingAgents = deriveWorkingAgents(scopedThreads, hostAgents, lookup, activeWorkspaceId, workspaces);
  const handoffEdges = deriveHandoffEdges(scopedThreads, lookup);
  const proposalItems = deriveProposalItems(hostThreads, scopedThreads, pendingDrafts, lookup, { hostId, activeWorkspaceId, workspaces, runtimeRecoveryByThread });
  const [w, p] = [workingAgents.length, proposalItems.length];
  const headlineStatusZh = w > 0 && p > 0 ? `${w} 位员工协同中 · ${p} 项待拍板` : p > 0 ? `${p} 项待拍板` : w > 0 ? `${w} 位员工协同中` : '全部静默就绪';
  const headlineStatusEn = w > 0 && p > 0 ? `${w} active · ${p} awaiting decision` : p > 0 ? `${p} awaiting decision` : w > 0 ? `${w} active now` : 'All systems calm & ready';
  return {
    workingAgents, handoffEdges, proposalItems,
    headlineStatus: locale === 'en-US' ? headlineStatusEn : headlineStatusZh,
    headlineStatusZh, headlineStatusEn, hasUrgentDecision: proposalItems.some((item) => item.tone === 'rose'),
  };
}
