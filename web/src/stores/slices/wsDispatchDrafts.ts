import { hostWS } from '@/lib/ws';
import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type { WsEnvelope } from '@/types/musedesk';
import {
  applyPendingDraftCounts,
  clearBusyId,
  mergeWorkspaceDraftList,
  parseDraftPlanItem,
  removeDraftById,
  upsertPendingDraft,
} from './wsDraftHelpers';

export {
  applyPendingDraftCounts,
  parseDraftPlanItem,
  reconcilePendingDraftsForHost,
  type DraftActionBusyState,
} from './wsDraftHelpers';

export type DraftActionsSlice = Pick<WorkspaceStore, 'approveDraftPlan' | 'rejectDraftPlan'>;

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
    const nextList = upsertPendingDraft(get().pendingDraftsByHost[hostId] ?? [], draft);
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      threads: applyPendingDraftCounts(get().threads, hostId, nextList),
    });
    const fullTid = draft.sourceThreadId ? scopedThreadKey(hostId, draft.sourceThreadId) : '';
    if (fullTid && get().activeThreadId !== fullTid) get().flash(`有待批准草案：${draft.title}`);
    return true;
  }

  if (env.type === 'draft.updated') {
    const draft = parseDraftPlanItem(b.draft, hostId);
    if (!draft) return true;
    const nextList = upsertPendingDraft(get().pendingDraftsByHost[hostId] ?? [], draft);
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      draftActionBusyById: clearBusyId(get().draftActionBusyById, draft.id),
      threads: applyPendingDraftCounts(get().threads, hostId, nextList),
    });
    return true;
  }

  if (env.type === 'draft.list.result') {
    if (!b.ok || !Array.isArray(b.drafts)) return true;
    const wsFilter = String(b.workspaceId || '').trim();
    const nextList = mergeWorkspaceDraftList(get().pendingDraftsByHost[hostId] ?? [], b.drafts, hostId, wsFilter);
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
      set({ draftActionBusyById: draftId ? clearBusyId(get().draftActionBusyById, draftId) : {} });
      get().flash(`草案批准失败：${String(b.error || '请刷新重试')}`);
      return true;
    }
    const nextList = removeDraftById(get().pendingDraftsByHost[hostId] ?? [], draftId);
    set({
      pendingDraftsByHost: { ...get().pendingDraftsByHost, [hostId]: nextList },
      draftActionBusyById: clearBusyId(get().draftActionBusyById, draftId),
      threads: applyPendingDraftCounts(get().threads, hostId, nextList),
    });
    const createdGroupId = String(resObj.createdGroupId || '').trim();
    if (createdGroupId) {
      const fullGid = scopedThreadKey(hostId, createdGroupId);
      if (get().threads.some((t) => t.id === fullGid)) get().selectThread(fullGid);
      else set({ pendingSelectThreadId: fullGid });
    }
    get().flash('已批准方案草案并生效');
    return true;
  }

  if (env.type === 'draft.reject.result') {
    const draftId = String(b.draftId || '').trim();
    if (!b.ok) {
      set({ draftActionBusyById: draftId ? clearBusyId(get().draftActionBusyById, draftId) : {} });
      get().flash(`驳回失败：${String(b.error || '请刷新重试')}`);
      return true;
    }
    const nextList = removeDraftById(get().pendingDraftsByHost[hostId] ?? [], draftId);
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
        draftId: draft.id, workspaceId: draft.workspaceId, payloadHash: draft.payloadHash,
        ...(ownerNote?.trim() ? { ownerNote: ownerNote.trim() } : {}),
      });
      if (!ok) { get().flash('当前节点未连接，暂时无法提交审批'); return false; }
      set({ draftActionBusyById: { ...get().draftActionBusyById, [draftId]: 'approving' } });
      return true;
    },

    rejectDraftPlan: (draftId, ownerNote) => {
      const hostId = get().activeHostId;
      if (!hostId || !draftId) return false;
      const draft = (get().pendingDraftsByHost[hostId] ?? []).find((d) => d.id === draftId);
      if (!draft || get().draftActionBusyById[draftId]) return false;
      const ok = hostWS.send('draft.reject', draft.sourceThreadId || '', '', {
        draftId: draft.id, workspaceId: draft.workspaceId,
        ...(ownerNote?.trim() ? { ownerNote: ownerNote.trim() } : {}),
      });
      if (!ok) { get().flash('当前节点未连接，暂时无法驳回'); return false; }
      set({ draftActionBusyById: { ...get().draftActionBusyById, [draftId]: 'rejecting' } });
      return true;
    },
  };
}
