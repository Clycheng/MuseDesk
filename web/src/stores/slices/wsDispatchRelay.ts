import { streamingMsgId } from '@/stores/slices/storeHelpers';
import { mapRelayMetaFromWire, mapRelayReceiptFromWire } from '@/stores/slices/wireMappers';
import { mapAdminReceiptFromWire } from '@/stores/slices/adminMappers';
import { isActivelyReadingThread } from '@/stores/slices/wsDispatchAgentCompletion';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { AdminReceipt, Agent, RelayReceipt } from '@/types/musedesk';

export function handleRelayAndReceiptEvent(
  hostId: string,
  tid: string,
  aid: string,
  streamKey: string,
  agent: Agent | undefined,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (b.kind === 'admin.receipt' && b.receipt) {
    const receipt = mapAdminReceiptFromWire(hostId, b.receipt);
    if (!receipt) return true;
    const existingId = streamingMsgId[streamKey];
    const appendUnique = (prev?: AdminReceipt[]) => {
      const list = prev ?? [];
      return list.some((r) => r.id === receipt.id) ? list : [...list, receipt];
    };
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            messages: t.messages.map((m) =>
              m.id === existingId ? { ...m, adminReceipts: appendUnique(m.adminReceipts) } : m,
            ),
          };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          typing: t.typing.filter((x) => x !== aid),
          messages: [
            ...t.messages,
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', adminReceipts: [receipt], streaming: true, ts: now },
          ],
        };
      }),
    });
    return true;
  }

  if (b.kind === 'relay.receipt' && b.receipt) {
    const receipt = mapRelayReceiptFromWire(hostId, b.receipt);
    if (!receipt) return true;
    const existingId = streamingMsgId[streamKey];
    const appendUnique = (prev?: RelayReceipt[]) => {
      const list = prev ?? [];
      return list.some((r) => r.id === receipt.id) ? list : [...list, receipt];
    };
    set({
      threads: get().threads.map((t) => {
        if (t.id !== tid) return t;
        if (existingId && t.messages.some((m) => m.id === existingId)) {
          return {
            ...t,
            messages: t.messages.map((m) =>
              m.id === existingId ? { ...m, relayReceipts: appendUnique(m.relayReceipts) } : m,
            ),
          };
        }
        const now = Date.now();
        const newId = `st_${now}_${Math.random().toString(36).slice(2, 6)}`;
        streamingMsgId[streamKey] = newId;
        return {
          ...t,
          typing: t.typing.filter((x) => x !== aid),
          messages: [
            ...t.messages,
            { id: newId, from: aid || t.agentId, engine: agent?.engine || 'Antigravity', text: '', relayReceipts: [receipt], streaming: true, ts: now },
          ],
        };
      }),
    });
    return true;
  }

  if (b.kind === 'relay.message' && b.message && typeof b.message === 'object') {
    const rawMsg = b.message as Record<string, unknown>;
    const relayMeta = mapRelayMetaFromWire(hostId, rawMsg.relayMeta);
    const now = Date.now();
    const msgId = String(rawMsg.id || `rmsg_${now}_${Math.random().toString(36).slice(2, 6)}`);
    const msgText = String(rawMsg.text || '');
    const msgTs = typeof rawMsg.ts === 'number' && rawMsg.ts > 0 ? rawMsg.ts : now;
    if (relayMeta) {
      set({
        threads: get().threads.map((t) => {
          if (t.id !== tid) return t;
          const dup = t.messages.some(
            (m) =>
              m.id === msgId ||
              (m.relayMeta &&
                relayMeta.correlationId &&
                m.relayMeta.correlationId === relayMeta.correlationId &&
                m.relayMeta.fromAgentId === relayMeta.fromAgentId &&
                m.text === msgText),
          );
          if (dup) return t;
          return {
            ...t,
            messages: [...t.messages, { id: msgId, from: 'relay', text: msgText, relayMeta, ts: msgTs }],
          };
        }),
      });
      if (isActivelyReadingThread(get, tid)) get().markThreadRead(tid);
    }
    return true;
  }

  return false;
}
