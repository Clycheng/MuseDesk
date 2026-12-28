import { showDesktopNotification } from '@/lib/browserNotifications';
import { buildDesensitizedNotification } from '@musedesk/core';
import {
  clearCompletionTimer,
  getNotificationLang,
  resolveThreadDisplayName,
  shouldPushBrowserNotification,
  streamingMsgId,
} from '@/stores/slices/storeHelpers';
import { mapRelayPreviewFromWire } from '@/stores/slices/wireMappers';
import { mapAdminPlanPreviewFromWire } from '@/stores/slices/adminMappers';
import {
  handleAgentCompletionEvent,
  handleQuotaUpdatedEvent,
  isActivelyReadingThread,
} from '@/stores/slices/wsDispatchAgentCompletion';
import { handleRelayAndReceiptEvent } from '@/stores/slices/wsDispatchRelay';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { MemoryCitation, MessageAttachment, WorkLogEntry, WsEnvelope } from '@/types/musedesk';

export function handleAgentEventEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): void {
  if (b.kind === 'quota.updated' && b.quota) {
    handleQuotaUpdatedEvent(hostId, b, set, get);
    return;
  }

  const tid = `${hostId}:${env.threadId || ''}`;
  const aid = env.agentId ? `${hostId}:${env.agentId}` : '';
  const streamKey = `${tid}:${aid}`;
  const agent = aid ? get().agents.find((a) => a.id === aid) : undefined;

  if (handleAgentCompletionEvent(tid, aid, streamKey, b, set, get)) {
    return;
  }

  if (handleRelayAndReceiptEvent(hostId, tid, aid, streamKey, agent, b, set, get)) {
    return;
  }

  if (b.kind === 'turn.started') {
    clearCompletionTimer(tid);
    const prevStreamingId = streamingMsgId[streamKey];
    delete streamingMsgId[streamKey];
    set({
      agents: get().agents.map((a) => (a.id === aid ? { ...a, status: 'working' } : a)),
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const nextTyping = aid && !t.typing.includes(aid) ? [...t.typing, aid] : t.typing;
        const nextMessages = prevStreamingId
          ? t.messages.map((m) =>
              m.id === prevStreamingId
                ? {
                    ...m,
                    streaming: false,
                    ts: m.ts || Date.now(),
                    workLog: m.workLog?.map((e) => (e.status === 'running' ? { ...e, status: 'done' as const } : e)),
                  }
                : m,
            )
          : t.messages;
        return { ...t, typing: nextTyping, messages: nextMessages };
      }),
    });
    return;
  }

  if (b.kind === 'message.delta' && b.delta) {
    clearCompletionTimer(tid);
    const delta = String(b.delta);
    const existingId = streamingMsgId[streamKey];
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const typing = t.typing.filter((x) => x !== aid);
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            typing,
            messages: t.messages.map((m) => (m.id === existingId ? { ...m, text: m.text + delta, streaming: true } : m)),
          };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          typing,
          messages: [
            ...t.messages,
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: delta, streaming: true, ts: now },
          ],
        };
      }),
    });
    return;
  }

  if (b.kind === 'thought.delta' && b.delta) {
    const delta = String(b.delta);
    const existingId = streamingMsgId[streamKey];
    const hasExistingMsg = Boolean(
      existingId && get().threads.some((t) => t.id === tid && t.messages.some((m) => m.id === existingId)),
    );
    if (!hasExistingMsg && !delta.trim()) return;
    clearCompletionTimer(tid);
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const typing = t.typing.filter((x) => x !== aid);
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            typing,
            messages: t.messages.map((m) =>
              m.id === existingId ? { ...m, thought: (m.thought || '') + delta, streaming: true } : m,
            ),
          };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          typing,
          messages: [
            ...t.messages,
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', thought: delta, streaming: true, ts: now },
          ],
        };
      }),
    });
    return;
  }

  if (b.kind === 'attachment.added' && Array.isArray(b.attachments)) {
    const incoming = b.attachments as MessageAttachment[];
    const nextCache = { ...get().attachmentCache };
    for (const att of incoming) {
      if (att.id && att.previewUrl) nextCache[att.id] = att.previewUrl;
    }
    const existingId = streamingMsgId[streamKey];
    set({
      attachmentCache: nextCache,
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const typing = t.typing.filter((x) => x !== aid);
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            typing,
            messages: t.messages.map((m) => {
              if (m.id !== existingId) return m;
              const prev = m.attachments ?? [];
              const seen = new Set(prev.map((x) => x.id));
              return { ...m, attachments: [...prev, ...incoming.filter((x) => !seen.has(x.id))] };
            }),
          };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          typing,
          messages: [
            ...t.messages,
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', attachments: incoming, ts: now },
          ],
        };
      }),
    });
    return;
  }

  if (b.kind === 'memory.retrieved' && Array.isArray(b.citations)) {
    const citations = b.citations as MemoryCitation[];
    if (citations.length === 0) return;
    const existingId = streamingMsgId[streamKey];
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return { ...t, messages: t.messages.map((m) => (m.id === existingId ? { ...m, citations } : m)) };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          messages: [
            ...t.messages,
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', citations, ts: now },
          ],
        };
      }),
    });
    return;
  }

  if (b.kind === 'tool.started' || b.kind === 'tool.completed') {
    const callId = String(b.callId || `step_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`);
    const name = String(b.name || 'tool');
    const stepText = String(b.summary || b.name || '').trim();
    const nextStatus: WorkLogEntry['status'] =
      b.kind === 'tool.started' ? 'running' : b.ok === false ? 'failed' : 'done';
    const existingId = streamingMsgId[streamKey];
    const mergeWorkLog = (prev: WorkLogEntry[] | undefined): WorkLogEntry[] => {
      const list = prev ? [...prev] : [];
      const idx = list.findIndex((x) => x.id === callId);
      if (idx >= 0) {
        list[idx] = { ...list[idx], name: name || list[idx].name, summary: stepText || list[idx].summary, status: nextStatus };
        return list;
      }
      return [...list, { id: callId, name, summary: stepText || name, status: nextStatus, ts: Date.now() }];
    };
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const typing = t.typing.filter((x) => x !== aid);
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            typing,
            messages: t.messages.map((m) => (m.id === existingId ? { ...m, workLog: mergeWorkLog(m.workLog), streaming: true } : m)),
          };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          typing,
          messages: [
            ...t.messages,
            {
              id: newId,
              from: aid || t.agentId,
              engine: agent?.engine || 'Antigravity',
              text: '',
              workLog: mergeWorkLog(undefined),
              streaming: true,
              ts: now,
            },
          ],
        };
      }),
    });
    return;
  }

  if (b.kind === 'permission.requested') {
    clearCompletionTimer(tid);
    const permKind =
      b.permissionKind === 'platform_admin_plan' || b.action === 'platform_admin_plan'
        ? 'platform_admin_plan'
        : b.permissionKind === 'relay_handoff' || b.action === 'relay_handoff'
          ? 'relay_handoff'
          : b.permissionKind === 'file_write'
            ? 'file_write'
            : b.permissionKind === 'command'
              ? 'command'
              : undefined;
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
                  text: permKind === 'relay_handoff' || permKind === 'platform_admin_plan' ? '' : String(b.action || '需要你确认执行操作'),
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
    return;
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
    return;
  }
}
