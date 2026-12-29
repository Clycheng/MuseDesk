import type { ChatMessage, MessageAttachment, Thread } from './types';

export type ThreadBusyCheckInput = Pick<Thread, 'type' | 'workflow' | 'typing' | 'messages'>;

export interface ReconcileCommittedResult<Q extends { clientMsgId?: string }> {
  nextMessages: ChatMessage[];
  nextQueue: Q[];
  messagesChanged: boolean;
  queueChanged: boolean;
}

/**
 * Generates a unique client-side message identifier (<= 128 chars) used for
 * idempotent user-message commit reconciliation and cross-tab live sync.
 */
export function generateClientMsgId(now = Date.now()): string {
  return `cm_${now}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Strictly checks whether a specific thread has an active in-flight turn
 * (typing indicator, streaming assistant message, or pending approval card).
 * Never inspects global agent.status so an idle DM is never blocked by group work.
 */
export function hasActiveThreadTurn(thread: Pick<Thread, 'typing' | 'messages'>): boolean {
  return (
    thread.typing.length > 0 ||
    thread.messages.some((m) => Boolean(m.streaming) || Boolean(m.approval && !m.approval.done))
  );
}

/**
 * Determines whether a newly sent user message should enter the per-thread
 * optimistic FIFO queue instead of rendering immediately in the message list.
 * Automated workflow groups always bypass the FIFO queue so boss steers appear inline.
 */
export function shouldEnqueueThreadMessage(thread: ThreadBusyCheckInput, queuedCount: number): boolean {
  const isAutomatedWorkflow = thread.type === 'group' && Boolean(thread.workflow);
  if (isAutomatedWorkflow) return false;
  return hasActiveThreadTurn(thread) || queuedCount > 0;
}

/**
 * Determines whether the composer should display the red stop/interrupt button.
 * Strictly scoped to the active thread turn (or running automated workflow).
 */
export function shouldShowComposerStop(thread: ThreadBusyCheckInput): boolean {
  return hasActiveThreadTurn(thread) || (thread.type === 'group' && thread.workflow?.status === 'running');
}

/**
 * Determines whether an empty DM welcome card should disable one-click example prompts.
 * Strictly scoped to the active DM thread turn (ignores global agent.status).
 */
export function isDmWelcomeBusy(thread: Pick<Thread, 'typing' | 'messages'>): boolean {
  return hasActiveThreadTurn(thread);
}

/**
 * Merges server-persisted attachment metadata with local optimistic attachments while
 * preserving local previewUrl values so freshly sent screenshots never flash or reload.
 */
export function mergeCommittedAttachments(
  localAtts?: MessageAttachment[],
  serverAtts?: MessageAttachment[],
): MessageAttachment[] | undefined {
  if (!serverAtts || serverAtts.length === 0) {
    return localAtts && localAtts.length > 0 ? localAtts : undefined;
  }
  if (!localAtts || localAtts.length === 0) {
    return serverAtts;
  }
  const usedLocal = new Set<number>();
  return serverAtts.map((sAtt, idx) => {
    let matchIdx = -1;
    if (
      idx < localAtts.length &&
      !usedLocal.has(idx) &&
      (localAtts[idx].name === sAtt.name || !sAtt.name)
    ) {
      matchIdx = idx;
    }
    if (matchIdx < 0 && sAtt.name) {
      matchIdx = localAtts.findIndex((lAtt, j) => !usedLocal.has(j) && lAtt.name === sAtt.name);
    }
    if (matchIdx < 0 && idx < localAtts.length && !usedLocal.has(idx)) {
      const localMimeFamily = (localAtts[idx].mimeType || '').split('/')[0];
      const serverMimeFamily = (sAtt.mimeType || '').split('/')[0];
      if (!localMimeFamily || !serverMimeFamily || localMimeFamily === serverMimeFamily) {
        matchIdx = idx;
      }
    }
    const matchedLocal = matchIdx >= 0 ? localAtts[matchIdx] : undefined;
    if (matchIdx >= 0) {
      usedLocal.add(matchIdx);
    }
    const previewUrl = sAtt.previewUrl || matchedLocal?.previewUrl;
    return {
      ...(matchedLocal ?? {}),
      ...sAtt,
      ...(previewUrl ? { previewUrl } : {}),
    };
  });
}

/**
 * Reconciles a `thread.userMessages.committed` batch against current thread messages
 * and optimistic queue items in one pure pass:
 * - Matching clientMsgId: updates server ts & attachments in place WITHOUT replacing msg.id
 *   (keeps React key stable so bubbles never unmount/re-animate) and retains previewUrl.
 * - Unseen clientMsgId (race recovery, queued drain, cross-tab, channel, or legacy node):
 *   appends the committed user message in order.
 * - Removes any optimistic queued items whose clientMsgId was committed in this batch.
 */
export function reconcileCommittedUserMessages<Q extends { clientMsgId?: string }>(
  messages: ChatMessage[],
  queuedItems: Q[],
  rawMsgs: Array<Record<string, unknown>>,
  now = Date.now(),
): ReconcileCommittedResult<Q> {
  if (!rawMsgs || rawMsgs.length === 0) {
    return {
      nextMessages: messages,
      nextQueue: queuedItems,
      messagesChanged: false,
      queueChanged: false,
    };
  }

  const nextMessages = [...messages];
  const committedClientIds = new Set<string>();
  let messagesChanged = false;

  rawMsgs.forEach((raw, idx) => {
    const cid = typeof raw.clientMsgId === 'string' ? raw.clientMsgId.trim() : '';
    const dbId = typeof raw.id === 'number' && Number.isFinite(raw.id) && raw.id > 0 ? Math.floor(raw.id) : undefined;
    const serverTs = typeof raw.ts === 'number' && raw.ts > 0 ? raw.ts : now;
    const serverAtts = Array.isArray(raw.attachments)
      ? (raw.attachments as MessageAttachment[])
      : undefined;
    const senderUserId = typeof raw.senderUserId === 'string' && raw.senderUserId.trim() ? raw.senderUserId.trim() : undefined;
    const senderName = typeof raw.senderName === 'string' && raw.senderName.trim() ? raw.senderName.trim() : undefined;
    const senderRole = raw.senderRole === 'owner' || raw.senderRole === 'member' ? raw.senderRole : undefined;

    if (cid) {
      committedClientIds.add(cid);
    }

    const existingIdx = cid
      ? nextMessages.findIndex((m) => m.from === 'user' && m.clientMsgId === cid)
      : -1;

    if (existingIdx >= 0) {
      const existing = nextMessages[existingIdx];
      const mergedAtts = mergeCommittedAttachments(existing.attachments, serverAtts);
      nextMessages[existingIdx] = {
        ...existing,
        ...(dbId !== undefined ? { dbId } : {}),
        ...(senderUserId ? { senderUserId } : {}),
        ...(senderName ? { senderName } : {}),
        ...(senderRole ? { senderRole } : {}),
        ts: serverTs,
        ...(mergedAtts && mergedAtts.length > 0 ? { attachments: mergedAtts } : {}),
      };
      messagesChanged = true;
      return;
    }

    nextMessages.push({
      id: cid ? `uc_${cid}` : `uc_${now}_${idx}`,
      ...(dbId !== undefined ? { dbId } : {}),
      from: 'user',
      text: String(raw.text || ''),
      ts: serverTs,
      ...(cid ? { clientMsgId: cid } : {}),
      ...(senderUserId ? { senderUserId } : {}),
      ...(senderName ? { senderName } : {}),
      ...(senderRole ? { senderRole } : {}),
      ...(serverAtts && serverAtts.length > 0 ? { attachments: serverAtts } : {}),
    });
    messagesChanged = true;
  });

  let nextQueue = queuedItems;
  let queueChanged = false;
  if (committedClientIds.size > 0 && queuedItems.length > 0) {
    const filtered = queuedItems.filter(
      (item) => !item.clientMsgId || !committedClientIds.has(item.clientMsgId),
    );
    if (filtered.length !== queuedItems.length) {
      nextQueue = filtered;
      queueChanged = true;
    }
  }

  return {
    nextMessages,
    nextQueue,
    messagesChanged,
    queueChanged,
  };
}
