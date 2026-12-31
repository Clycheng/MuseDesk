import { toUIEngineKey } from '@/lib/constants';
import { mapAdminReceiptsFromWire } from '@/stores/slices/adminMappers';
import {
  mapRelayMetaFromWire,
  mapRelayReceiptsFromWire,
  mapWorkflowMetaFromWire,
} from '@/stores/slices/wireRelayAndWorkflowMappers';
import type { ChatMessage, ContextHealth, MemoryCitation, MessageAttachment, Skill, ThreadMemoryState } from '@/types/musedesk';

export {
  mapRelayCheckpointFromWire,
  mapRelayMetaFromWire,
  mapRelayPreviewFromWire,
  mapRelayReceiptFromWire,
  mapRelayReceiptsFromWire,
  mapWorkflowFromWire,
  mapWorkflowMetaFromWire,
} from '@/stores/slices/wireRelayAndWorkflowMappers';

export function mapWireSkill(raw: unknown): Skill | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = String(r.name || '').trim();
  if (!name) return null;
  const rawSource = String(r.source || '').trim();
  const source =
    rawSource === 'official' || rawSource === 'agent' || rawSource === 'private' ? rawSource : rawSource || 'private';
  return {
    name,
    displayName: typeof r.displayName === 'string' && r.displayName.trim() ? r.displayName.trim() : undefined,
    displayNameEn: typeof r.displayNameEn === 'string' && r.displayNameEn.trim() ? r.displayNameEn.trim() : undefined,
    description: String(r.description || ''),
    descriptionEn: typeof r.descriptionEn === 'string' && r.descriptionEn.trim() ? r.descriptionEn.trim() : undefined,
    category: typeof r.category === 'string' && r.category.trim() ? r.category.trim() : undefined,
    source,
    version: typeof r.version === 'string' && r.version.trim() ? r.version.trim() : undefined,
    readonly: Boolean(r.readonly) || source === 'official',
    agentId: typeof r.agentId === 'string' && r.agentId.trim() ? r.agentId.trim() : undefined,
    mountedEngines: Array.isArray(r.mountedEngines)
      ? (r.mountedEngines as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      : undefined,
    enabled: r.enabled !== false,
  };
}

export function skillTierRank(source?: string): number {
  if (source === 'official') return 0;
  if (source === 'agent') return 1;
  return 2;
}

export function mergeSkills(cloudOrPrev: Skill[], hostLocal: Skill[]): Skill[] {
  const byKey = new Map<string, Skill>();
  const hostPrivateNames = new Set<string>();
  const hostOfficialNames = new Set<string>();

  for (const s of hostLocal) {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    const key = `${src}:${s.name.toLowerCase()}`;
    byKey.set(key, { ...s, source: src, readonly: Boolean(s.readonly) || src === 'official' });
    if (src === 'official') hostOfficialNames.add(s.name.toLowerCase());
    if (src === 'private') hostPrivateNames.add(s.name.toLowerCase());
  }

  for (const s of cloudOrPrev) {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    const low = s.name.toLowerCase();
    if (src === 'official' && hostOfficialNames.has(low)) continue;
    if (src === 'private' && hostPrivateNames.has(low)) continue;
    const key = `${src}:${low}`;
    if (!byKey.has(key)) {
      byKey.set(key, { ...s, source: src, readonly: Boolean(s.readonly) || src === 'official' });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const ra = skillTierRank(a.source);
    const rb = skillTierRank(b.source);
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name);
  });
}

export function makeDefaultContextHealth(threadId: string): ContextHealth {
  return {
    threadId,
    contextTokens: 0,
    contextWindow: 200_000,
    usedPercent: 0,
    estimated: true,
    epochNum: 1,
    autoHandoff: true,
    softThreshold: 70,
    hardThreshold: 78,
    lockedCount: 0,
    totalMemoryCount: 0,
    compactionRescues: 0,
    updatedAt: Date.now(),
  };
}

export function mergeContextHealth(rawTid: string, prevHealth?: ContextHealth, incoming?: Partial<ContextHealth>): ContextHealth {
  const merged: ContextHealth = {
    ...makeDefaultContextHealth(rawTid),
    ...(prevHealth ?? {}),
    ...(incoming ?? {}),
    threadId: rawTid,
  };
  if (!merged.softThreshold || merged.softThreshold <= 0) {
    merged.softThreshold = prevHealth?.softThreshold && prevHealth.softThreshold > 0 ? prevHealth.softThreshold : 70;
  }
  if (!merged.hardThreshold || merged.hardThreshold <= 0) {
    merged.hardThreshold = prevHealth?.hardThreshold && prevHealth.hardThreshold > 0 ? prevHealth.hardThreshold : 78;
  }
  return merged;
}

export function buildClearedThreadMemory(rawId: string, prevMem?: ThreadMemoryState): ThreadMemoryState {
  const keptLocked = prevMem ? prevMem.items.filter((it) => it.locked === true) : [];
  return {
    threadId: rawId,
    items: keptLocked,
    epochs: prevMem?.epochs ?? [],
    health: {
      ...makeDefaultContextHealth(rawId),
      autoHandoff: prevMem?.health.autoHandoff ?? true,
      softThreshold: prevMem?.health.softThreshold && prevMem.health.softThreshold > 0 ? prevMem.health.softThreshold : 70,
      hardThreshold: prevMem?.health.hardThreshold && prevMem.health.hardThreshold > 0 ? prevMem.health.hardThreshold : 78,
      lockedCount: keptLocked.length,
      totalMemoryCount: keptLocked.length,
    },
  };
}

export function mapWireMessage(hostId: string, rawTid: string, m: Record<string, unknown>, fallbackIdx: number): ChatMessage {
  const rawFrom = String(m.from || 'system');
  const from =
    rawFrom === 'user' || rawFrom === 'system' || rawFrom === 'relay'
      ? rawFrom
      : rawFrom.startsWith(`${hostId}:`)
        ? rawFrom
        : `${hostId}:${rawFrom}`;
  const dbId = typeof m.id === 'number' && Number.isFinite(m.id) && m.id > 0 ? Math.floor(m.id) : undefined;
  const id = dbId !== undefined ? `${rawTid}_db_${dbId}` : `${rawTid}_m_${fallbackIdx}`;
  const relayMeta = mapRelayMetaFromWire(hostId, m.relayMeta);
  const relayReceipts = mapRelayReceiptsFromWire(hostId, m.relayReceipts);
  const adminReceipts = mapAdminReceiptsFromWire(hostId, m.adminReceipts);
  const workflowMeta = mapWorkflowMetaFromWire(m.workflowMeta);
  const stepCount = typeof m.stepCount === 'number' ? m.stepCount : undefined;
  const textTruncated = m.textTruncated === true ? true : undefined;

  return {
    id,
    ...(dbId !== undefined ? { dbId } : {}),
    from,
    engine: m.engine ? toUIEngineKey(String(m.engine)) : undefined,
    text: String(m.text || ''),
    steps: typeof m.steps === 'string' && m.steps ? m.steps : undefined,
    ...(stepCount !== undefined ? { stepCount } : {}),
    ...(textTruncated ? { textTruncated } : {}),
    attachments: Array.isArray(m.attachments) ? (m.attachments as MessageAttachment[]) : undefined,
    citations: Array.isArray(m.citations) ? (m.citations as MemoryCitation[]) : undefined,
    ...(relayMeta ? { relayMeta } : {}),
    ...(relayReceipts ? { relayReceipts } : {}),
    ...(adminReceipts ? { adminReceipts } : {}),
    ...(workflowMeta ? { workflowMeta } : {}),
    ...(typeof m.clientMsgId === 'string' && m.clientMsgId ? { clientMsgId: m.clientMsgId } : {}),
    ...(typeof m.needsUserAction === 'boolean' ? { needsUserAction: m.needsUserAction } : {}),
    ...(typeof m.senderUserId === 'string' && m.senderUserId.trim() ? { senderUserId: m.senderUserId.trim() } : {}),
    ...(typeof m.senderName === 'string' && m.senderName.trim() ? { senderName: m.senderName.trim() } : {}),
    ...(m.senderRole === 'owner' || m.senderRole === 'member' ? { senderRole: m.senderRole } : {}),
    ...(typeof m.ts === 'number' && m.ts > 0 ? { ts: m.ts } : {}),
  };
}
