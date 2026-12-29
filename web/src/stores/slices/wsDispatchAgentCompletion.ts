import { showDesktopNotification } from '@/lib/browserNotifications';
import { isBuiltinEngine, parseQuotaToUsage, toUIEngineKey } from '@/lib/constants';
import {
  buildDesensitizedNotification,
  computeThreadAttention,
  shouldEmitCompletionNotification,
} from '@musedesk/core';
import {
  clearCompletionTimer,
  COMPLETION_DEBOUNCE_MS,
  completionDebounceTimers,
  getNotificationLang,
  resolveThreadDisplayName,
  shouldPushBrowserNotification,
  streamingMsgId,
  viewerState,
} from '@/stores/slices/storeHelpers';
import { mapWorkflowMetaFromWire } from '@/stores/slices/wireMappers';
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
    hosts: get().hosts.map((h) => {
      if (h.id !== hostId) return h;
      const prevEng = h.engines[ui];
      return {
        ...h,
        engines: {
          ...h.engines,
          [ui]: {
            ...prevEng,
            logged: Boolean(q.loggedIn),
            installed: true,
            account: q.accountLabel || prevEng?.model || (q.loggedIn ? (isBuiltin ? '已登录' : '就绪') : ''),
          },
        },
        usage: {
          ...h.usage,
          [ui]: usage,
        },
      };
    }),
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
    if (errCode === 'cloud_quota_exhausted' || errCode === 'cloud_seat_expired') {
      clearCompletionTimer(tid);
      get().flash(
        String(
          b.message ||
            (errCode === 'cloud_seat_expired'
              ? '云端席位已到期：请在 7 天保留期内导出数据或续费继续使用'
              : '云端席位预算已达硬熔断上限：请续费或导出数据切回免费本地版'),
        ),
      );
    }
    if (errCode === 'relay_limit_reached') {
      clearCompletionTimer(tid);
      if (isActivelyReadingThread(get, tid)) {
        get().markThreadRead(tid);
      }
      if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
        const freshThread = get().threads.find((t) => t.id === tid);
        const payload = buildDesensitizedNotification(
          'relay_paused',
          resolveThreadDisplayName(freshThread, get().agents),
          undefined,
          getNotificationLang(),
        );
        showDesktopNotification({ ...payload, tag: `musedesk-thread-${tid}` }, () =>
          get().requestJumpToThread(tid, 'relay_paused'),
        );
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
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const hasPendingApproval = t.messages.some(
          (m) => m.approval && !m.approval.done && (isInterrupted || !aid || m.from === aid),
        );
        if (!finishedId && !hasPendingApproval) {
          return { ...t, typing: t.typing.filter((x) => x !== aid) };
        }
        return {
          ...t,
          typing: t.typing.filter((x) => x !== aid),
          messages: t.messages.map((m) => {
            const isFinishedStream = Boolean(finishedId && m.id === finishedId);
            const shouldCloseApproval = Boolean(
              m.approval && !m.approval.done && (isInterrupted || !aid || m.from === aid),
            );
            if (!isFinishedStream && !shouldCloseApproval) return m;
            return {
              ...m,
              ...(isFinishedStream
                ? {
                    streaming: false,
                    ts: m.ts || now,
                    ...(typeof b.needsUserAction === 'boolean' ? { needsUserAction: b.needsUserAction } : {}),
                    workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                  }
                : {}),
              ...(shouldCloseApproval && m.approval
                ? {
                    approval: {
                      ...m.approval,
                      done: true,
                      ...(m.approval.kind === 'platform_admin_plan'
                        ? { decision: m.approval.decision ?? (isInterrupted ? 'interrupted' : 'declined') }
                        : {}),
                    },
                  }
                : {}),
            };
          }),
        };
      }),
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
        if (
          !shouldEmitCompletionNotification(
            freshThread,
            info.unreadCount,
            isActivelyReadingThread(get, tid),
            st.notifyLevel,
            info.kind,
          )
        ) {
          return;
        }
        if (!shouldPushBrowserNotification()) return;
        let senderName = aid ? st.agents.find((a) => a.id === aid)?.name : undefined;
        if (!senderName) {
          for (let i = freshThread.messages.length - 1; i >= 0; i -= 1) {
            const fm = freshThread.messages[i];
            if (fm.from !== 'user' && fm.from !== 'system' && fm.from !== 'relay') {
              senderName = st.agents.find((a) => a.id === fm.from)?.name;
              break;
            }
          }
        }
        const notifKind = info.kind === 'reply_needed' ? 'reply_needed' : 'unread';
        const payload = buildDesensitizedNotification(
          notifKind,
          resolveThreadDisplayName(freshThread, st.agents),
          senderName,
          getNotificationLang(),
        );
        showDesktopNotification({ ...payload, tag: `musedesk-thread-${tid}` }, () =>
          get().requestJumpToThread(tid, notifKind),
        );
      }, COMPLETION_DEBOUNCE_MS);
      completionDebounceTimers.set(tid, timer);
    }
    return true;
  }

  if (b.kind === 'message.persisted') {
    const rawMsgId = typeof b.messageId === 'number' && b.messageId > 0 ? Math.floor(b.messageId) : 0;
    if (!rawMsgId || !aid) return true;
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        if (t.messages.some((m) => m.dbId === rawMsgId)) return t;
        const rawTid = t.rawId || (tid.includes(':') ? tid.slice(tid.indexOf(':') + 1) : tid);
        const stableId = rawTid ? `${rawTid}_db_${rawMsgId}` : undefined;
        let matchIdx = -1;
        for (let i = t.messages.length - 1; i >= 0; i -= 1) {
          const m = t.messages[i];
          if (m.from === aid && !m.streaming && !m.approval && !(typeof m.dbId === 'number' && m.dbId > 0)) {
            matchIdx = i;
            break;
          }
        }
        if (matchIdx < 0) return t;
        const nextMsgs = t.messages.slice();
        const prevMsg = nextMsgs[matchIdx];
        nextMsgs[matchIdx] = {
          ...prevMsg,
          ...(stableId ? { id: stableId } : {}),
          dbId: rawMsgId,
          ...(typeof b.ts === 'number' && b.ts > 0 && !prevMsg.ts ? { ts: b.ts } : {}),
        };
        return { ...t, messages: nextMsgs };
      }),
    });
    return true;
  }

  return false;
}
