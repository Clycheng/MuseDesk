import { hostWS } from '@/lib/ws';
import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { DraftPlanItem, Thread, WsEnvelope } from '@/types/musedesk';

export type DraftActionBusyState = 'approving' | 'rejecting';
export type DraftActionsSlice = Pick<WorkspaceStore, 'approveDraftPlan' | 'rejectDraftPlan'>;

function normalizeDraftStatus(raw: unknown): DraftPlanItem['status'] {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'approved' || s === 'rejected' || s === 'expired') return s;
  return 'pending';
}

export function parseDraftPlanItem(raw: unknown, hostId: string): DraftPlanItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  if (!id) return null;
  return {
    id,
    hostId,
    workspaceId: String(r.workspaceId || '').trim(),
    sourceThreadId: String(r.sourceThreadId || '').trim(),
    evalRunId: typeof r.evalRunId === 'string' && r.evalRunId.trim() ? r.evalRunId.trim() : undefined,
    title: String(r.title || '').trim() || '方案草案',
    payloadJson: String(r.payloadJson || ''),
    payloadHash: String(r.payloadHash || '').trim(),
    kickoffPrompt: typeof r.kickoffPrompt === 'string' ? r.kickoffPrompt : undefined,
    status: normalizeDraftStatus(r.status),
    ownerNote: typeof r.ownerNote === 'string' && r.ownerNote ? r.ownerNote : undefined,
    kickoffDispatched: typeof r.kickoffDispatched === 'boolean' ? r.kickoffDispatched : undefined,
    createdGroupId: typeof r.createdGroupId === 'string' && r.createdGroupId ? r.createdGroupId : undefined,
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
    decidedAt: typeof r.decidedAt === 'number' && r.decidedAt > 0 ? r.decidedAt : undefined,
  };
}

export function applyPendingDraftCounts(
  threads: Thread[],
  hostId: string,
  hostPendingDrafts: DraftPlanItem[],
): Thread[] {
  const counts = new Map<string, number>();
  for (const d of hostPendingDrafts) {
    if (d.status !== 'pending' || !d.sourceThreadId) continue;
    const fullTid = scopedThreadKey(hostId, d.sourceThreadId);
    counts.set(fullTid, (counts.get(fullTid) ?? 0) + 1);
  }
  let changed = false;
  const next = threads.map((t) => {
    if (t.hostId !== hostId) return t;
    const nextCount = counts.get(t.id) ?? 0;
    const prevCount = t.pendingDraftCount ?? 0;
    if (nextCount === prevCount) return t;
    changed = true;
    return { ...t, pendingDraftCount: nextCount };
  });
  return changed ? next : threads;
}

export function reconcilePendingDraftsForHost(
  hostId: string,
  rawDrafts: unknown,
  currentByHost: Record<string, DraftPlanItem[]>,
  threads: Thread[],
): { pendingDraftsByHost: Record<string, DraftPlanItem[]>; threads: Thread[] } {
  const parsed: DraftPlanItem[] = [];
  if (Array.isArray(rawDrafts)) {
    for (const item of rawDrafts) {
      const d = parseDraftPlanItem(item, hostId);
      if (d && d.status === 'pending') parsed.push(d);
    }
  }
  parsed.sort((a, b) => b.createdAt - a.createdAt);
  const nextByHost = { ...currentByHost, [hostId]: parsed };
  const nextThreads = applyPendingDraftCounts(threads, hostId, parsed);
  return { pendingDraftsByHost: nextByHost, threads: nextThreads };
}

function clearBusyId(
  busyMap: Record<string, DraftActionBusyState>,
  draftId: string,
): Record<string, DraftActionBusyState> {
  if (!draftId || !busyMap[draftId]) return busyMap;
  const next = { ...busyMap };
  delete next[draftId];
  return next;
}

export function handleDraftEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'draft.created') {
    const draft = parseDraftPlanItem(b.draft, hostId);
    if (!draft || draft.status !== 'pending') return true;
    const prev = get().pendingDraftsByHost[hostId] ?? [];
    const nextList = [draft, ...prev.filter((d) => d.id !== draft.id)];
    const nextThreads = applyPendingDraftCounts(get().threads, hostId, nextList);
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      threads: nextThreads,
    });
    const fullTid = draft.sourceThreadId ? scopedThreadKey(hostId, draft.sourceThreadId) : '';
    if (fullTid && get().activeThreadId !== fullTid) {
      get().flash(`有待批准草案：${draft.title}`);
    }
    return true;
  }

  if (env.type === 'draft.updated') {
    const draft = parseDraftPlanItem(b.draft, hostId);
    if (!draft) return true;
    const prev = get().pendingDraftsByHost[hostId] ?? [];
    const nextList =
      draft.status === 'pending'
        ? [draft, ...prev.filter((d) => d.id !== draft.id)]
        : prev.filter((d) => d.id !== draft.id);
    const nextThreads = applyPendingDraftCounts(get().threads, hostId, nextList);
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      draftActionBusyById: clearBusyId(get().draftActionBusyById, draft.id),
      threads: nextThreads,
    });
    return true;
  }

  if (env.type === 'draft.list.result') {
    if (!b.ok || !Array.isArray(b.drafts)) return true;
    const wsFilter = String(b.workspaceId || '').trim();
    const prev = get().pendingDraftsByHost[hostId] ?? [];
    const incoming = b.drafts
      .map((item) => parseDraftPlanItem(item, hostId))
      .filter((d): d is DraftPlanItem => Boolean(d && d.status === 'pending'));
    const nextList = wsFilter
      ? [...incoming, ...prev.filter((d) => d.workspaceId !== wsFilter)]
      : incoming;
    nextList.sort((a, b2) => b2.createdAt - a.createdAt);
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      threads: applyPendingDraftCounts(get().threads, hostId, nextList),
    });
    return true;
  }

  if (env.type === 'draft.approve.result') {
    const resObj = (b.result && typeof b.result === 'object' ? b.result : {}) as Record<string, unknown>;
    const draftId = String(resObj.draftId || b.draftId || '').trim();
    if (!b.ok) {
      const nextBusy = draftId ? clearBusyId(get().draftActionBusyById, draftId) : {};
      set({ draftActionBusyById: nextBusy });
      get().flash(`草案批准失败：${String(b.error || '请刷新重试')}`);
      return true;
    }
    const prev = get().pendingDraftsByHost[hostId] ?? [];
    const nextList = draftId ? prev.filter((d) => d.id !== draftId) : prev;
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      draftActionBusyById: clearBusyId(get().draftActionBusyById, draftId),
      threads: applyPendingDraftCounts(get().threads, hostId, nextList),
    });
    const createdGroupId = String(resObj.createdGroupId || '').trim();
    if (createdGroupId) {
      const fullGid = scopedThreadKey(hostId, createdGroupId);
      if (get().threads.some((t) => t.id === fullGid)) {
        get().selectThread(fullGid);
      } else {
        set({ pendingSelectThreadId: fullGid });
      }
    }
    get().flash('已批准方案草案并生效');
    return true;
  }

  if (env.type === 'draft.reject.result') {
    const draftId = String(b.draftId || '').trim();
    if (!b.ok) {
      const nextBusy = draftId ? clearBusyId(get().draftActionBusyById, draftId) : {};
      set({ draftActionBusyById: nextBusy });
      get().flash(`驳回失败：${String(b.error || '请刷新重试')}`);
      return true;
    }
    const prev = get().pendingDraftsByHost[hostId] ?? [];
    const nextList = draftId ? prev.filter((d) => d.id !== draftId) : prev;
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      draftActionBusyById: clearBusyId(get().draftActionBusyById, draftId),
      threads: applyPendingDraftCounts(get().threads, hostId, nextList),
    });
    get().flash('已驳回该方案草案');
    return true;
  }

  return false;
}

export function createDraftActionsSlice(set: StoreSet, get: StoreGet): DraftActionsSlice {
  return {
    approveDraftPlan: (draftId, ownerNote) => {
      const hostId = get().activeHostId;
      if (!hostId || !draftId) return false;
      const draft = (get().pendingDraftsByHost[hostId] ?? []).find((d) => d.id === draftId);
      if (!draft || get().draftActionBusyById[draftId]) return false;
      const ok = hostWS.send('draft.approve', draft.sourceThreadId || '', '', {
        draftId: draft.id,
        workspaceId: draft.workspaceId,
        payloadHash: draft.payloadHash,
        ...(ownerNote?.trim() ? { ownerNote: ownerNote.trim() } : {}),
      });
      if (!ok) {
        get().flash('当前节点未连接，暂时无法提交审批');
        return false;
      }
      set({
        draftActionBusyById: { ...get().draftActionBusyById, [draftId]: 'approving' },
      });
      return true;
    },

    rejectDraftPlan: (draftId, ownerNote) => {
      const hostId = get().activeHostId;
      if (!hostId || !draftId) return false;
      const draft = (get().pendingDraftsByHost[hostId] ?? []).find((d) => d.id === draftId);
      if (!draft || get().draftActionBusyById[draftId]) return false;
      const ok = hostWS.send('draft.reject', draft.sourceThreadId || '', '', {
        draftId: draft.id,
        workspaceId: draft.workspaceId,
        ...(ownerNote?.trim() ? { ownerNote: ownerNote.trim() } : {}),
      });
      if (!ok) {
        get().flash('当前节点未连接，暂时无法驳回');
        return false;
      }
      set({
        draftActionBusyById: { ...get().draftActionBusyById, [draftId]: 'rejecting' },
      });
      return true;
    },
  };
}
