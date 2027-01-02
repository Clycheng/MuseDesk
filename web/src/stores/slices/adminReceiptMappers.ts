import { scopeAgentId, scopedThreadKey } from '@/stores/slices/storeHelpers';
import type {
  AdminCreatedAgentRef,
  AdminCreatedGroupRef,
  AdminReceipt,
  AdminUpdatedAgentRef,
} from '@/types/musedesk';

export function mapAdminReceiptFromWire(hostId: string, raw: unknown): AdminReceipt | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  const auditId = String(r.auditId || '').trim();
  if (!id && !auditId) return null;
  const rawAgents = Array.isArray(r.createdAgents) ? (r.createdAgents as Array<Record<string, unknown>>) : [];
  const rawUpdatedAgents = Array.isArray(r.updatedAgents) ? (r.updatedAgents as Array<Record<string, unknown>>) : [];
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

  const updatedAgents: AdminUpdatedAgentRef[] = rawUpdatedAgents
    .map((a) => {
      const rawAid = String(a.agentId || '').trim();
      const rawTid = String(a.threadId || '').trim();
      if (!rawAid && !rawTid) return null;
      return {
        agentId: scopeAgentId(hostId, rawAid),
        threadId: scopedThreadKey(hostId, rawTid || `dm-${rawAid}`),
        ...(a.oldName ? { oldName: String(a.oldName) } : {}),
        name: String(a.name || ''),
        ...(a.oldRole ? { oldRole: String(a.oldRole) } : {}),
        role: String(a.role || ''),
        ...(typeof a.oldGrad === 'number' ? { oldGrad: a.oldGrad } : {}),
        ...(typeof a.grad === 'number' ? { grad: a.grad } : {}),
      };
    })
    .filter((x): x is AdminUpdatedAgentRef => x !== null);

  return {
    id: id || `ar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    auditId: auditId || id,
    ...(r.requestId ? { requestId: String(r.requestId) } : {}),
    summary: String(r.summary || ''),
    status: r.status === 'partial_failed' ? 'partial_failed' : 'applied',
    ...(r.errorMessage ? { errorMessage: String(r.errorMessage) } : {}),
    ...(createdAgents.length > 0 ? { createdAgents } : {}),
    ...(updatedAgents.length > 0 ? { updatedAgents } : {}),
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
