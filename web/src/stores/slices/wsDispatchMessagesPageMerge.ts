import { mergeCommittedAttachments } from '@musedesk/core';
import type { ChatMessage } from '@/types/musedesk';

export function mergeInitialPage(prevMessages: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const next: ChatMessage[] = [...incoming];
  const seenIds = new Set(next.map((m) => m.id));
  const seenDbIds = new Set(next.map((m) => m.dbId).filter((x): x is number => typeof x === 'number'));
  const seenApprovalReqIds = new Set(
    next.map((m) => m.approval?.reqId).filter((x): x is string => Boolean(x)),
  );
  for (const pm of prevMessages) {
    if (pm.streaming) {
      if (!seenIds.has(pm.id)) {
        next.push(pm);
        seenIds.add(pm.id);
      }
      continue;
    }
    if (pm.approval && (!pm.approval.done || pm.approval.kind === 'platform_admin_plan')) {
      const reqId = pm.approval.reqId || '';
      if (seenIds.has(pm.id)) continue;
      if (reqId && seenApprovalReqIds.has(reqId)) continue;
      if (typeof pm.dbId === 'number' && seenDbIds.has(pm.dbId)) continue;
      next.push(pm);
      seenIds.add(pm.id);
      if (reqId) seenApprovalReqIds.add(reqId);
    }
  }
  return next;
}

export function mergeOlderPage(
  prevMessages: ChatMessage[],
  incoming: ChatMessage[],
): { messages: ChatMessage[]; prepended: ChatMessage[] } {
  const existingIds = new Set(prevMessages.map((m) => m.id));
  const existingDbIds = new Set(
    prevMessages.map((m) => m.dbId).filter((x): x is number => typeof x === 'number'),
  );
  const prepended: ChatMessage[] = [];
  for (const m of incoming) {
    if (existingIds.has(m.id)) continue;
    if (typeof m.dbId === 'number' && existingDbIds.has(m.dbId)) continue;
    existingIds.add(m.id);
    if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
    prepended.push(m);
  }
  return { messages: [...prepended, ...prevMessages], prepended };
}

function matchesLocalUnpersistedMessage(local: ChatMessage, incoming: ChatMessage): boolean {
  if (typeof local.dbId === 'number' && local.dbId > 0) return false;
  if (local.streaming || local.approval) return false;
  if (local.from !== incoming.from) return false;
  const localText = local.text.trim();
  const incText = incoming.text.trim();
  if (!localText || !incText) return false;
  const textMatches =
    localText === incText ||
    (incoming.textTruncated === true && localText.startsWith(incText.slice(0, Math.min(incText.length, 512))));
  if (!textMatches) return false;
  if (typeof local.ts === 'number' && typeof incoming.ts === 'number' && local.ts > 0 && incoming.ts > 0) {
    if (Math.abs(local.ts - incoming.ts) > 5 * 60_000) return false;
  }
  return true;
}

export function mergeAfterPage(prevMessages: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const nonStreaming: ChatMessage[] = [];
  const trailingStreaming: ChatMessage[] = [];
  for (const pm of prevMessages) {
    if (pm.streaming) trailingStreaming.push(pm);
    else nonStreaming.push(pm);
  }
  const existingIds = new Set(nonStreaming.map((m) => m.id));
  const existingDbIds = new Set(
    nonStreaming.map((m) => m.dbId).filter((x): x is number => typeof x === 'number'),
  );
  for (const m of incoming) {
    if (typeof m.dbId === 'number' && existingDbIds.has(m.dbId)) continue;
    if (existingIds.has(m.id)) continue;
    if (m.clientMsgId) {
      const cidIdx = nonStreaming.findIndex((x) => x.clientMsgId === m.clientMsgId);
      if (cidIdx >= 0) {
        const existing = nonStreaming[cidIdx];
        const mergedAtts = mergeCommittedAttachments(existing.attachments, m.attachments);
        nonStreaming[cidIdx] = {
          ...existing,
          ...m,
          id: existing.id,
          ...(mergedAtts && mergedAtts.length > 0 ? { attachments: mergedAtts } : {}),
        };
        if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
        continue;
      }
    }
    const localMatchIdx = nonStreaming.findIndex((x) => matchesLocalUnpersistedMessage(x, m));
    if (localMatchIdx >= 0) {
      const existing = nonStreaming[localMatchIdx];
      const mergedAtts = mergeCommittedAttachments(existing.attachments, m.attachments);
      nonStreaming[localMatchIdx] = {
        ...existing,
        ...m,
        id: m.id,
        text: existing.text.length >= m.text.length && m.textTruncated ? existing.text : m.text,
        textTruncated: existing.text.length >= m.text.length && m.textTruncated ? false : m.textTruncated,
        ...(existing.steps && !m.steps ? { steps: existing.steps } : {}),
        ...(existing.workLog && !m.workLog ? { workLog: existing.workLog } : {}),
        ...(mergedAtts && mergedAtts.length > 0 ? { attachments: mergedAtts } : {}),
      };
      existingIds.add(m.id);
      if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
      continue;
    }
    nonStreaming.push(m);
    existingIds.add(m.id);
    if (typeof m.dbId === 'number') existingDbIds.add(m.dbId);
  }
  return [...nonStreaming, ...trailingStreaming];
}
