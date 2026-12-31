import { clearCompletionTimer, streamingMsgId } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import { handleAgentCompletionEvent, handleQuotaUpdatedEvent } from '@/stores/slices/wsDispatchAgentCompletion';
import { handleAgentPermissionEvent } from '@/stores/slices/wsDispatchAgentPermission';
import { handleAgentRichEvent } from '@/stores/slices/wsDispatchAgentRichEvents';
import { handleRelayAndReceiptEvent } from '@/stores/slices/wsDispatchRelay';
import type { WsEnvelope } from '@/types/musedesk';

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

  if (handleAgentCompletionEvent(tid, aid, streamKey, b, set, get)) return;
  if (handleRelayAndReceiptEvent(hostId, tid, aid, streamKey, agent, b, set, get)) return;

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

  if (handleAgentRichEvent(tid, aid, streamKey, agent, b, set, get)) return;
  handleAgentPermissionEvent(hostId, tid, aid, agent, b, set, get);
}
