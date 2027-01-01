import { GENERAL_WORKSPACE_ID, matchesSelectedWorkspace } from '@/features/sidebar/workspaceScope';
import type { Agent, DraftPlanItem, RuntimeRecoveryCard, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface LiveWorkingAgent {
  agentId: string; agentName: string; role?: string; threadId: string;
  threadName: string; threadType: 'dm' | 'group'; stepLabel: string; stepLabelEn: string;
}

export interface LiveHandoffEdge {
  id: string; threadId: string; threadName: string;
  fromAgentId: string; fromAgentName: string; toAgentId: string; toAgentName: string;
  kind: 'workflow' | 'group_relay'; label?: string;
}

export type ProposalKind = 'draft_plan' | 'permission_approval' | 'awaiting_approval' | 'stalled' | 'relay_paused';

export interface CeoProposalItem {
  id: string; kind: ProposalKind; priority: number; title: string; summary: string;
  threadId: string; threadName: string; workspaceId?: string; workspaceName?: string;
  createdAt: number; statusLabelZh: string; statusLabelEn: string; tone: 'amber' | 'rose';
  hasDestructiveDelete?: boolean; deleteCount?: number; draft?: DraftPlanItem;
}

export interface LivePulseInput {
  threads: Thread[]; agents: Agent[]; pendingDrafts: DraftPlanItem[];
  activeWorkspaceId?: string; workspaces?: WorkspaceInfo[];
  runtimeRecoveryByThread?: Record<string, RuntimeRecoveryCard | null>;
  hostId?: string; locale?: 'zh-CN' | 'en-US';
}

export interface LivePulseSummary {
  workingAgents: LiveWorkingAgent[]; handoffEdges: LiveHandoffEdge[]; proposalItems: CeoProposalItem[];
  headlineStatus: string; headlineStatusZh: string; headlineStatusEn: string; hasUrgentDecision: boolean;
}

export const clip = (s: string, max = 48): string => {
  const c = s.replace(/\s+/g, ' ').trim();
  return c.length <= max ? c : `${c.slice(0, max - 1)}…`;
};

const isGeneralWs = (id: string) => id === GENERAL_WORKSPACE_ID || id === 'ws_general' || id === 'ws_shared';

export function matchesScope(sel: string | undefined, workspaces: WorkspaceInfo[] | undefined, wsPath?: string, wsId?: string): boolean {
  const cleanSel = (sel || 'all').trim();
  if (!cleanSel || cleanSel === 'all') return true;
  if (workspaces && workspaces.length > 0) return matchesSelectedWorkspace(cleanSel, workspaces, wsPath, wsId);
  const cleanId = (wsId || '').trim();
  return isGeneralWs(cleanSel) ? !cleanId || isGeneralWs(cleanId) : cleanId === cleanSel;
}

export function resolveWsLabel(wsId: string | undefined, workspaces: WorkspaceInfo[] | undefined): string {
  const clean = (wsId || '').trim();
  return !clean ? '' : workspaces?.find((w) => w.id === clean)?.name || (isGeneralWs(clean) ? '通用空间' : clean);
}

export function extractDraftMeta(draft: Pick<DraftPlanItem, 'title' | 'payloadJson'>): { summary: string; deleteCount: number } {
  let summary = clip(draft.title || '待批准方案草案', 84);
  let deleteCount = 0;
  if (draft.payloadJson) {
    try {
      const obj = JSON.parse(draft.payloadJson) as Record<string, unknown>;
      const txt = String(obj.summary || obj.title || '').trim();
      if (txt) summary = clip(txt, 84);
      const countArr = (v: unknown) => (Array.isArray(v) ? v.length : 0);
      deleteCount = Math.max(countArr(obj.deleteAgents), countArr(obj.deleteAgentIds)) + Math.max(countArr(obj.deleteGroups), countArr(obj.deleteGroupIds));
    } catch { /* fallback to draft.title */ }
  }
  return { summary, deleteCount };
}

export function extractStepLabel(thread: Thread, ids: Set<string>): string | null {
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

export function latestTs(t: Thread): number {
  for (let i = t.messages.length - 1; i >= 0; i -= 1) {
    if (typeof t.messages[i].ts === 'number' && (t.messages[i].ts ?? 0) > 0) return t.messages[i].ts as number;
  }
  return t.workflow?.updatedAt ?? t.relayCheckpoint?.pausedAt ?? 0;
}
