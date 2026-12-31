import { buildDesensitizedNotification } from '@musedesk/core';
import { showDesktopNotification } from '@/lib/browserNotifications';
import { mapAdminPlanPreviewFromWire } from '@/stores/slices/adminMappers';
import {
  clearCompletionTimer,
  getNotificationLang,
  resolveThreadDisplayName,
  shouldPushBrowserNotification,
} from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import { mapRelayPreviewFromWire } from '@/stores/slices/wireMappers';
import { isActivelyReadingThread } from '@/stores/slices/wsDispatchAgentCompletion';
import type { Agent, ApprovalRequest } from '@/types/musedesk';

export function resolvePermissionKind(b: Record<string, unknown>): ApprovalRequest['kind'] | undefined {
  if (b.permissionKind === 'platform_admin_plan' || b.action === 'platform_admin_plan') {
    return 'platform_admin_plan';
  }
  if (b.permissionKind === 'relay_handoff' || b.action === 'relay_handoff') {
    return 'relay_handoff';
  }
  if (b.permissionKind === 'file_write') return 'file_write';
  if (b.permissionKind === 'command') return 'command';
  return undefined;
}

export function handleAgentPermissionEvent(
  hostId: string,
  tid: string,
  aid: string,
  agent: Agent | undefined,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (b.kind === 'permission.requested') {
    clearCompletionTimer(tid);
    const permKind = resolvePermissionKind(b);
    const relayPreview = mapRelayPreviewFromWire(hostId, b.relayPreview);
    const adminPlanPreview = mapAdminPlanPreviewFromWire(b.adminPlanPreview);
    const now = Date.now();
    set({
      agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'waiting' } : a)),
      threads: get().threads.map((t) =>
        t.id === tid
          ? {
              ...t,
              typing: t.typing.filter((x) => x !== aid),
              messages: [
                ...t.messages,
                {
                  id: `perm_${now}_${Math.random().toString(36).slice(2, 6)}`,
                  from: aid || t.agentId,
                  engine: agent?.engine || 'Antigravity',
                  text:
                    permKind === 'relay_handoff' || permKind === 'platform_admin_plan'
                      ? ''
                      : String(b.action || '需要你确认执行操作'),
                  approval: {
                    reqId: String(b.requestId || ''),
                    ...(permKind ? { kind: permKind } : {}),
                    cmd: String(b.command || adminPlanPreview?.summary || b.action || ''),
                    done: false,
                    ...(relayPreview ? { relayPreview } : {}),
                    ...(adminPlanPreview ? { adminPlanPreview } : {}),
                  },
                  ts: now,
                },
              ],
            }
          : t,
      ),
    });
    if (isActivelyReadingThread(get, tid)) get().markThreadRead(tid);
    if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
      const freshThread = get().threads.find((t) => t.id === tid);
      const payload = buildDesensitizedNotification(
        'approval',
        resolveThreadDisplayName(freshThread, get().agents),
        agent?.name,
        getNotificationLang(),
      );
      showDesktopNotification({ ...payload, tag: `musedesk-thread-${tid}` }, () =>
        get().requestJumpToThread(tid, 'approval'),
      );
    }
    return true;
  }

  if (b.kind === 'permission.resolved') {
    const reqId = String(b.requestId || '').trim();
    const decision: 'approved' | 'declined' | 'interrupted' =
      b.decision === 'approved' ? 'approved' : b.decision === 'interrupted' ? 'interrupted' : 'declined';
    if (reqId) {
      set({
        agents: get().agents.map((a) => {
          if (a.id !== aid || a.status !== 'waiting') return a;
          return { ...a, status: decision === 'interrupted' ? 'idle' : 'working' };
        }),
        threads: get().threads.map((t) =>
          t.id === tid
            ? {
                ...t,
                messages: t.messages.map((m) =>
                  m.approval?.reqId === reqId ? { ...m, approval: { ...m.approval, done: true, decision } } : m,
                ),
              }
            : t,
        ),
      });
    }
    return true;
  }

  return false;
}
