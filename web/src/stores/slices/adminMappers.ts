import type {
  AdminPlanDeleteTargetPreview,
  AdminPlanPreview,
  AdminPlanUpdateAgentPreview,
  AdminPlanUpdateGroupPreview,
} from '@/types/musedesk';

export { mapAdminReceiptFromWire, mapAdminReceiptsFromWire } from './adminReceiptMappers';

function mapStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = (raw as unknown[]).map((s) => String(s || '').trim()).filter(Boolean);
  return out.length > 0 ? out : undefined;
}

function mapDeleteTargetsFromWire(raw: unknown): AdminPlanDeleteTargetPreview[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>)
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      id: String(item.id || '').trim(),
      name: String(item.name || item.id || '').trim(),
      ...(item.role ? { role: String(item.role) } : {}),
      ...(item.workspaceId ? { workspaceId: String(item.workspaceId) } : {}),
      ...(item.workspaceName ? { workspaceName: String(item.workspaceName) } : {}),
      ...(item.workspaceLabel ? { workspaceLabel: String(item.workspaceLabel) } : {}),
      ...(typeof item.isGeneralWorkspace === 'boolean' ? { isGeneralWorkspace: item.isGeneralWorkspace } : {}),
      ...(typeof item.messageCount === 'number' ? { messageCount: item.messageCount } : {}),
      ...(typeof item.memoryCount === 'number' ? { memoryCount: item.memoryCount } : {}),
      ...(typeof item.ageMinutes === 'number' ? { ageMinutes: item.ageMinutes } : {}),
      ...(typeof item.withinFreeWindow === 'boolean' ? { withinFreeWindow: item.withinFreeWindow } : {}),
    }));
}

function mapUpdateAgentsFromWire(raw: unknown): AdminPlanUpdateAgentPreview[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>)
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      agentId: String(item.agentId || '').trim(),
      currentName: String(item.currentName || item.agentId || '').trim(),
      ...(item.newName ? { newName: String(item.newName) } : {}),
      ...(item.currentRole ? { currentRole: String(item.currentRole) } : {}),
      ...(item.newRole ? { newRole: String(item.newRole) } : {}),
      ...(typeof item.currentGrad === 'number' ? { currentGrad: item.currentGrad } : {}),
      ...(typeof item.newGrad === 'number' ? { newGrad: item.newGrad } : {}),
      ...(item.workspaceId ? { workspaceId: String(item.workspaceId) } : {}),
      ...(item.workspaceName ? { workspaceName: String(item.workspaceName) } : {}),
    }));
}

function mapUpdateGroupsFromWire(raw: unknown): AdminPlanUpdateGroupPreview[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>)
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const addMembers = mapStringList(item.addMembers);
      const addMemberNames = mapStringList(item.addMemberNames);
      const removeMembers = mapStringList(item.removeMembers);
      const removeMemberNames = mapStringList(item.removeMemberNames);
      return {
        ...(item.groupId ? { groupId: String(item.groupId) } : {}),
        ...(item.id ? { id: String(item.id) } : {}),
        name: String(item.name || item.groupId || '').trim(),
        ...(item.workspaceId ? { workspaceId: String(item.workspaceId) } : {}),
        ...(item.workspaceName ? { workspaceName: String(item.workspaceName) } : {}),
        ...(item.workspaceLabel ? { workspaceLabel: String(item.workspaceLabel) } : {}),
        ...(typeof item.isGeneralWorkspace === 'boolean' ? { isGeneralWorkspace: item.isGeneralWorkspace } : {}),
        ...(addMembers ? { addMembers } : {}),
        ...(addMemberNames ? { addMemberNames } : {}),
        ...(removeMembers ? { removeMembers } : {}),
        ...(removeMemberNames ? { removeMemberNames } : {}),
        ...(item.leadAgentName ? { leadAgentName: String(item.leadAgentName) } : {}),
        ...(item.leadAgentId ? { leadAgentId: String(item.leadAgentId) } : {}),
        ...(item.summary ? { summary: String(item.summary) } : {}),
      };
    });
}

export function mapAdminPlanPreviewFromWire(raw: unknown): AdminPlanPreview | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const summary = String(r.summary || '').trim();
  const rawAgents = Array.isArray(r.createAgents) ? (r.createAgents as Array<Record<string, unknown>>) : [];
  const updateAgents = mapUpdateAgentsFromWire(r.updateAgents);
  const rawGroups = Array.isArray(r.createGroups) ? (r.createGroups as Array<Record<string, unknown>>) : [];
  const updateGroups = mapUpdateGroupsFromWire(r.updateGroups);
  const deleteAgents = mapDeleteTargetsFromWire(r.deleteAgents);
  const deleteGroups = mapDeleteTargetsFromWire(r.deleteGroups);
  if (
    !summary &&
    rawAgents.length === 0 &&
    updateAgents.length === 0 &&
    rawGroups.length === 0 &&
    updateGroups.length === 0 &&
    deleteAgents.length === 0 &&
    deleteGroups.length === 0
  ) {
    return undefined;
  }
  return {
    summary,
    ...(rawAgents.length > 0
      ? {
          createAgents: rawAgents.map((a) => ({
            name: String(a.name || ''),
            role: String(a.role || ''),
            ...(a.engine ? { engine: String(a.engine) } : {}),
            ...(a.engineDisplayName ? { engineDisplayName: String(a.engineDisplayName) } : {}),
            ...(a.permissionMode === 'ask' || a.permissionMode === 'readonly' || a.permissionMode === 'auto'
              ? { permissionMode: a.permissionMode }
              : {}),
            workspaceName: String(a.workspaceName || ''),
            ...(typeof a.isGeneralWorkspace === 'boolean' ? { isGeneralWorkspace: a.isGeneralWorkspace } : {}),
            ...(Array.isArray(a.skillNames)
              ? { skillNames: (a.skillNames as unknown[]).map((s) => String(s || '').trim()).filter(Boolean) }
              : {}),
            ...(a.summary ? { summary: String(a.summary) } : {}),
            ...(typeof a.grad === 'number' ? { grad: a.grad } : {}),
          })),
        }
      : {}),
    ...(rawGroups.length > 0
      ? {
          createGroups: rawGroups.map((g) => ({
            name: String(g.name || ''),
            ...(g.workspaceName ? { workspaceName: String(g.workspaceName) } : {}),
            ...(typeof g.isGeneralWorkspace === 'boolean' ? { isGeneralWorkspace: g.isGeneralWorkspace } : {}),
            hasWorkflow: Boolean(g.hasWorkflow),
            ...(g.gateMode === 'checkpoint' || g.gateMode === 'auto' ? { gateMode: g.gateMode } : {}),
            ...(g.goal ? { goal: String(g.goal) } : {}),
            members: Array.isArray(g.members)
              ? (g.members as Array<Record<string, unknown>>).map((m) => ({
                  name: String(m.name || ''),
                  ...(typeof m.isNew === 'boolean' ? { isNew: m.isNew } : {}),
                  ...(typeof m.isLead === 'boolean' ? { isLead: m.isLead } : {}),
                }))
              : [],
            ...(Array.isArray(g.steps) && g.steps.length > 0
              ? {
                  steps: (g.steps as Array<Record<string, unknown>>).map((st) => ({
                    title: String(st.title || ''),
                    agentName: String(st.agentName || ''),
                    ...(typeof st.isNewAgent === 'boolean' ? { isNewAgent: st.isNewAgent } : {}),
                    ...(typeof st.isReviewStep === 'boolean' ? { isReviewStep: st.isReviewStep } : {}),
                  })),
                }
              : {}),
          })),
        }
      : {}),
    ...(updateAgents.length > 0 ? { updateAgents } : {}),
    ...(updateGroups.length > 0 ? { updateGroups } : {}),
    ...(deleteAgents.length > 0 ? { deleteAgents } : {}),
    ...(deleteGroups.length > 0 ? { deleteGroups } : {}),
  };
}
