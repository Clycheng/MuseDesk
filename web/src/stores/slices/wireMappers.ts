import { toUIEngineKey } from '@/lib/constants';
import { mapAdminReceiptsFromWire } from '@/stores/slices/adminMappers';
import { scopeAgentId, scopedThreadKey, stripHostScope } from '@/stores/slices/storeHelpers';
import type {
  ChatMessage,
  ContextHealth,
  MemoryCitation,
  MessageAttachment,
  MessageWorkflowMeta,
  RelayApprovalPreview,
  RelayCheckpoint,
  RelayMeta,
  RelayReceipt,
  RelaySummaryItem,
  Skill,
  ThreadMemoryState,
  WorkflowDeliverable,
  WorkflowState,
  WorkflowStep,
} from '@/types/musedesk';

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
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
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

export function mergeContextHealth(
  rawTid: string,
  prevHealth?: ContextHealth,
  incoming?: Partial<ContextHealth>,
): ContextHealth {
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
      softThreshold:
        prevMem?.health.softThreshold && prevMem.health.softThreshold > 0 ? prevMem.health.softThreshold : 70,
      hardThreshold:
        prevMem?.health.hardThreshold && prevMem.health.hardThreshold > 0 ? prevMem.health.hardThreshold : 78,
      lockedCount: keptLocked.length,
      totalMemoryCount: keptLocked.length,
    },
  };
}

export function mapRelayMetaFromWire(hostId: string, raw: unknown): RelayMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const fromAgentId = String(r.fromAgentId || '').trim();
  const fromAgentName = String(r.fromAgentName || '').trim();
  const fromThreadRaw = String(r.fromThreadId || '').trim();
  if (!fromAgentId && !fromAgentName) return undefined;
  const mode = r.mode === 'handoff' ? 'handoff' : 'notify';
  const artifactPaths = Array.isArray(r.artifactPaths)
    ? r.artifactPaths.map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;
  return {
    fromAgentId: fromAgentId ? `${hostId}:${stripHostScope(hostId, fromAgentId)}` : '',
    fromAgentName: fromAgentName || 'Agent',
    fromThreadId: fromThreadRaw ? scopedThreadKey(hostId, fromThreadRaw) : '',
    mode,
    hopCount: Number(r.hopCount || 1),
    correlationId: String(r.correlationId || ''),
    ...(artifactPaths && artifactPaths.length > 0 ? { artifactPaths } : {}),
  };
}

export function mapRelayReceiptFromWire(hostId: string, raw: unknown): RelayReceipt | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const targetThreadRaw = String(r.targetThreadId || '').trim();
  if (!targetThreadRaw) return null;
  const mentionNames = Array.isArray(r.mentionNames)
    ? r.mentionNames.map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;
  return {
    id: String(r.id || `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    targetThreadId: scopedThreadKey(hostId, targetThreadRaw),
    targetName: String(r.targetName || targetThreadRaw),
    targetType: r.targetType === 'group' ? 'group' : 'dm',
    mode: r.mode === 'handoff' ? 'handoff' : 'notify',
    hopCount: Number(r.hopCount || 1),
    correlationId: String(r.correlationId || ''),
    summary: String(r.summary || ''),
    ...(typeof r.artifactCount === 'number' && r.artifactCount > 0 ? { artifactCount: r.artifactCount } : {}),
    ...(mentionNames && mentionNames.length > 0 ? { mentionNames } : {}),
    createdAt: Number(r.createdAt || Date.now()),
  };
}

export function mapRelayReceiptsFromWire(hostId: string, raw: unknown): RelayReceipt[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const list = raw
    .map((item) => mapRelayReceiptFromWire(hostId, item))
    .filter((item): item is RelayReceipt => item !== null);
  return list.length > 0 ? list : undefined;
}

export function mapWorkflowMetaFromWire(raw: unknown): MessageWorkflowMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const kind = String(r.kind || '');
  if (kind !== 'deliverable' && kind !== 'process' && kind !== 'steer' && kind !== 'review_reject') {
    return undefined;
  }
  return {
    runRound: Number(r.runRound || 1),
    stepId: String(r.stepId || ''),
    stepIndex: Number(r.stepIndex || 0),
    stepTitle: String(r.stepTitle || ''),
    kind,
    ...(typeof r.attempt === 'number' && r.attempt > 0 ? { attempt: r.attempt } : {}),
    ...(r.deliverableId ? { deliverableId: String(r.deliverableId) } : {}),
    ...(r.targetAgentName ? { targetAgentName: String(r.targetAgentName) } : {}),
  };
}

export function mapWorkflowFromWire(hostId: string, raw: unknown): WorkflowState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.steps) || r.steps.length === 0) return undefined;

  const steps: WorkflowStep[] = (r.steps as Array<Record<string, unknown>>).map((st, idx) => {
    const deliverables: WorkflowDeliverable[] = Array.isArray(st.deliverables)
      ? (st.deliverables as Array<Record<string, unknown>>).map((d, dIdx) => ({
          id: String(d.id || `deliv_${idx}_${dIdx}`),
          stepId: String(d.stepId || st.stepId || `step_${idx + 1}`),
          stepIndex: typeof d.stepIndex === 'number' ? d.stepIndex : idx,
          agentId: scopeAgentId(hostId, String(d.agentId || st.agentId || '')),
          agentName: String(d.agentName || ''),
          title: String(d.title || st.title || ''),
          summary: String(d.summary || ''),
          content: String(d.content || ''),
          ...(d.filePath ? { filePath: String(d.filePath) } : {}),
          ...(d.fileName ? { fileName: String(d.fileName) } : {}),
          ...(typeof d.fileSize === 'number' && d.fileSize > 0 ? { fileSize: d.fileSize } : {}),
          round: Number(d.round || 1),
          ts: Number(d.ts || Date.now()),
        }))
      : [];
    const statusRaw = String(st.status || 'pending');
    const status: WorkflowStep['status'] =
      statusRaw === 'running' || statusRaw === 'waiting_approval' || statusRaw === 'blocked' || statusRaw === 'done'
        ? statusRaw
        : 'pending';
    return {
      stepId: String(st.stepId || `step_${idx + 1}`),
      title: String(st.title || `Step ${idx + 1}`),
      agentId: scopeAgentId(hostId, String(st.agentId || '')),
      ...(st.presetId ? { presetId: String(st.presetId) } : {}),
      isReviewStep: Boolean(st.isReviewStep),
      ...(typeof st.rejectTargetStepIndex === 'number' ? { rejectTargetStepIndex: st.rejectTargetStepIndex } : {}),
      status,
      bounceCount: Number(st.bounceCount || 0),
      ...(st.lastRejectReason ? { lastRejectReason: String(st.lastRejectReason) } : {}),
      deliverables,
    };
  });

  const statusRaw = String(r.status || 'idle');
  const status: WorkflowState['status'] =
    statusRaw === 'running' ||
    statusRaw === 'waiting_approval' ||
    statusRaw === 'blocked' ||
    statusRaw === 'completed' ||
    statusRaw === 'cancelled'
      ? statusRaw
      : 'idle';

  return {
    ...(r.templateId ? { templateId: String(r.templateId) } : {}),
    gateMode: r.gateMode === 'auto' ? 'auto' : 'checkpoint',
    status,
    ...(r.goal ? { goal: String(r.goal) } : {}),
    currentStepIndex: Number(r.currentStepIndex || 0),
    maxBounces: Number(r.maxBounces || 2),
    activeRound: Number(r.activeRound || 0),
    ...(r.blockedReason ? { blockedReason: String(r.blockedReason) } : {}),
    ...(r.blockedDraftSummary ? { blockedDraftSummary: String(r.blockedDraftSummary) } : {}),
    steps,
    updatedAt: Number(r.updatedAt || Date.now()),
  };
}

export function mapRelayPreviewFromWire(hostId: string, raw: unknown): RelayApprovalPreview | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const targetThreadRaw = String(r.targetThreadId || '').trim();
  if (!targetThreadRaw) return undefined;
  return {
    targetThreadId: scopedThreadKey(hostId, targetThreadRaw),
    targetName: String(r.targetName || targetThreadRaw),
    targetType: r.targetType === 'group' ? 'group' : 'dm',
    ...(r.crossWorkspace ? { crossWorkspace: true } : {}),
    ...(r.targetWorkspaceName ? { targetWorkspaceName: String(r.targetWorkspaceName) } : {}),
    summary: String(r.summary || ''),
    ...(r.fullContent ? { fullContent: String(r.fullContent) } : {}),
    ...(typeof r.artifactCount === 'number' && r.artifactCount > 0 ? { artifactCount: r.artifactCount } : {}),
    ...(r.senderReadonly ? { senderReadonly: true } : {}),
  };
}

export function mapRelayCheckpointFromWire(raw: unknown): RelayCheckpoint | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (r.status !== 'paused') return null;
  const summaryItems: RelaySummaryItem[] | undefined = Array.isArray(r.summaryItems)
    ? (r.summaryItems as Array<Record<string, unknown>>)
        .map((it) => ({
          agentId: String(it.agentId || ''),
          agentName: String(it.agentName || ''),
          excerpt: String(it.excerpt || ''),
        }))
        .filter((it) => it.agentName || it.excerpt)
        .slice(0, 5)
    : undefined;
  const pendingAgentNames = Array.isArray(r.pendingAgentNames)
    ? (r.pendingAgentNames as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;
  return {
    status: 'paused',
    roundLimit: Number(r.roundLimit || 8),
    executedTurns: Number(r.executedTurns || 0),
    nextContinueBonus: Number(r.nextContinueBonus || 10),
    ...(pendingAgentNames && pendingAgentNames.length > 0 ? { pendingAgentNames } : {}),
    ...(summaryItems && summaryItems.length > 0 ? { summaryItems } : {}),
    pausedAt: Number(r.pausedAt || Date.now()),
  };
}

export function mapWireMessage(
  hostId: string,
  rawTid: string,
  m: Record<string, unknown>,
  fallbackIdx: number,
): ChatMessage {
  const rawFrom = String(m.from || 'system');
  const from =
    rawFrom === 'user' || rawFrom === 'system' || rawFrom === 'relay'
      ? rawFrom
      : rawFrom.startsWith(`${hostId}:`)
        ? rawFrom
        : `${hostId}:${rawFrom}`;
  const dbId =
    typeof m.id === 'number' && Number.isFinite(m.id) && m.id > 0 ? Math.floor(m.id) : undefined;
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
