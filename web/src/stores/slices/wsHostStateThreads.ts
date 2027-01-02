import { toUIEngineKey } from '@/lib/constants';
import { mapAdminPlanPreviewFromWire, mapAdminReceiptsFromWire } from '@/stores/slices/adminMappers';
import { streamingMsgId } from '@/stores/slices/storeHelpers';
import {
  mapRelayCheckpointFromWire,
  mapRelayReceiptsFromWire,
  mapWireMessage,
  mapWorkflowFromWire,
} from '@/stores/slices/wireMappers';
import { parseThreadAutopilot, parseThreadRunStatus } from '@/stores/slices/wsDispatchRuntime';
import type { Agent, ChatMessage, MemoryCitation, Thread, WorkLogEntry } from '@/types/musedesk';

export function cmpWireRawId(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const ka = String(a.id || '');
  const kb = String(b.id || '');
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export function parseLiveTurnWorkLog(steps: unknown): WorkLogEntry[] | undefined {
  if (typeof steps !== 'string' || !steps.trim().startsWith('[')) return undefined;
  try {
    const arr = JSON.parse(steps) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr) || arr.length === 0) return undefined;
    return arr.map((s, i) => ({
      id: String(s.id || `step_${i}`),
      name: String(s.name || 'tool'),
      summary: String(s.summary || s.name || ''),
      status: (s.status as WorkLogEntry['status']) || 'running',
      ts: Number(s.ts || Date.now()),
    }));
  } catch {
    return undefined;
  }
}

function mergePendingAndRetainedAdminApprovals(
  hostId: string,
  t: Record<string, unknown>,
  pendingAdminPerms: Array<Record<string, unknown>> | undefined,
  prevThread: Thread | undefined,
  newAgents: Agent[],
  liveTurn: Record<string, unknown> | undefined,
  messages: ChatMessage[],
): void {
  if (pendingAdminPerms && pendingAdminPerms.length > 0) {
    for (const perm of pendingAdminPerms) {
      const reqId = String(perm.requestId || '').trim();
      if (!reqId || messages.some((m) => m.approval?.reqId === reqId)) continue;
      const rawAid = String(perm.agentId || t.agentId || '');
      const fullAid = rawAid ? `${hostId}:${rawAid}` : '';
      const permAgent = newAgents.find((a) => a.id === fullAid);
      const preview = mapAdminPlanPreviewFromWire(perm.adminPlanPreview);
      messages.push({
        id: `perm_sync_${reqId}`,
        from: fullAid || (t.agentId ? `${hostId}:${String(t.agentId)}` : 'system'),
        engine: permAgent?.engine || 'Antigravity',
        text: '',
        approval: {
          reqId,
          kind: 'platform_admin_plan',
          cmd: String(perm.summary || preview?.summary || ''),
          done: false,
          ...(preview ? { adminPlanPreview: preview } : {}),
        },
        ts: typeof perm.createdAt === 'number' && perm.createdAt > 0 ? perm.createdAt : Date.now(),
      });
    }
  }

  if (!prevThread) return;
  const allAdminReceiptReqIds = new Set<string>();
  for (const msg of messages) {
    for (const rcpt of msg.adminReceipts ?? []) {
      if (rcpt.requestId) allAdminReceiptReqIds.add(rcpt.requestId);
    }
  }
  for (const pm of prevThread.messages) {
    if (pm.approval?.kind !== 'platform_admin_plan') continue;
    if (messages.some((m) => m.id === pm.id)) continue;
    const reqId = pm.approval.reqId || '';
    if (reqId && messages.some((m) => m.approval?.reqId === reqId)) continue;
    if (pm.approval.done) {
      messages.push(pm);
    } else if (reqId && allAdminReceiptReqIds.has(reqId)) {
      messages.push({ ...pm, approval: { ...pm.approval, done: true, decision: 'approved' } });
    } else if (
      liveTurn ||
      newAgents.some((a) => a.id === pm.from && (a.status === 'working' || a.status === 'waiting')) ||
      (typeof pm.ts === 'number' && Date.now() - pm.ts < 60_000)
    ) {
      messages.push(pm);
    }
  }
}

export function mapHostStateThreads(
  hostId: string,
  b: Record<string, unknown>,
  wsDefault: string,
  newAgents: Agent[],
  prevThreads: Thread[],
): Thread[] {
  const rawThreads = [...((b.threads as Array<Record<string, unknown>>) || [])].sort(cmpWireRawId);
  const activeByThread = new Map<string, Record<string, unknown>>();
  for (const turn of (b.activeTurns as Array<Record<string, unknown>>) || []) {
    const tRawId = String(turn.threadId || '');
    if (tRawId) activeByThread.set(tRawId, turn);
  }

  const prevThreadsById = new Map(prevThreads.map((th) => [th.id, th]));
  const activeAdminPermsByThread = new Map<string, Array<Record<string, unknown>>>();
  if (Array.isArray(b.activeAdminPermissions)) {
    for (const perm of b.activeAdminPermissions as Array<Record<string, unknown>>) {
      const ptid = String(perm.threadId || '').trim();
      if (!ptid) continue;
      const arr = activeAdminPermsByThread.get(ptid) ?? [];
      arr.push(perm);
      activeAdminPermsByThread.set(ptid, arr);
    }
  }

  const isEmergencyLightSync = b.syncMode === 'emergency_light';
  return rawThreads.map((t) => {
    const rawTid = String(t.id);
    const fullTid = `${hostId}:${rawTid}`;
    const prevThread = prevThreadsById.get(fullTid);
    const rawMsgs = (t.messages as Array<Record<string, unknown>>) || [];
    const historyPaged = typeof t.historyPaged === 'boolean' ? t.historyPaged : undefined;
    const totalMessages = typeof t.totalMessages === 'number' ? t.totalMessages : undefined;
    const wireHasMoreBefore = typeof t.hasMoreBefore === 'boolean' ? t.hasMoreBefore : undefined;
    const lastMessageId = typeof t.lastMessageId === 'number' && t.lastMessageId > 0 ? Math.floor(t.lastMessageId) : undefined;
    const lastMessageFrom = typeof t.lastMessageFrom === 'string' && t.lastMessageFrom ? t.lastMessageFrom : undefined;
    const lastMessagePreview = typeof t.lastMessagePreview === 'string' ? t.lastMessagePreview : undefined;
    const lastMessageAt = typeof t.lastMessageAt === 'number' && t.lastMessageAt > 0 ? t.lastMessageAt : undefined;
    const preserveCachedMessages =
      rawMsgs.length === 0 &&
      Boolean(prevThread && prevThread.messages.some((m) => !m.streaming)) &&
      (isEmergencyLightSync || (historyPaged === true && totalMessages !== 0));
    const messages: ChatMessage[] = preserveCachedMessages
      ? (prevThread?.messages ?? []).filter((m) => !m.streaming)
      : rawMsgs.map((m, idx) => mapWireMessage(hostId, rawTid, m, idx));
    const hasMoreBefore = preserveCachedMessages ? (prevThread?.hasMoreBefore ?? wireHasMoreBefore) : wireHasMoreBefore;

    const typing: string[] = [];
    const liveTurn = activeByThread.get(rawTid);
    if (liveTurn && liveTurn.agentId) {
      const fullAid = `${hostId}:${String(liveTurn.agentId)}`;
      typing.push(fullAid);
      const streamKey = `${fullTid}:${fullAid}`;
      const liveMsgId = streamingMsgId[streamKey] || `live_${rawTid}_${String(liveTurn.startedAt || Date.now())}`;
      streamingMsgId[streamKey] = liveMsgId;
      const liveReceipts = mapRelayReceiptsFromWire(hostId, liveTurn.relayReceipts);
      const liveAdminReceipts = mapAdminReceiptsFromWire(hostId, liveTurn.adminReceipts);
      messages.push({
        id: liveMsgId,
        from: fullAid,
        engine: liveTurn.engine ? toUIEngineKey(String(liveTurn.engine)) : 'Antigravity',
        text: String(liveTurn.text || ''),
        workLog: parseLiveTurnWorkLog(liveTurn.steps),
        citations: Array.isArray(liveTurn.citations) ? (liveTurn.citations as MemoryCitation[]) : undefined,
        ...(liveReceipts ? { relayReceipts: liveReceipts } : {}),
        ...(liveAdminReceipts ? { adminReceipts: liveAdminReceipts } : {}),
        streaming: true,
      });
    } else {
      const prevStreaming = prevThread?.messages.find((m) => m.streaming);
      const agentWorking =
        prevStreaming &&
        newAgents.some((a) => a.id === prevStreaming.from && (a.status === 'working' || a.status === 'waiting'));
      if (prevStreaming && agentWorking) {
        typing.push(prevStreaming.from);
        messages.push(prevStreaming);
      }
    }

    mergePendingAndRetainedAdminApprovals(hostId, t, activeAdminPermsByThread.get(rawTid), prevThread, newAgents, liveTurn, messages);

    const workflow = mapWorkflowFromWire(hostId, t.workflow);
    const wireRelayMaxTurns =
      typeof t.relayMaxTurns === 'number' && (t.relayMaxTurns > 0 || t.relayMaxTurns === -1) ? t.relayMaxTurns : undefined;
    const wireRelayCheckpoint = mapRelayCheckpointFromWire(t.relayCheckpoint);
    const wireRunMode = t.runMode === 'execution' || t.runMode === 'discussion' ? t.runMode : undefined;
    const wireRunStatus = parseThreadRunStatus(t.runStatus);
    const wireRunPausedReason = typeof t.runPausedReason === 'string' && t.runPausedReason.trim() ? t.runPausedReason.trim() : undefined;
    const wireRunHasSideEffect = typeof t.runHasSideEffect === 'boolean' ? t.runHasSideEffect : undefined;
    const wireAutopilot = parseThreadAutopilot(t.autopilot);
    const relayCheckpoint =
      wireRelayCheckpoint !== undefined ? wireRelayCheckpoint : prevThread?.relayCheckpoint !== undefined ? null : undefined;

    return {
      id: fullTid,
      rawId: rawTid,
      hostId,
      type: (t.type as 'dm' | 'group') || 'dm',
      name: String(t.name || ''),
      agentId: t.agentId ? `${hostId}:${String(t.agentId)}` : '',
      members: ((t.members as string[]) || []).map((m) => `${hostId}:${m}`),
      lead: t.leadAgentId ? `${hostId}:${String(t.leadAgentId)}` : '',
      workspaceId: t.workspaceId ? String(t.workspaceId) : undefined,
      workspace: String(t.workspacePath || wsDefault),
      isGitRepo: typeof t.isGitRepo === 'boolean' ? t.isGitRepo : undefined,
      changes: 0,
      writer: null,
      typing,
      ...(workflow ? { workflow } : {}),
      ...(wireRelayMaxTurns !== undefined ? { relayMaxTurns: wireRelayMaxTurns } : {}),
      ...(relayCheckpoint !== undefined ? { relayCheckpoint } : {}),
      ...(wireRunMode ? { runMode: wireRunMode } : {}),
      ...(wireRunStatus ? { runStatus: wireRunStatus } : {}),
      ...(wireRunPausedReason !== undefined ? { runPausedReason: wireRunPausedReason } : {}),
      ...(wireRunHasSideEffect !== undefined ? { runHasSideEffect: wireRunHasSideEffect } : {}),
      ...(wireAutopilot ? { autopilot: wireAutopilot } : {}),
      ...(historyPaged !== undefined ? { historyPaged } : {}),
      ...(totalMessages !== undefined ? { totalMessages } : {}),
      ...(hasMoreBefore !== undefined ? { hasMoreBefore } : {}),
      ...(lastMessageId !== undefined ? { lastMessageId } : {}),
      ...(lastMessageFrom !== undefined ? { lastMessageFrom } : {}),
      ...(lastMessagePreview !== undefined ? { lastMessagePreview } : {}),
      ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
      messages,
    };
  });
}
