import { scopeAgentId, scopedThreadKey } from '@/stores/slices/storeHelpers';
import type {
  AdminCreatedAgentRef,
  AdminCreatedGroupRef,
  AdminPlanPreview,
  AdminReceipt,
} from '@/types/musedesk';

export function mapAdminPlanPreviewFromWire(raw: unknown): AdminPlanPreview | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const summary = String(r.summary || '').trim();
  const rawAgents = Array.isArray(r.createAgents) ? (r.createAgents as Array<Record<string, unknown>>) : [];
  const rawGroups = Array.isArray(r.createGroups) ? (r.createGroups as Array<Record<string, unknown>>) : [];
  if (!summary && rawAgents.length === 0 && rawGroups.length === 0) return undefined;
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
  };
}

export function mapAdminReceiptFromWire(hostId: string, raw: unknown): AdminReceipt | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  const auditId = String(r.auditId || '').trim();
  if (!id && !auditId) return null;
  const rawAgents = Array.isArray(r.createdAgents) ? (r.createdAgents as Array<Record<string, unknown>>) : [];
  const rawGroups = Array.isArray(r.createdGroups) ? (r.createdGroups as Array<Record<string, unknown>>) : [];
  const createdAgents: AdminCreatedAgentRef[] = rawAgents
    .map((a) => {
      const rawAid = String(a.agentId || '').trim();
      const rawTid = String(a.threadId || '').trim();
      if (!rawAid && !rawTid) return null;
      return {
        ...(a.clientRef ? { clientRef: String(a.clientRef) } : {}),
        agentId: scopeAgentId(hostId, rawAid),
        threadId: scopedThreadKey(hostId, rawTid || `dm-${rawAid}`),
        name: String(a.name || ''),
        role: String(a.role || ''),
        ...(typeof a.grad === 'number' ? { grad: a.grad } : {}),
      };
    })
    .filter((x): x is AdminCreatedAgentRef => x !== null);
  const createdGroups: AdminCreatedGroupRef[] = rawGroups
    .map((g) => {
      const rawTid = String(g.threadId || '').trim();
      if (!rawTid) return null;
      return {
        threadId: scopedThreadKey(hostId, rawTid),
        name: String(g.name || ''),
        hasWorkflow: Boolean(g.hasWorkflow),
        memberCount: Number(g.memberCount || 0),
      };
    })
    .filter((x): x is AdminCreatedGroupRef => x !== null);
  return {
    id: id || `ar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    auditId: auditId || id,
    ...(r.requestId ? { requestId: String(r.requestId) } : {}),
    summary: String(r.summary || ''),
    status: r.status === 'partial_failed' ? 'partial_failed' : 'applied',
    ...(r.errorMessage ? { errorMessage: String(r.errorMessage) } : {}),
    ...(createdAgents.length > 0 ? { createdAgents } : {}),
    ...(createdGroups.length > 0 ? { createdGroups } : {}),
    createdAt: Number(r.createdAt || Date.now()),
  };
}

export function mapAdminReceiptsFromWire(hostId: string, raw: unknown): AdminReceipt[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const list = raw
    .map((item) => mapAdminReceiptFromWire(hostId, item))
    .filter((item): item is AdminReceipt => item !== null);
  return list.length > 0 ? list : undefined;
}
