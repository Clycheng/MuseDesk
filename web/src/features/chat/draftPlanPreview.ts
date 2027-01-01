import type { DraftPlanItem } from '@/types/musedesk';

export interface ParsedDraftAgent {
  name: string;
  role?: string;
  engine?: string;
}

export interface ParsedDraftGroup {
  name: string;
  memberCount: number;
  workflowStepCount: number;
}

export interface ParsedDraftDeleteItem {
  id: string;
  name: string;
  workspaceLabel?: string;
  messageCount?: number;
  memoryCount?: number;
}

export interface ParsedDraftUpdateGroup {
  groupId: string;
  addCount: number;
  removeCount: number;
  leadAgentId?: string;
}

export interface ParsedDraftPreview {
  summary: string;
  agents: ParsedDraftAgent[];
  groups: ParsedDraftGroup[];
  updateGroups: ParsedDraftUpdateGroup[];
  deleteAgents: ParsedDraftDeleteItem[];
  deleteGroups: ParsedDraftDeleteItem[];
}

export function parseDraftUpdateGroups(raw: unknown): ParsedDraftUpdateGroup[] {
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

export function parseDraftDeleteList(raw: unknown): ParsedDraftDeleteItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: String(item.id || '').trim(),
      name: String(item.name || item.id || '').trim() || '未命名对象',
      workspaceLabel:
        typeof item.workspaceLabel === 'string' && item.workspaceLabel.trim() ? item.workspaceLabel.trim() : undefined,
      messageCount: typeof item.messageCount === 'number' ? item.messageCount : undefined,
      memoryCount: typeof item.memoryCount === 'number' ? item.memoryCount : undefined,
    }));
}

export function parseDraftPayloadPreview(draft: Pick<DraftPlanItem, 'title' | 'payloadJson'>): ParsedDraftPreview {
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
