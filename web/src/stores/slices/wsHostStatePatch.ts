import {
  buildReadCursor,
  mergeReadCursor,
  parseWireReadCursors,
  reconcileReadStateOnHostSync,
  reconcileRemoteReadCursors,
} from '@musedesk/core';
import { reconcileSelectedWorkspaceId } from '@/features/sidebar/workspaceScope';
import {
  loadHostReadState,
  loadHostSelectedWorkspaceId,
  saveHostReadState,
  scopedThreadKey,
  viewerState,
} from '@/stores/slices/storeHelpers';
import { mapWireSkill, mergeContextHealth, mergeSkills } from '@/stores/slices/wireMappers';
import { applyPendingDraftCounts, reconcilePendingDraftsForHost } from '@/stores/slices/wsDispatchDrafts';
import type { QueuedMessageItem, WorkspaceStore } from '@/stores/slices/types';
import type {
  Agent,
  ArchiveStats,
  ContextHealth,
  RuntimeRecoveryCard,
  SharedDoc,
  Skill,
  Thread,
  ThreadMemoryState,
  WorkspaceInfo,
} from '@/types/musedesk';

export interface HostStatePatchResult {
  patch: Partial<WorkspaceStore>;
  finalMergedThreads: Thread[];
}

export function buildHostStatePatch(
  hostId: string,
  b: Record<string, unknown>,
  newAgents: Agent[],
  newThreads: Thread[],
  state: WorkspaceStore,
): HostStatePatchResult {
  const mergedAgents = [...state.agents.filter((a) => a.hostId !== hostId), ...newAgents];
  const mergedThreads = [...state.threads.filter((t) => t.hostId !== hostId), ...newThreads];
  const curActive = state.activeThreadId;
  const pendingTid = state.pendingSelectThreadId;
  const pendingHit = pendingTid && state.activeHostId === hostId && mergedThreads.some((t) => t.id === pendingTid);
  const stillValid = curActive && mergedThreads.some((t) => t.id === curActive && t.hostId === state.activeHostId);
  const first =
    mergedThreads.find((t) => t.type === 'group' && t.hostId === hostId) ??
    mergedThreads.find((t) => t.hostId === hostId) ??
    null;

  const newThreadById = new Map(newThreads.map((t) => [t.id, t]));
  const reconciledRecovery: Record<string, RuntimeRecoveryCard | null> = {};
  for (const [tid, card] of Object.entries(state.runtimeRecoveryByThread || {})) {
    if (!tid.startsWith(`${hostId}:`)) {
      reconciledRecovery[tid] = card;
    } else if (card && newThreadById.get(tid)?.runStatus === 'awaiting_approval') {
      reconciledRecovery[tid] = card;
    }
  }

  let finalMergedThreads = mergedThreads;
  let nextPendingDraftsByHost = state.pendingDraftsByHost ?? {};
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
    activeThreadId: pendingHit ? pendingTid : state.activeHostId === hostId && !stillValid ? (first ? first.id : null) : curActive,
    ...(pendingHit ? { pendingSelectThreadId: null } : {}),
  };

  if (Array.isArray(b.workspaces)) {
    const nextWorkspaces = b.workspaces as WorkspaceInfo[];
    patch.workspaces = nextWorkspaces;
    if (state.activeHostId === hostId) {
      const candidate =
        state.selectedWorkspaceId && state.selectedWorkspaceId !== 'all'
          ? state.selectedWorkspaceId
          : loadHostSelectedWorkspaceId(hostId);
      patch.selectedWorkspaceId = reconcileSelectedWorkspaceId(candidate, nextWorkspaces);
    }
  }
  if (b.archiveStats && typeof b.archiveStats === 'object') patch.archiveStats = b.archiveStats as ArchiveStats;
  if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
  if (Array.isArray(b.skills)) {
    const localSkills = (b.skills as unknown[]).map(mapWireSkill).filter((x): x is Skill => x !== null);
    const cloudOnly = state.skills.filter((s) => s.source !== 'official' && !s.mountedEngines);
    patch.skills = mergeSkills(cloudOnly, localSkills);
  }
  if (b.queuedMessages && typeof b.queuedMessages === 'object') {
    const nextQueues: Record<string, QueuedMessageItem[]> = {};
    for (const [k, v] of Object.entries(state.queuedMessages)) {
      if (!k.startsWith(`${hostId}:`)) nextQueues[k] = v;
    }
    for (const [rawTid, rawItems] of Object.entries(b.queuedMessages as Record<string, unknown>)) {
      if (Array.isArray(rawItems) && rawItems.length > 0) nextQueues[`${hostId}:${rawTid}`] = rawItems as QueuedMessageItem[];
    }
    patch.queuedMessages = nextQueues;
  }
  if (b.contextHealth && typeof b.contextHealth === 'object') {
    const nextMemories: Record<string, ThreadMemoryState> = { ...state.threadMemories };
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

  if (state.activeHostId === hostId) {
    const userId = state.user?.id;
    const hostKey = `${userId || 'self-hosted'}:${hostId}`;
    const baseLoaded =
      state.readStateHydratedHostKey === hostKey
        ? { map: state.readState, persisted: true }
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
        reconciled[resolvedActiveTid] =
          mergeReadCursor(reconciled[resolvedActiveTid], buildReadCursor(activeT)) ?? buildReadCursor(activeT);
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
    patch.hosts = state.hosts.map((h) =>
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

  return { patch, finalMergedThreads };
}
