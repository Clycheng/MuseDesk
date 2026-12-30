import { resolveAvatarGradIndex } from '@/lib/avatarIdentity';
import { normalizeAgentProfile, toUIEngineKey } from '@/lib/constants';
import { hostWS } from '@/lib/ws';
import {
  buildReadCursor,
  mergeReadCursor,
  parseWireReadCursors,
  reconcileReadStateOnHostSync,
  reconcileRemoteReadCursors,
} from '@musedesk/core';
import {
  loadHostReadState,
  loadHostSelectedWorkspaceId,
  saveHostReadState,
  scopedThreadKey,
  streamingMsgId,
  viewerState,
} from '@/stores/slices/storeHelpers';
import { reconcileSelectedWorkspaceId } from '@/features/sidebar/workspaceScope';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import {
  mapRelayCheckpointFromWire,
  mapRelayReceiptsFromWire,
  mapWireMessage,
  mapWireSkill,
  mapWorkflowFromWire,
  mergeContextHealth,
  mergeSkills,
} from '@/stores/slices/wireMappers';
import { mapAdminPlanPreviewFromWire, mapAdminReceiptsFromWire } from '@/stores/slices/adminMappers';
import { applyPendingDraftCounts, reconcilePendingDraftsForHost } from '@/stores/slices/wsDispatchDrafts';
import { clearLoadingMapsForHost, getMaxDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { parseThreadRunStatus } from '@/stores/slices/wsDispatchRuntime';
import type { QueuedMessageItem, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type {
  Agent,
  AgentProfile,
  ArchiveStats,
  ChatMessage,
  ContextHealth,
  MemoryCitation,
  RuntimeRecoveryCard,
  SharedDoc,
  Skill,
  Thread,
  ThreadMemoryState,
  WorkLogEntry,
  WorkspaceInfo,
} from '@/types/musedesk';

export function handleHostStateEnvelope(
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): void {
  const wsDefault = String(b.workspace || '主机工作区');
  const cmpRawId = (a: Record<string, unknown>, b: Record<string, unknown>) => {
    const ka = String(a.id || '');
    const kb = String(b.id || '');
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  };
  const rawAgents = [...((b.agents as Array<Record<string, unknown>>) || [])].sort(cmpRawId);
  const rawThreads = [...((b.threads as Array<Record<string, unknown>>) || [])].sort(cmpRawId);
  const rawActiveTurns = (b.activeTurns as Array<Record<string, unknown>>) || [];
  const activeByThread = new Map<string, Record<string, unknown>>();
  for (const turn of rawActiveTurns) {
    const tRawId = String(turn.threadId || '');
    if (tRawId) activeByThread.set(tRawId, turn);
  }

  const newAgents: Agent[] = rawAgents.map((a) => {
    const parsedProfile = normalizeAgentProfile(a.profile as AgentProfile | undefined);
    const rawTrusted = Array.isArray(a.trustedRelayTargets)
      ? (a.trustedRelayTargets as unknown[])
          .map((tid) => String(tid || '').trim())
          .filter(Boolean)
          .map((tid) => scopedThreadKey(hostId, tid))
      : [];
    return {
      id: `${hostId}:${String(a.id)}`,
      rawId: String(a.id),
      hostId,
      name: String(a.name || 'Agent'),
      role: String(a.role || '开发助手'),
      engine: a.engine ? toUIEngineKey(String(a.engine)) : 'Antigravity',
      grad: resolveAvatarGradIndex(String(a.id || ''), parsedProfile?.grad),
      workspace: String(a.workspacePath || wsDefault),
      permissionMode:
        a.permissionMode === 'ask' ? 'ask' : a.permissionMode === 'readonly' ? 'readonly' : 'auto',
      status: (a.status as Agent['status']) || 'idle',
      ...(parsedProfile ? { profile: parsedProfile } : {}),
      ...(rawTrusted.length > 0 ? { trustedRelayTargets: rawTrusted } : {}),
      ...(a.isPlatformAdmin ? { isPlatformAdmin: true } : {}),
    };
  });

  const prevThreadsById = new Map(get().threads.map((th) => [th.id, th]));
  const rawActiveAdminPerms = Array.isArray(b.activeAdminPermissions)
    ? (b.activeAdminPermissions as Array<Record<string, unknown>>)
    : [];
  const activeAdminPermsByThread = new Map<string, Array<Record<string, unknown>>>();
  for (const perm of rawActiveAdminPerms) {
    const ptid = String(perm.threadId || '').trim();
    if (!ptid) continue;
    const arr = activeAdminPermsByThread.get(ptid) ?? [];
    arr.push(perm);
    activeAdminPermsByThread.set(ptid, arr);
  }

  const isEmergencyLightSync = b.syncMode === 'emergency_light';
  const newThreads: Thread[] = rawThreads.map((t) => {
    const rawTid = String(t.id);
    const fullTid = `${hostId}:${rawTid}`;
    const prevThread = prevThreadsById.get(fullTid);
    const rawMsgs = (t.messages as Array<Record<string, unknown>>) || [];
    const historyPaged = typeof t.historyPaged === 'boolean' ? t.historyPaged : undefined;
    const totalMessages = typeof t.totalMessages === 'number' ? t.totalMessages : undefined;
    const wireHasMoreBefore = typeof t.hasMoreBefore === 'boolean' ? t.hasMoreBefore : undefined;
    const lastMessageId =
      typeof t.lastMessageId === 'number' && t.lastMessageId > 0 ? Math.floor(t.lastMessageId) : undefined;
    const lastMessageFrom =
      typeof t.lastMessageFrom === 'string' && t.lastMessageFrom ? t.lastMessageFrom : undefined;
    const lastMessagePreview =
      typeof t.lastMessagePreview === 'string' ? t.lastMessagePreview : undefined;
    const lastMessageAt =
      typeof t.lastMessageAt === 'number' && t.lastMessageAt > 0 ? t.lastMessageAt : undefined;
    const preserveCachedMessages =
      rawMsgs.length === 0 &&
      Boolean(prevThread && prevThread.messages.some((m) => !m.streaming)) &&
      (isEmergencyLightSync || (historyPaged === true && totalMessages !== 0));
    const messages: ChatMessage[] = preserveCachedMessages
      ? (prevThread?.messages ?? []).filter((m) => !m.streaming)
      : rawMsgs.map((m, idx) => mapWireMessage(hostId, rawTid, m, idx));
    const hasMoreBefore = preserveCachedMessages
      ? (prevThread?.hasMoreBefore ?? wireHasMoreBefore)
      : wireHasMoreBefore;

    const typing: string[] = [];
    const liveTurn = activeByThread.get(rawTid);
    if (liveTurn && liveTurn.agentId) {
      const fullAid = `${hostId}:${String(liveTurn.agentId)}`;
      typing.push(fullAid);
      const streamKey = `${fullTid}:${fullAid}`;
      const liveMsgId = streamingMsgId[streamKey] || `live_${rawTid}_${String(liveTurn.startedAt || Date.now())}`;
      streamingMsgId[streamKey] = liveMsgId;
      let parsedWorkLog: WorkLogEntry[] | undefined;
      if (typeof liveTurn.steps === 'string' && liveTurn.steps.trim().startsWith('[')) {
        try {
          const arr = JSON.parse(liveTurn.steps) as Array<Record<string, unknown>>;
          if (Array.isArray(arr) && arr.length > 0) {
            parsedWorkLog = arr.map((s, i) => ({
              id: String(s.id || `step_${i}`),
              name: String(s.name || 'tool'),
              summary: String(s.summary || s.name || ''),
              status: (s.status as WorkLogEntry['status']) || 'running',
              ts: Number(s.ts || Date.now()),
            }));
          }
        } catch {
          // ignore malformed steps JSON
        }
      }
      const liveReceipts = mapRelayReceiptsFromWire(hostId, liveTurn.relayReceipts);
      const liveAdminReceipts = mapAdminReceiptsFromWire(hostId, liveTurn.adminReceipts);
      messages.push({
        id: liveMsgId,
        from: fullAid,
        engine: liveTurn.engine ? toUIEngineKey(String(liveTurn.engine)) : 'Antigravity',
        text: String(liveTurn.text || ''),
        workLog: parsedWorkLog,
        citations: Array.isArray(liveTurn.citations) ? (liveTurn.citations as MemoryCitation[]) : undefined,
        ...(liveReceipts ? { relayReceipts: liveReceipts } : {}),
        ...(liveAdminReceipts ? { adminReceipts: liveAdminReceipts } : {}),
        streaming: true,
      });
    } else {
      const prev = prevThreadsById.get(fullTid);
      const prevStreaming = prev?.messages.find((m) => m.streaming);
      const agentWorking =
        prevStreaming &&
        newAgents.some((a) => a.id === prevStreaming.from && (a.status === 'working' || a.status === 'waiting'));
      if (prevStreaming && agentWorking) {
        typing.push(prevStreaming.from);
        messages.push(prevStreaming);
      }
    }

    const pendingAdminPerms = activeAdminPermsByThread.get(rawTid);
    if (pendingAdminPerms && pendingAdminPerms.length > 0) {
      for (const perm of pendingAdminPerms) {
        const reqId = String(perm.requestId || '').trim();
        if (!reqId) continue;
        if (messages.some((m) => m.approval?.reqId === reqId)) continue;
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

    const prevThreadForAdmin = prevThreadsById.get(fullTid);
    if (prevThreadForAdmin) {
      const allAdminReceiptReqIds = new Set<string>();
      for (const msg of messages) {
        for (const rcpt of msg.adminReceipts ?? []) {
          if (rcpt.requestId) allAdminReceiptReqIds.add(rcpt.requestId);
        }
      }
      for (const pm of prevThreadForAdmin.messages) {
        if (pm.approval?.kind !== 'platform_admin_plan') continue;
        if (messages.some((m) => m.id === pm.id)) continue;
        const reqId = pm.approval.reqId || '';
        if (reqId && messages.some((m) => m.approval?.reqId === reqId)) continue;
        if (pm.approval.done) {
          messages.push(pm);
        } else if (reqId && allAdminReceiptReqIds.has(reqId)) {
          messages.push({
            ...pm,
            approval: { ...pm.approval, done: true, decision: 'approved' },
          });
        } else if (
          liveTurn ||
          newAgents.some((a) => a.id === pm.from && (a.status === 'working' || a.status === 'waiting')) ||
          (typeof pm.ts === 'number' && Date.now() - pm.ts < 60_000)
        ) {
          messages.push(pm);
        }
      }
    }

    const workflow = mapWorkflowFromWire(hostId, t.workflow);
    const wireRelayMaxTurns =
      typeof t.relayMaxTurns === 'number' && (t.relayMaxTurns > 0 || t.relayMaxTurns === -1)
        ? t.relayMaxTurns
        : undefined;
    const wireRelayCheckpoint = mapRelayCheckpointFromWire(t.relayCheckpoint);
    const wireRunMode =
      t.runMode === 'execution' || t.runMode === 'discussion'
        ? (t.runMode as 'execution' | 'discussion')
        : undefined;
    const wireRunStatus = parseThreadRunStatus(t.runStatus);
    const wireRunPausedReason =
      typeof t.runPausedReason === 'string' && t.runPausedReason.trim() ? t.runPausedReason.trim() : undefined;
    const wireRunHasSideEffect = typeof t.runHasSideEffect === 'boolean' ? t.runHasSideEffect : undefined;
    const relayCheckpoint =
      wireRelayCheckpoint !== undefined
        ? wireRelayCheckpoint
        : prevThreadForAdmin && prevThreadForAdmin.relayCheckpoint !== undefined
          ? null
          : undefined;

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

  const mergedAgents = [...get().agents.filter((a) => a.hostId !== hostId), ...newAgents];
  const mergedThreads = [...get().threads.filter((t) => t.hostId !== hostId), ...newThreads];
  const curActive = get().activeThreadId;
  const pendingTid = get().pendingSelectThreadId;
  const pendingHit = pendingTid && get().activeHostId === hostId && mergedThreads.some((t) => t.id === pendingTid);
  const stillValid = curActive && mergedThreads.some((t) => t.id === curActive && t.hostId === get().activeHostId);
  const first =
    mergedThreads.find((t) => t.type === 'group' && t.hostId === hostId) ??
    mergedThreads.find((t) => t.hostId === hostId) ??
    null;

  const newThreadById = new Map(newThreads.map((t) => [t.id, t]));
  const reconciledRecovery: Record<string, RuntimeRecoveryCard | null> = {};
  for (const [tid, card] of Object.entries(get().runtimeRecoveryByThread || {})) {
    if (!tid.startsWith(`${hostId}:`)) {
      reconciledRecovery[tid] = card;
      continue;
    }
    const synced = newThreadById.get(tid);
    if (card && synced && synced.runStatus === 'awaiting_approval') {
      reconciledRecovery[tid] = card;
    }
  }

  let finalMergedThreads = mergedThreads;
  let nextPendingDraftsByHost = get().pendingDraftsByHost ?? {};
  if (Array.isArray(b.pendingDrafts)) {
    const rec = reconcilePendingDraftsForHost(hostId, b.pendingDrafts, nextPendingDraftsByHost, mergedThreads);
    nextPendingDraftsByHost = rec.pendingDraftsByHost;
    finalMergedThreads = rec.threads;
  } else {
    finalMergedThreads = applyPendingDraftCounts(mergedThreads, hostId, nextPendingDraftsByHost[hostId] ?? []);
  }

  const patch: Partial<WorkspaceStore> = {
    agents: mergedAgents,
    threads: finalMergedThreads,
    pendingDraftsByHost: nextPendingDraftsByHost,
    runtimeRecoveryByThread: reconciledRecovery,
    creatingAgent: false,
    activeThreadId: pendingHit
      ? pendingTid
      : get().activeHostId === hostId && !stillValid
        ? first
          ? first.id
          : null
        : curActive,
    ...(pendingHit ? { pendingSelectThreadId: null } : {}),
  };
  if (Array.isArray(b.workspaces)) {
    const nextWorkspaces = b.workspaces as WorkspaceInfo[];
    patch.workspaces = nextWorkspaces;
    if (get().activeHostId === hostId) {
      const currentSelected = get().selectedWorkspaceId;
      const candidate =
        currentSelected && currentSelected !== 'all'
          ? currentSelected
          : loadHostSelectedWorkspaceId(hostId);
      patch.selectedWorkspaceId = reconcileSelectedWorkspaceId(candidate, nextWorkspaces);
    }
  }
  if (b.archiveStats && typeof b.archiveStats === 'object') patch.archiveStats = b.archiveStats as ArchiveStats;
  if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
  if (Array.isArray(b.skills)) {
    const localSkills = (b.skills as unknown[]).map(mapWireSkill).filter((x): x is Skill => x !== null);
    const cloudOnly = get().skills.filter((s) => s.source !== 'official' && !s.mountedEngines);
    patch.skills = mergeSkills(cloudOnly, localSkills);
  }
  if (b.queuedMessages && typeof b.queuedMessages === 'object') {
    const nextQueues: Record<string, QueuedMessageItem[]> = {};
    for (const [k, v] of Object.entries(get().queuedMessages)) {
      if (!k.startsWith(`${hostId}:`)) nextQueues[k] = v;
    }
    for (const [rawTid, rawItems] of Object.entries(b.queuedMessages as Record<string, unknown>)) {
      if (Array.isArray(rawItems) && rawItems.length > 0) {
        nextQueues[`${hostId}:${rawTid}`] = rawItems as QueuedMessageItem[];
      }
    }
    patch.queuedMessages = nextQueues;
  }
  if (b.contextHealth && typeof b.contextHealth === 'object') {
    const nextMemories: Record<string, ThreadMemoryState> = { ...get().threadMemories };
    for (const [rawTid, rawHealth] of Object.entries(b.contextHealth as Record<string, unknown>)) {
      if (!rawTid || !rawHealth || typeof rawHealth !== 'object') continue;
      const fullTid = scopedThreadKey(hostId, rawTid);
      const existing = nextMemories[fullTid];
      nextMemories[fullTid] = {
        threadId: rawTid,
        items: existing?.items ?? [],
        epochs: existing?.epochs ?? [],
        health: mergeContextHealth(rawTid, existing?.health, rawHealth as Partial<ContextHealth>),
      };
    }
    patch.threadMemories = nextMemories;
  }

  if (get().activeHostId === hostId) {
    const userId = get().user?.id;
    const hostKey = `${userId || 'self-hosted'}:${hostId}`;
    const alreadyHydrated = get().readStateHydratedHostKey === hostKey;
    const baseLoaded = alreadyHydrated
      ? { map: get().readState, persisted: true }
      : loadHostReadState(userId, hostId);
    const remoteCursors = parseWireReadCursors(b.readCursors, (rawTid) => scopedThreadKey(hostId, rawTid));
    const hasRemote = Object.keys(remoteCursors).length > 0;
    const baseMerged = hasRemote ? reconcileRemoteReadCursors(baseLoaded.map, remoteCursors) : baseLoaded.map;
    const reconciled = reconcileReadStateOnHostSync(newThreads, baseMerged, baseLoaded.persisted || hasRemote);
    const resolvedActiveTid = patch.activeThreadId as string | null;
    const readingActive =
      Boolean(resolvedActiveTid) &&
      viewerState.visible &&
      (typeof document === 'undefined' || !document.hidden) &&
      viewerState.atBottom;
    if (resolvedActiveTid && readingActive) {
      const activeT = newThreads.find((t) => t.id === resolvedActiveTid);
      if (activeT) {
        reconciled[resolvedActiveTid] = mergeReadCursor(reconciled[resolvedActiveTid], buildReadCursor(activeT)) ?? buildReadCursor(activeT);
      }
    }
    saveHostReadState(userId, hostId, reconciled);
    patch.readState = reconciled;
    patch.readStateHydratedHostKey = hostKey;
  }

  const wireAccessRole = b.accessRole === 'member' ? 'member' : b.accessRole === 'owner' ? 'owner' : undefined;
  const wireAccessMode =
    b.accessMode === 'isolated_tenant' || b.isIsolatedTenant === true
      ? ('isolated_tenant' as const)
      : b.accessMode === 'shared_scope'
        ? ('shared_scope' as const)
        : undefined;
  const wireTenantId = typeof b.tenantId === 'string' && b.tenantId.trim() ? b.tenantId.trim() : undefined;
  if (wireAccessRole || wireAccessMode || wireTenantId) {
    patch.hosts = get().hosts.map((h) =>
      h.id === hostId
        ? {
            ...h,
            ...(wireAccessRole ? { accessRole: wireAccessRole } : {}),
            ...(wireAccessMode ? { accessMode: wireAccessMode } : {}),
            ...(wireTenantId ? { tenantId: wireTenantId } : {}),
          }
        : h,
    );
  }

  set(patch);
  clearLoadingMapsForHost(hostId, get, set);
  const resolvedActiveTid = patch.activeThreadId as string | null;
  if (resolvedActiveTid) {
    const activeT = finalMergedThreads.find((t) => t.id === resolvedActiveTid && t.hostId === hostId);
    if (activeT?.historyPaged === true) {
      const nonStreaming = activeT.messages.filter((m) => !m.streaming);
      const maxDbId = getMaxDbId(nonStreaming);
      if (maxDbId > 0) {
        get().fetchThreadMessages(activeT.id, { afterId: maxDbId, limit: 50 });
      } else if (nonStreaming.length === 0 && (activeT.totalMessages === undefined || activeT.totalMessages > 0)) {
        get().fetchThreadMessages(activeT.id, { limit: 30 });
      } else if (nonStreaming.length > 0 && (activeT.totalMessages ?? 0) > 0) {
        get().fetchThreadMessages(activeT.id, { limit: 30 });
      }
    }
  }
  if (b.syncMode === 'emergency_light') {
    const notice = typeof b.syncNotice === 'string' && b.syncNotice.trim() ? b.syncNotice.trim() : '已进入轻量保活同步模式以防止断连';
    get().flash(notice);
  }
  const activeHost = get().hosts.find((h) => h.id === hostId);
  const isMemberView = b.accessRole === 'member' || activeHost?.accessRole === 'member';
  if (!isMemberView) {
    hostWS.send('agent.genesis.status', '', '', {});
  } else if (isIsolatedTenantHost(activeHost)) {
    hostWS.send('engines.list', '', '', {});
  }
}
