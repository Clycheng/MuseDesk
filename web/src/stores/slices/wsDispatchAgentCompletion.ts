import { showDesktopNotification } from '@/lib/browserNotifications';
import { isBuiltinEngine, parseQuotaToUsage, toUIEngineKey } from '@/lib/constants';
import { buildDesensitizedNotification, computeThreadAttention, shouldEmitCompletionNotification } from '@musedesk/core';
import {
  clearCompletionTimer, COMPLETION_DEBOUNCE_MS, completionDebounceTimers, getNotificationLang,
  resolveThreadDisplayName, shouldPushBrowserNotification, streamingMsgId, viewerState,
} from '@/stores/slices/storeHelpers';
import { mapWorkflowMetaFromWire } from '@/stores/slices/wireMappers';
import {
  applyPersistedMessageToThread, applyQuotaToHost, applyTurnCompletedToThread,
  resolveCloudErrorFlashMessage, resolveCompletionSenderName,
} from '@/stores/slices/wsDispatchAgentCompletionHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { RawQuotaPayload } from '@/types/musedesk';

export function isActivelyReadingThread(get: StoreGet, targetTid: string): boolean {
  return (
    viewerState.visible &&
    (typeof document === 'undefined' || !document.hidden) &&
    get().activeThreadId === targetTid &&
    viewerState.atBottom
  );
}

export function handleQuotaUpdatedEvent(
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): void {
  const q = b.quota as RawQuotaPayload;
  if (!q.engine) return;
  const ui = toUIEngineKey(q.engine);
  if (!ui) return;
  const usage = parseQuotaToUsage(q);
  const isBuiltin = isBuiltinEngine(q.engine);
  set({
    probingEngines: false,
    hosts: get().hosts.map((h) => (h.id === hostId ? applyQuotaToHost(h, ui, q, usage, isBuiltin) : h)),
  });
}

export function handleAgentCompletionEvent(
  tid: string,
  aid: string,
  streamKey: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (b.kind === 'files.changed') {
    set({
      threads: get().threads.map((t) => (t.id === tid ? { ...t, changes: Number(b.changedFiles || 0) } : t)),
    });
    return true;
  }

  if (b.kind === 'system.notice') {
    const notice = String(b.message || '').trim();
    const workflowMeta = mapWorkflowMetaFromWire(b.workflowMeta);
    if (notice) {
      set({
        threads: get().threads.map((t) =>
          t.id === tid
            ? {
                ...t,
                messages: [
                  ...t.messages,
                  {
                    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    from: 'system',
                    text: notice,
                    ...(workflowMeta ? { workflowMeta } : {}),
                    ts: Date.now(),
                  },
                ],
              }
            : t,
        ),
      });
      if (workflowMeta?.kind === 'deliverable' && isActivelyReadingThread(get, tid)) {
        get().markThreadRead(tid);
      }
    }
    return true;
  }

  if (b.kind === 'error') {
    const now = Date.now();
    const errCode = String(b.code || '').trim();
    set({
      agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'idle' } : a)),
      threads: get().threads.map((t) =>
        t.id === tid
          ? {
              ...t,
              typing: t.typing.filter((x) => x !== aid),
              messages: [
                ...t.messages,
                {
                  id: `err_${now}`,
                  from: 'system',
                  text: `提示：${String(b.message || b.code || '执行异常')}`,
                  ...(errCode ? { errorCode: errCode } : {}),
                  ts: now,
                },
              ],
            }
          : t,
      ),
    });
    const cloudFlash = resolveCloudErrorFlashMessage(errCode, b.message);
    if (cloudFlash) {
      clearCompletionTimer(tid);
      get().flash(cloudFlash);
    }
    if (errCode === 'relay_limit_reached') {
      clearCompletionTimer(tid);
      if (isActivelyReadingThread(get, tid)) get().markThreadRead(tid);
      if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
        const freshThread = get().threads.find((t) => t.id === tid);
        const payload = buildDesensitizedNotification('relay_paused', resolveThreadDisplayName(freshThread, get().agents), undefined, getNotificationLang());
        showDesktopNotification({ ...payload, tag: `musedesk-thread-${tid}` }, () => get().requestJumpToThread(tid, 'relay_paused'));
      }
    }
    return true;
  }

  if (b.kind === 'turn.completed') {
    const finishedId = streamingMsgId[streamKey];
    delete streamingMsgId[streamKey];
    const isInterrupted = String(b.status || '') === 'interrupted';
    const now = Date.now();
    set({
      agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'idle' } : a)),
      threads: get().threads.map((t) =>
        t.id === tid ? applyTurnCompletedToThread(t, { aid, finishedId, isInterrupted, needsUserAction: b.needsUserAction, now }) : t,
      ),
    });
    if (isInterrupted) {
      clearCompletionTimer(tid);
    } else if (isActivelyReadingThread(get, tid)) {
      clearCompletionTimer(tid);
      get().markThreadRead(tid);
    } else {
      clearCompletionTimer(tid);
      const timer = setTimeout(() => {
        completionDebounceTimers.delete(tid);
        const st = get();
        const freshThread = st.threads.find((t) => t.id === tid);
        if (!freshThread) return;
        const info = computeThreadAttention(freshThread, st.readState[tid], st.workspaces);
        if (!shouldEmitCompletionNotification(freshThread, info.unreadCount, isActivelyReadingThread(get, tid), st.notifyLevel, info.kind)) return;
        if (!shouldPushBrowserNotification()) return;
        const senderName = resolveCompletionSenderName(freshThread, st.agents, aid);
        const notifKind = info.kind === 'reply_needed' ? 'reply_needed' : 'unread';
        const payload = buildDesensitizedNotification(notifKind, resolveThreadDisplayName(freshThread, st.agents), senderName, getNotificationLang());
        showDesktopNotification({ ...payload, tag: `musedesk-thread-${tid}` }, () => get().requestJumpToThread(tid, notifKind));
      }, COMPLETION_DEBOUNCE_MS);
      completionDebounceTimers.set(tid, timer);
    }
    return true;
  }

  if (b.kind === 'message.persisted') {
    const rawMsgId = typeof b.messageId === 'number' && b.messageId > 0 ? Math.floor(b.messageId) : 0;
    if (!rawMsgId || !aid) return true;
    set({
      threads: get().threads.map((t) => (t.id === tid ? applyPersistedMessageToThread(t, { tid, aid, rawMsgId, ts: b.ts }) : t)),
    });
    return true;
  }

  return false;
}
