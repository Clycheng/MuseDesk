import { showDesktopNotification } from '@/lib/browserNotifications';
import { buildDesensitizedNotification, mapDiagnosticsReportFromWire } from '@musedesk/core';
import {
  clearCompletionTimer,
  clearDiagnosticsTimer,
  getNotificationLang,
  resolveThreadDisplayName,
  scopedThreadKey,
  shouldPushBrowserNotification,
} from '@/stores/slices/storeHelpers';
import { mapWorkflowFromWire, mapWorkflowMetaFromWire } from '@/stores/slices/wireMappers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { ChatMessage, WsEnvelope } from '@/types/musedesk';

function applyWorkflowMetaUpdates(
  hostId: string,
  messages: ChatMessage[],
  rawMetaUpdates: Array<Record<string, unknown>>,
): ChatMessage[] {
  if (rawMetaUpdates.length === 0) return messages;
  const nextMessages = [...messages];
  for (const upd of rawMetaUpdates) {
    const rawFrom = String(upd.from || '');
    const fullFrom = rawFrom === 'user' || rawFrom === 'system' || rawFrom === 'relay' ? rawFrom : `${hostId}:${rawFrom}`;
    const ts = typeof upd.ts === 'number' ? upd.ts : 0;
    const parsedMeta = mapWorkflowMetaFromWire(upd.workflowMeta);
    if (!parsedMeta) continue;
    let idx = -1;
    if (ts > 0) {
      for (let i = nextMessages.length - 1; i >= 0; i--) {
        if (nextMessages[i].from === fullFrom && nextMessages[i].ts && Math.abs((nextMessages[i].ts || 0) - ts) <= 2000) {
          idx = i;
          break;
        }
      }
    }
    if (idx < 0) {
      for (let i = nextMessages.length - 1; i >= 0; i--) {
        if (nextMessages[i].from === fullFrom && !nextMessages[i].streaming) {
          idx = i;
          break;
        }
      }
    }
    if (idx >= 0) nextMessages[idx] = { ...nextMessages[idx], workflowMeta: parsedMeta };
  }
  return nextMessages;
}

export function handleDiagnosticsAndWorkflowEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'host.diagnostics.result') {
    clearDiagnosticsTimer(hostId);
    const prev = get().hostDiagnosticsByHostId[hostId];
    if (b.ok === false || !b.report) {
      set({
        hostDiagnosticsByHostId: {
          ...get().hostDiagnosticsByHostId,
          [hostId]: { ...prev, status: 'error', error: String(b.error || 'diagnostics_failed'), updatedAt: Date.now() },
        },
      });
      return true;
    }
    const report = mapDiagnosticsReportFromWire(b.report);
    set({
      hostDiagnosticsByHostId: {
        ...get().hostDiagnosticsByHostId,
        [hostId]: report
          ? { status: 'ready', report, updatedAt: Date.now() }
          : { ...prev, status: 'error', error: 'invalid_report', updatedAt: Date.now() },
      },
    });
    return true;
  }

  if (env.type === 'workflow.updated') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    const nextWf = mapWorkflowFromWire(hostId, b.workflow);
    const rawMetaUpdates = Array.isArray(b.messageMetaUpdates) ? (b.messageMetaUpdates as Array<Record<string, unknown>>) : [];
    if (fullTid && nextWf) {
      const prevWfStatus = get().threads.find((t) => t.id === fullTid)?.workflow?.status;
      set({
        threads: get().threads.map((t) =>
          t.id !== fullTid ? t : { ...t, workflow: nextWf, messages: applyWorkflowMetaUpdates(hostId, t.messages, rawMetaUpdates) },
        ),
      });
      if (prevWfStatus !== nextWf.status && (nextWf.status === 'waiting_approval' || nextWf.status === 'blocked')) {
        clearCompletionTimer(fullTid);
        if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
          const freshThread = get().threads.find((t) => t.id === fullTid);
          const payload = buildDesensitizedNotification(
            'workflow_gate',
            resolveThreadDisplayName(freshThread, get().agents),
            undefined,
            getNotificationLang(),
          );
          showDesktopNotification({ ...payload, tag: `musedesk-thread-${fullTid}` }, () =>
            get().requestJumpToThread(fullTid, 'workflow_gate'),
          );
        }
      }
    }
    return true;
  }

  return false;
}
