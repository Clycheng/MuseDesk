import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { DraftPlanItem, Thread } from '@/types/musedesk';

export type DraftActionBusyState = 'approving' | 'rejecting';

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

export function clearBusyId(
  busyMap: Record<string, DraftActionBusyState>,
  draftId: string,
): Record<string, DraftActionBusyState> {
  if (!draftId || !busyMap[draftId]) return busyMap;
  const next = { ...busyMap };
  delete next[draftId];
  return next;
}

export function upsertPendingDraft(prev: readonly DraftPlanItem[], draft: DraftPlanItem): DraftPlanItem[] {
  return draft.status === 'pending'
    ? [draft, ...prev.filter((d) => d.id !== draft.id)]
    : prev.filter((d) => d.id !== draft.id);
}

export function removeDraftById(prev: readonly DraftPlanItem[], draftId: string): DraftPlanItem[] {
  return draftId ? prev.filter((d) => d.id !== draftId) : [...prev];
}

export function mergeWorkspaceDraftList(
  prev: readonly DraftPlanItem[],
  rawDrafts: unknown[],
  hostId: string,
  wsFilter: string,
): DraftPlanItem[] {
  const incoming = rawDrafts
    .map((item) => parseDraftPlanItem(item, hostId))
    .filter((d): d is DraftPlanItem => Boolean(d && d.status === 'pending'));
  const nextList = wsFilter ? [...incoming, ...prev.filter((d) => d.workspaceId !== wsFilter)] : incoming;
  nextList.sort((a, b) => b.createdAt - a.createdAt);
  return nextList;
}
