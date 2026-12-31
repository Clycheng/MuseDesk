import { scopeAgentId, scopedThreadKey, stripHostScope } from '@/stores/slices/storeHelpers';
import type {
  MessageWorkflowMeta,
  RelayApprovalPreview,
  RelayCheckpoint,
  RelayMeta,
  RelayReceipt,
  RelaySummaryItem,
  WorkflowDeliverable,
  WorkflowState,
  WorkflowStep,
} from '@/types/musedesk';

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
    statusRaw === 'running' || statusRaw === 'waiting_approval' || statusRaw === 'blocked' || statusRaw === 'completed' || statusRaw === 'cancelled'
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
