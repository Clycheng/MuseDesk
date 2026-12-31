import { streamingMsgId } from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { Agent, MemoryCitation, MessageAttachment, WorkLogEntry } from '@/types/musedesk';

export function mergeWorkLogEntries(
  prev: WorkLogEntry[] | undefined,
  callId: string,
  name: string,
  stepText: string,
  nextStatus: WorkLogEntry['status'],
): WorkLogEntry[] {
  const list = prev ? [...prev] : [];
  const idx = list.findIndex((x) => x.id === callId);
  if (idx >= 0) {
    list[idx] = { ...list[idx], name: name || list[idx].name, summary: stepText || list[idx].summary, status: nextStatus };
    return list;
  }
  return [...list, { id: callId, name, summary: stepText || name, status: nextStatus, ts: Date.now() }];
}

export function handleAgentRichEvent(
  tid: string,
  aid: string,
  streamKey: string,
  agent: Agent | undefined,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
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
    return true;
  }

  if (b.kind === 'memory.retrieved' && Array.isArray(b.citations)) {
    const citations = b.citations as MemoryCitation[];
    if (citations.length === 0) return true;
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
    return true;
  }

  if (b.kind === 'tool.started' || b.kind === 'tool.completed') {
    const callId = String(b.callId || `step_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`);
    const name = String(b.name || 'tool');
    const stepText = String(b.summary || b.name || '').trim();
    const nextStatus: WorkLogEntry['status'] =
      b.kind === 'tool.started' ? 'running' : b.ok === false ? 'failed' : 'done';
    const existingId = streamingMsgId[streamKey];
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        const typing = t.typing.filter((x) => x !== aid);
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            typing,
            messages: t.messages.map((m) =>
              m.id === existingId
                ? { ...m, workLog: mergeWorkLogEntries(m.workLog, callId, name, stepText, nextStatus), streaming: true }
                : m,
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
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', workLog: mergeWorkLogEntries(undefined, callId, name, stepText, nextStatus), streaming: true, ts: now },
          ],
        };
      }),
    });
    return true;
  }

  return false;
}
