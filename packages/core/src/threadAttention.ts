import type { ChatMessage, Thread, WorkspaceInfo } from './types';

export type AttentionKind =
  | 'approval'
  | 'workflow_gate'
  | 'relay_paused'
  | 'reply_needed'
  | 'unread'
  | 'none';

export type AttentionTier = 1 | 2 | 3 | 4;
export type AttentionBadgeLevel = 'urgent' | 'reply' | 'unread' | 'none';
export type NotifyLevel = 'all' | 'important' | 'mute';
export type SidebarFilterMode = 'all' | 'needs_me';

export interface ThreadReadCursor {
  /** Number of countable non-user, non-streaming, non-auto-welcome messages already read. */
  countableCount: number;
  /** Timestamp (ms) of the last countable message already read (0 if unknown). */
  lastTs: number;
  /** Optional SQLite message ID watermark for cross-device paged_history_v1 sync. */
  lastReadMsgId?: number;
  /** Local wall-clock timestamp when this cursor was written. */
  updatedAt: number;
}

export type ReadStateMap = Record<string, ThreadReadCursor>;

export interface ThreadAttentionInfo {
  threadId: string;
  threadType: 'dm' | 'group';
  workspaceId: string;
  tier: AttentionTier;
  kind: AttentionKind;
  /** True for workflow blocked or relay_paused (renders urgent red styling). */
  urgentRed: boolean;
  /** Number of unresolved Tier 1 blockers on this thread (0 or >= 1). */
  tier1Count: number;
  /** Number of unread countable messages on this thread (>= 0). */
  unreadCount: number;
  /** Index inside thread.messages of the first unread countable message (-1 if none). */
  firstUnreadMessageIndex: number;
  /** Message ID of the first unread countable message (null if none). */
  firstUnreadMessageId: string | null;
  /** Latest activity timestamp for sidebar dynamic floating sort. */
  lastActivityTs: number;
  /** Latest non-user sender ID for desktop notification attribution. */
  latestSenderId: string | null;
}

export interface WorkspaceAttentionSummary {
  workspaceId: string;
  tier1Count: number;
  /** Number of threads classified as Tier 2 reply_needed (real question / waiting for decision). */
  replyNeededCount: number;
  unreadCount: number;
  /** Number of threads needing user action (Tier 1 blockers or Tier 2 reply_needed). */
  attentionThreadCount: number;
  hasUrgent: boolean;
}

export interface HostAttentionSummary {
  byThreadId: Record<string, ThreadAttentionInfo>;
  /** All Tier 1 threads sorted by priority: approval -> workflow_gate -> relay_paused -> latestActivityTs desc. */
  tier1Items: ThreadAttentionInfo[];
  /** Total count of Tier 1 blocked threads. */
  tier1Total: number;
  /** Number of threads classified as Tier 2 reply_needed (real question / waiting for decision). */
  replyNeededCount: number;
  /** Sum of unreadCount across all host threads. */
  unreadTotal: number;
  /** Total number of threads needing user action (Tier 1 or Tier 2 reply_needed, for "待我处理" tab count). */
  needsMeThreadCount: number;
  /** Badge number for compact aggregate indicators (unreadTotal > 0 ? unreadTotal : tier1Total). */
  aggregateBadgeCount: number;
  byWorkspaceId: Record<string, WorkspaceAttentionSummary>;
}

export interface DesensitizedNotificationPayload {
  title: string;
  body: string;
}

const RELAY_PAUSED_RE = /群聊自动接力达到上限/;

const FENCED_CODE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const MD_LINK_RE = /\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]*\)/gi;
const BARE_URL_RE = /https?:\/\/\S+/gi;
const BLOCKQUOTE_LINE_RE = /^\s*>.*$/gm;

const POLITE_CLOSING_RE = new RegExp(
  [
    '如有(?:任何)?需要(?:请)?(?:随时)?(?:告诉我|找我|联系我|告知|说)[。！？!?]*',
    '有(?:任何)?问题(?:欢迎|请)?(?:随时)?(?:找我|联系我|告诉我|问我|沟通)[。！？!?]*',
    '还有(?:什么|其他)(?:我)?可以帮(?:你|您)(?:的吗|忙的吗)?[。！？!?]*',
    '还有其他需要(?:我)?(?:帮忙|协助|处理)的吗[。！？!?]*',
    '需要我继续做什么吗[。！？!?]*',
    '如需进一步[^。！？!?]{0,20}请(?:随时)?(?:告知|联系|告诉)[。！？!?]*',
    '如果还需要[^。！？!?]{0,20}(?:随时|直接)(?:说|告诉我|找我)[。！？!?]*',
    'let me know if (?:you need|there(?:\'s| is) anything|i can help|you have any (?:other )?questions)[^.!?\n]{0,40}[.!?]*',
    '(?:is there )?anything else (?:i can|you(?:\'d| would) like me to) (?:help(?: you)?(?: with)?|do|assist(?: with)?)[^.!?\n]{0,30}[.!?]*',
    'feel free to (?:ask|reach out|let me know)[^.!?\n]{0,40}[.!?]*',
    'happy to help if you need[^.!?\n]{0,40}[.!?]*',
    'just let me know if you want[^.!?\n]{0,40}[.!?]*',
  ].join('|'),
  'gi',
);

const ACTION_REQUEST_RE = new RegExp(
  [
    '请确认',
    '请拍板',
    '请决定',
    '请选择',
    '请提供',
    '请告知',
    '请补充',
    '请回复',
    '请告诉我',
    '你倾向哪',
    '你更倾向',
    '选方案',
    '选\\s*[A-Za-z0-9甲乙一二]\\s*还是',
    '是否继续',
    '是否需要我',
    '要不要(?:我)?(?:直接|继续|现在)',
    '要我直接',
    '等你确认',
    '等你拍板',
    '等你回复',
    '需要你(?:确认|决定|拍板|选择|提供|补充)',
    '下一步(?:你)?(?:想|希望|打算)',
    '\\b(?:please confirm|please decide|please choose|please provide|please share|please let me know (?:which|what|whether|if we should)|which option|which approach|do you prefer|would you like me to|should i (?:proceed|continue|go ahead|deploy|merge|push)|do you want me to|waiting for your (?:decision|confirmation|approval|input)|can you (?:confirm|clarify|provide|share))\\b',
  ].join('|'),
  'i',
);

/**
 * Single-source check for whether a thread belongs in the "待我处理 (Needs me)" bucket.
 * Includes Tier 1 structural blockers and Tier 2 genuine reply_needed questions; excludes routine unread updates.
 */
export function isNeedsMeAttention(info: ThreadAttentionInfo | undefined): boolean {
  return Boolean(info && (info.tier === 1 || info.kind === 'reply_needed'));
}

/**
 * Resolves the unified 3-tier visual badge severity (urgent red > reply blue > routine cool grey > none).
 */
export function resolveAttentionBadgeLevel(
  tier1Total: number,
  replyNeededCount: number,
  unreadTotal: number,
): AttentionBadgeLevel {
  if (tier1Total > 0) return 'urgent';
  if (replyNeededCount > 0) return 'reply';
  if (unreadTotal > 0) return 'unread';
  return 'none';
}

/**
 * High-precision, low-false-positive detector for whether a settled AI reply explicitly requires user action.
 * Honors explicit ChatMessage.needsUserAction when provided; otherwise strips code/URLs/quotes and polite closings
 * before inspecting the final 3 non-empty lines for genuine questions or decision prompts.
 */
export function doesMessageNeedUserReply(msg: ChatMessage): boolean {
  if (typeof msg.needsUserAction === 'boolean') {
    return msg.needsUserAction;
  }
  const raw = (msg.text || '').trim();
  if (!raw) return false;

  const stripped = raw
    .replace(FENCED_CODE_RE, ' ')
    .replace(INLINE_CODE_RE, ' ')
    .replace(MD_LINK_RE, '$1')
    .replace(BARE_URL_RE, ' ')
    .replace(BLOCKQUOTE_LINE_RE, ' ');

  const lines = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return false;

  const tailWindow = lines.slice(-3).join('\n');
  const rawClauses = tailWindow
    .split(/(?<=[。！？!?；;])|(?<=\.)\s+|\n+/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  for (const clause of rawClauses) {
    // Strip polite closing phrases first so mixed sentences keep their real question while pure closings vanish.
    const substantive = clause
      .replace(POLITE_CLOSING_RE, '')
      .replace(/^[\s，,、。；;：:！!？?\-—·]+/, '')
      .replace(/[\*_~"'”’）\)】\]\s]+$/, '')
      .trim();

    if (!substantive) continue;

    if ((substantive.endsWith('?') || substantive.endsWith('？')) && substantive.length >= 4) {
      return true;
    }
    if (ACTION_REQUEST_RE.test(substantive)) {
      return true;
    }
  }

  return false;
}

/**
 * Matches legacy or default system-generated DM welcome messages that should never count as unread.
 */
export function isDefaultAutoWelcomeText(text: string): boolean {
  const trimmed = (text || '').trim();
  return (
    /^你好，我是.+（AI 引擎：.+）。/.test(trimmed) ||
    /^你好，我是\s*.+，当前由\s*.+\s*驱动。/.test(trimmed)
  );
}

/**
 * Single-source check for whether a message in a DM thread is an auto-generated welcome/greeting.
 * Only the first non-system message in a DM before any user message qualifies (when it is either the
 * sole non-system message or matches the default welcome text pattern).
 */
export function isThreadAutoWelcomeMessage(
  thread: Pick<Thread, 'type' | 'agentId' | 'messages'>,
  m: ChatMessage,
  msgIndex: number,
): boolean {
  if (thread.type !== 'dm' || m.from !== thread.agentId) return false;
  if (
    m.streaming ||
    m.approval ||
    m.steps ||
    m.relayMeta ||
    (m.relayReceipts && m.relayReceipts.length > 0) ||
    (m.adminReceipts && m.adminReceipts.length > 0) ||
    (m.workLog && m.workLog.length > 0) ||
    (m.attachments && m.attachments.length > 0)
  ) {
    return false;
  }
  if (!m.text || !m.text.trim()) return false;

  const msgs = thread.messages;
  if (msgIndex < 0 || msgIndex >= msgs.length) return false;

  for (let i = 0; i < msgIndex; i += 1) {
    const prev = msgs[i];
    if (prev.from !== 'system') {
      return false;
    }
  }

  if (isDefaultAutoWelcomeText(m.text)) {
    return true;
  }

  let nonSystemCount = 0;
  for (let i = 0; i < msgs.length; i += 1) {
    if (msgs[i].from !== 'system') {
      nonSystemCount += 1;
      if (nonSystemCount > 1) return false;
    }
  }
  return nonSystemCount === 1;
}

/**
 * Identifies a group auto-relay circuit-breaker pause notice both live (errorCode) and after reload (text).
 */
export function isRelayPausedMessage(m: ChatMessage): boolean {
  if (m.errorCode === 'relay_limit_reached') return true;
  return m.from === 'system' && RELAY_PAUSED_RE.test(m.text || '');
}

/**
 * Returns true if the thread is currently paused by a structured relay checkpoint
 * (or, for legacy nodes without relayCheckpoint, by a relay_limit_reached notice with no subsequent user message).
 */
export function hasActiveRelayPause(
  thread: Pick<Thread, 'messages' | 'relayCheckpoint'>,
): boolean {
  if (thread.relayCheckpoint !== undefined) {
    return thread.relayCheckpoint?.status === 'paused';
  }
  const msgs = thread.messages;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m.from === 'user') return false;
    if (isRelayPausedMessage(m)) return true;
  }
  return false;
}

/**
 * Determines whether a message counts toward unread counters.
 * Excludes user bubbles, streaming partials, auto-welcome greetings, and routine system notices.
 */
export function isCountableUnreadMessage(
  thread: Pick<Thread, 'type' | 'agentId' | 'messages'>,
  m: ChatMessage,
  msgIndex: number,
): boolean {
  if (m.from === 'user') return false;
  if (m.streaming === true) return false;
  if (isThreadAutoWelcomeMessage(thread, m, msgIndex)) return false;

  if (m.from === 'system') {
    return (
      isRelayPausedMessage(m) ||
      Boolean(m.approval) ||
      m.workflowMeta?.kind === 'deliverable'
    );
  }

  return Boolean(
    (m.text && m.text.trim().length > 0) ||
      (m.attachments && m.attachments.length > 0) ||
      m.approval ||
      (m.relayReceipts && m.relayReceipts.length > 0) ||
      (m.adminReceipts && m.adminReceipts.length > 0) ||
      m.workflowMeta,
  );
}

/**
 * Builds a reload-stable read cursor from the countable messages currently present in the thread.
 */
export function buildReadCursor(
  thread: Pick<Thread, 'type' | 'agentId' | 'messages' | 'historyPaged' | 'lastMessageAt' | 'lastMessageId'>,
  now = Date.now(),
): ThreadReadCursor {
  if (thread.messages.length === 0 && thread.historyPaged) {
    const lastReadMsgId =
      typeof thread.lastMessageId === 'number' && thread.lastMessageId > 0 ? thread.lastMessageId : undefined;
    return {
      countableCount: 0,
      lastTs: typeof thread.lastMessageAt === 'number' && thread.lastMessageAt > 0 ? thread.lastMessageAt : 0,
      ...(lastReadMsgId ? { lastReadMsgId } : {}),
      updatedAt: now,
    };
  }
  let countableCount = 0;
  let lastTs = 0;
  let lastReadMsgId =
    typeof thread.lastMessageId === 'number' && thread.lastMessageId > 0 ? thread.lastMessageId : 0;
  for (let i = 0; i < thread.messages.length; i += 1) {
    const m = thread.messages[i];
    if (typeof m.dbId === 'number' && m.dbId > lastReadMsgId) lastReadMsgId = m.dbId;
    if (!isCountableUnreadMessage(thread, m, i)) continue;
    countableCount += 1;
    if (typeof m.ts === 'number' && m.ts > lastTs) lastTs = m.ts;
  }
  if (typeof thread.lastMessageAt === 'number' && thread.lastMessageAt > lastTs) {
    lastTs = thread.lastMessageAt;
  }
  return {
    countableCount,
    lastTs,
    ...(lastReadMsgId > 0 ? { lastReadMsgId } : {}),
    updatedAt: now,
  };
}

/**
 * Reconciles persisted read cursors against a freshly synced host.state thread list.
 * Enforces zero-surprise onboarding: on first initialization for a (user, host) pair, all existing
 * historical messages are marked read while live unresolved Tier 1 blockers still surface independently.
 */
export function reconcileReadStateOnHostSync(
  hostThreads: Thread[],
  prevReadState: ReadStateMap,
  hasPersistedForHost: boolean,
  now = Date.now(),
): ReadStateMap {
  const next: ReadStateMap = { ...prevReadState };
  if (!hasPersistedForHost) {
    for (const t of hostThreads) {
      next[t.id] = buildReadCursor(t, now);
    }
    return next;
  }

  for (const t of hostThreads) {
    const existing = next[t.id];
    const current = buildReadCursor(t, now);
    if (!existing) {
      next[t.id] = current;
      continue;
    }
    if (t.historyPaged && t.messages.length === 0 && (t.totalMessages ?? 0) > 0) {
      continue;
    }
    if (current.countableCount < existing.countableCount) {
      next[t.id] = {
        ...existing,
        countableCount: current.countableCount,
        updatedAt: now,
      };
    }
  }
  return next;
}

/**
 * Computes unread count and first-unread anchor using the reload-stable countableCount + lastTs cursor.
 */
export function computeUnreadForThread(
  thread: Pick<
    Thread,
    'type' | 'agentId' | 'messages' | 'historyPaged' | 'totalMessages' | 'lastMessageAt' | 'lastMessageFrom' | 'lastMessageId'
  >,
  cursor?: ThreadReadCursor,
): {
  unreadCount: number;
  firstUnreadMessageIndex: number;
  firstUnreadMessageId: string | null;
} {
  if (!cursor) {
    return { unreadCount: 0, firstUnreadMessageIndex: -1, firstUnreadMessageId: null };
  }

  if (thread.historyPaged && thread.messages.length === 0 && (thread.totalMessages ?? 0) > 0) {
    if (
      typeof cursor.lastReadMsgId === 'number' &&
      cursor.lastReadMsgId > 0 &&
      typeof thread.lastMessageId === 'number' &&
      thread.lastMessageId > 0 &&
      thread.lastMessageId <= cursor.lastReadMsgId
    ) {
      return { unreadCount: 0, firstUnreadMessageIndex: -1, firstUnreadMessageId: null };
    }
    if (
      cursor.lastTs > 0 &&
      typeof thread.lastMessageAt === 'number' &&
      thread.lastMessageAt > cursor.lastTs &&
      thread.lastMessageFrom !== 'user' &&
      thread.lastMessageFrom !== 'system'
    ) {
      return { unreadCount: 1, firstUnreadMessageIndex: -1, firstUnreadMessageId: null };
    }
    return { unreadCount: 0, firstUnreadMessageIndex: -1, firstUnreadMessageId: null };
  }

  const countable: Array<{ msgIndex: number; msg: ChatMessage }> = [];
  for (let i = 0; i < thread.messages.length; i += 1) {
    const m = thread.messages[i];
    if (isCountableUnreadMessage(thread, m, i)) {
      countable.push({ msgIndex: i, msg: m });
    }
  }

  const metadataOnlyCursor = Boolean(
    cursor.countableCount === 0 && (cursor.lastTs > 0 || (cursor.lastReadMsgId ?? 0) > 0),
  );
  if (!metadataOnlyCursor && countable.length > cursor.countableCount) {
    const startPos = Math.max(0, cursor.countableCount);
    const first = countable[startPos];
    const coveredByRemoteWatermark =
      (cursor.lastTs > 0 && typeof first.msg.ts === 'number' && first.msg.ts <= cursor.lastTs) ||
      ((cursor.lastReadMsgId ?? 0) > 0 &&
        typeof first.msg.dbId === 'number' &&
        first.msg.dbId <= (cursor.lastReadMsgId ?? 0));
    if (!coveredByRemoteWatermark) {
      return {
        unreadCount: countable.length - startPos,
        firstUnreadMessageIndex: first.msgIndex,
        firstUnreadMessageId: first.msg.id,
      };
    }
  }

  if (cursor.lastTs > 0 || (cursor.lastReadMsgId ?? 0) > 0) {
    const idx = countable.findIndex((item) => {
      if ((cursor.lastReadMsgId ?? 0) > 0 && typeof item.msg.dbId === 'number' && item.msg.dbId > 0) {
        return item.msg.dbId > (cursor.lastReadMsgId ?? 0);
      }
      return cursor.lastTs > 0 && typeof item.msg.ts === 'number' && item.msg.ts > cursor.lastTs;
    });
    if (idx >= 0) {
      return {
        unreadCount: countable.length - idx,
        firstUnreadMessageIndex: countable[idx].msgIndex,
        firstUnreadMessageId: countable[idx].msg.id,
      };
    }
  }

  return { unreadCount: 0, firstUnreadMessageIndex: -1, firstUnreadMessageId: null };
}

function trimTrailingPathSep(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (s === '/' || s === '\\' || /^[A-Za-z]:[\\/]$/.test(s)) {
    return s;
  }
  return s.replace(/[\\/]+$/, '');
}

/**
 * Resolves a thread's real workspace ID (excluding virtual ws_shared) by explicit ID or longest rootPath match.
 */
export function resolveThreadWorkspaceId(
  thread: Pick<Thread, 'workspaceId' | 'workspace'>,
  workspaces: WorkspaceInfo[] = [],
): string {
  const realWorkspaces = workspaces.filter((w) => w.id && w.id !== 'ws_shared');
  if (thread.workspaceId && thread.workspaceId !== 'ws_shared') {
    if (realWorkspaces.length === 0 || realWorkspaces.some((w) => w.id === thread.workspaceId)) {
      return thread.workspaceId;
    }
  }

  const wsPath = trimTrailingPathSep(thread.workspace || '');
  if (wsPath && realWorkspaces.length > 0) {
    const sorted = realWorkspaces
      .map((w) => ({ id: w.id, root: trimTrailingPathSep(w.rootPath || '') }))
      .filter((w) => w.root.length > 0)
      .sort((a, b) => b.root.length - a.root.length);
    for (const w of sorted) {
      if (w.root === '/' || w.root === '\\') {
        if (wsPath.startsWith(w.root)) return w.id;
        continue;
      }
      if (/^[A-Za-z]:[\\/]$/.test(w.root)) {
        if (wsPath.toLowerCase().startsWith(w.root.toLowerCase())) return w.id;
        continue;
      }
      if (wsPath === w.root || wsPath.startsWith(`${w.root}/`) || wsPath.startsWith(`${w.root}\\`)) {
        return w.id;
      }
    }
  }

  return '';
}

function tier1KindPriority(kind: AttentionKind): number {
  if (kind === 'approval') return 0;
  if (kind === 'workflow_gate') return 1;
  if (kind === 'relay_paused') return 2;
  return 9;
}

/**
 * Computes the unified 4-tier attention classification for a single thread.
 */
export function computeThreadAttention(
  thread: Thread,
  cursor?: ThreadReadCursor,
  workspaces: WorkspaceInfo[] = [],
): ThreadAttentionInfo {
  const unread = computeUnreadForThread(thread, cursor);
  const hasApproval =
    thread.messages.some((m) => Boolean(m.approval && !m.approval.done)) ||
    (thread.pendingDraftCount ?? 0) > 0 ||
    thread.runStatus === 'awaiting_approval';
  const wfStatus = thread.workflow?.status;
  const hasWorkflowGate = wfStatus === 'waiting_approval' || wfStatus === 'blocked';
  const hasRelayPause = hasActiveRelayPause(thread) || thread.runStatus === 'stalled';
  const tier1Count =
    (hasApproval ? 1 : 0) + (hasWorkflowGate ? 1 : 0) + (hasRelayPause ? 1 : 0);

  let tier: AttentionTier = 4;
  let kind: AttentionKind = 'none';
  let urgentRed = false;

  if (hasApproval) {
    tier = 1;
    kind = 'approval';
    urgentRed = false;
  } else if (hasWorkflowGate) {
    tier = 1;
    kind = 'workflow_gate';
    urgentRed = wfStatus === 'blocked';
  } else if (hasRelayPause) {
    tier = 1;
    kind = 'relay_paused';
    urgentRed = true;
  } else if (unread.unreadCount > 0) {
    const isSettled =
      thread.typing.length === 0 &&
      !thread.messages.some((m) => m.streaming === true) &&
      thread.workflow?.status !== 'running';

    let latestUnreadAiMsg: ChatMessage | null = null;
    if (isSettled && unread.firstUnreadMessageIndex >= 0) {
      for (let i = thread.messages.length - 1; i >= unread.firstUnreadMessageIndex; i -= 1) {
        const m = thread.messages[i];
        if (!isCountableUnreadMessage(thread, m, i)) continue;
        if (m.from !== 'user' && m.from !== 'system' && m.from !== 'relay') {
          latestUnreadAiMsg = m;
          break;
        }
      }
    }

    if (isSettled && latestUnreadAiMsg && doesMessageNeedUserReply(latestUnreadAiMsg)) {
      tier = 2;
      kind = 'reply_needed';
    } else {
      tier = 3;
      kind = 'unread';
    }
  }

  let lastActivityTs = 0;
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    const ts = thread.messages[i]?.ts;
    if (typeof ts === 'number' && ts > lastActivityTs) {
      lastActivityTs = ts;
    }
  }
  if (typeof thread.lastMessageAt === 'number' && thread.lastMessageAt > lastActivityTs) {
    lastActivityTs = thread.lastMessageAt;
  }
  if (typeof thread.workflow?.updatedAt === 'number' && thread.workflow.updatedAt > lastActivityTs) {
    lastActivityTs = thread.workflow.updatedAt;
  }

  let latestSenderId: string | null = null;
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    const m = thread.messages[i];
    if (m.from !== 'user' && m.from !== 'system' && m.from !== 'relay') {
      latestSenderId = m.from;
      break;
    }
  }
  if (
    !latestSenderId &&
    thread.lastMessageFrom &&
    thread.lastMessageFrom !== 'user' &&
    thread.lastMessageFrom !== 'system' &&
    thread.lastMessageFrom !== 'relay'
  ) {
    latestSenderId = thread.lastMessageFrom.includes(':')
      ? thread.lastMessageFrom
      : thread.hostId
        ? `${thread.hostId}:${thread.lastMessageFrom}`
        : thread.lastMessageFrom;
  }
  if (!latestSenderId && thread.agentId) {
    latestSenderId = thread.agentId;
  }

  return {
    threadId: thread.id,
    threadType: thread.type,
    workspaceId: resolveThreadWorkspaceId(thread, workspaces),
    tier,
    kind,
    urgentRed,
    tier1Count,
    unreadCount: unread.unreadCount,
    firstUnreadMessageIndex: unread.firstUnreadMessageIndex,
    firstUnreadMessageId: unread.firstUnreadMessageId,
    lastActivityTs,
    latestSenderId,
  };
}

/**
 * Aggregates attention across all threads on the active host and groups metrics by workspace.
 */
export function computeHostAttentionSummary(
  hostThreads: Thread[],
  readState: ReadStateMap,
  workspaces: WorkspaceInfo[] = [],
): HostAttentionSummary {
  const byThreadId: Record<string, ThreadAttentionInfo> = {};
  const tier1Items: ThreadAttentionInfo[] = [];
  const byWorkspaceId: Record<string, WorkspaceAttentionSummary> = {};
  let replyNeededCount = 0;
  let unreadTotal = 0;
  let needsMeThreadCount = 0;

  for (const t of hostThreads) {
    const info = computeThreadAttention(t, readState[t.id], workspaces);
    byThreadId[t.id] = info;
    if (info.tier === 1) {
      tier1Items.push(info);
    }
    if (info.kind === 'reply_needed') {
      replyNeededCount += 1;
    }
    unreadTotal += info.unreadCount;
    if (isNeedsMeAttention(info)) {
      needsMeThreadCount += 1;
    }

    const wsKey = info.workspaceId || '';
    const prevWs = byWorkspaceId[wsKey] ?? {
      workspaceId: wsKey,
      tier1Count: 0,
      replyNeededCount: 0,
      unreadCount: 0,
      attentionThreadCount: 0,
      hasUrgent: false,
    };
    if (info.tier === 1) {
      prevWs.tier1Count += 1;
      prevWs.hasUrgent = true;
    }
    if (info.kind === 'reply_needed') {
      prevWs.replyNeededCount += 1;
    }
    prevWs.unreadCount += info.unreadCount;
    if (isNeedsMeAttention(info)) {
      prevWs.attentionThreadCount += 1;
    }
    byWorkspaceId[wsKey] = prevWs;
  }

  tier1Items.sort((a, b) => {
    const pDiff = tier1KindPriority(a.kind) - tier1KindPriority(b.kind);
    if (pDiff !== 0) return pDiff;
    if (b.lastActivityTs !== a.lastActivityTs) return b.lastActivityTs - a.lastActivityTs;
    return a.threadId.localeCompare(b.threadId);
  });

  const tier1Total = tier1Items.length;
  const aggregateBadgeCount = unreadTotal > 0 ? unreadTotal : tier1Total;

  return {
    byThreadId,
    tier1Items,
    tier1Total,
    replyNeededCount,
    unreadTotal,
    needsMeThreadCount,
    aggregateBadgeCount,
    byWorkspaceId,
  };
}

/**
 * Summarizes pending attention in workspaces other than the currently selected workspace.
 * When selectedWorkspaceId === 'all', returns { count: 0, urgent: false } to avoid redundant badges.
 */
export function computeOtherWorkspacesAttention(
  summary: HostAttentionSummary,
  selectedWorkspaceId: string,
): { count: number; urgent: boolean } {
  if (!selectedWorkspaceId || selectedWorkspaceId === 'all') {
    return { count: 0, urgent: false };
  }
  let count = 0;
  let urgent = false;
  for (const [wsId, wsSummary] of Object.entries(summary.byWorkspaceId)) {
    if (wsId === selectedWorkspaceId) continue;
    const wsCount = wsSummary.unreadCount > 0 ? wsSummary.unreadCount : wsSummary.tier1Count;
    count += wsCount;
    if (wsSummary.tier1Count > 0) {
      urgent = true;
    }
  }
  return { count, urgent };
}

/**
 * Safely parses persisted notifyLevel from storage; any missing or invalid value defaults to 'important'.
 */
export function parseNotifyLevel(raw: unknown): NotifyLevel {
  if (raw === 'all' || raw === 'important' || raw === 'mute') {
    return raw;
  }
  return 'important';
}

/**
 * Compares two threads for sidebar sorting in either 'all' (dynamic floating) or 'needs_me' (Tier 1 first).
 */
export function compareThreadsForSidebar(
  aInfo: ThreadAttentionInfo | undefined,
  bInfo: ThreadAttentionInfo | undefined,
  aFallbackOrder: number,
  bFallbackOrder: number,
  filterMode: SidebarFilterMode,
): number {
  const aTier = aInfo?.tier ?? 4;
  const bTier = bInfo?.tier ?? 4;
  const aTs = aInfo?.lastActivityTs ?? 0;
  const bTs = bInfo?.lastActivityTs ?? 0;
  const aUnread = aInfo?.unreadCount ?? 0;
  const bUnread = bInfo?.unreadCount ?? 0;

  if (filterMode === 'needs_me') {
    const aIsTier1 = aTier === 1 ? 1 : 0;
    const bIsTier1 = bTier === 1 ? 1 : 0;
    if (bIsTier1 !== aIsTier1) return bIsTier1 - aIsTier1;
    if (aIsTier1 === 1 && bIsTier1 === 1) {
      const pDiff = tier1KindPriority(aInfo!.kind) - tier1KindPriority(bInfo!.kind);
      if (pDiff !== 0) return pDiff;
    }
    if (bTs !== aTs) return bTs - aTs;
    if (bUnread !== aUnread) return bUnread - aUnread;
    return aFallbackOrder - bFallbackOrder;
  }

  if (bTs !== aTs) return bTs - aTs;
  const aIsTier1 = aTier === 1 ? 1 : 0;
  const bIsTier1 = bTier === 1 ? 1 : 0;
  if (bIsTier1 !== aIsTier1) return bIsTier1 - aIsTier1;
  return aFallbackOrder - bFallbackOrder;
}

/**
 * Anti-spam guard evaluated after the 1800ms debounce window on turn.completed.
 * Suppresses completion alerts while group handoffs or automated workflows are still actively running.
 * Under default 'important' level, only genuine reply_needed items trigger desktop notifications.
 */
export function shouldEmitCompletionNotification(
  thread: Pick<Thread, 'typing' | 'messages' | 'workflow'>,
  unreadCount: number,
  isActivelyReadingThread: boolean,
  notifyLevel: NotifyLevel,
  attentionKind: AttentionKind = 'unread',
): boolean {
  if (notifyLevel === 'mute') return false;
  if (notifyLevel === 'important' && attentionKind !== 'reply_needed') return false;
  if (notifyLevel === 'all' && attentionKind !== 'reply_needed' && attentionKind !== 'unread') {
    return false;
  }
  if (isActivelyReadingThread) return false;
  if (unreadCount <= 0) return false;
  if (thread.typing.length > 0) return false;
  if (thread.messages.some((m) => m.streaming === true)) return false;
  if (thread.workflow?.status === 'running') return false;
  return true;
}

/**
 * Formats compact numeric badges (caps values > 99 at '99+').
 */
export function formatBadgeCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  return n > 99 ? '99+' : String(Math.floor(n));
}

function sanitizeLabel(raw: string | undefined, fallback: string): string {
  const clean = (raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback;
  return clean.length > 40 ? `${clean.slice(0, 39)}…` : clean;
}

/**
 * Generates strictly desensitized bilingual desktop notification copy.
 * Never accepts or interpolates raw shell commands, local file paths, or message body text.
 */
export function buildDesensitizedNotification(
  kind: 'approval' | 'workflow_gate' | 'relay_paused' | 'reply_needed' | 'unread',
  threadName: string,
  senderName: string | undefined,
  lang: 'zh' | 'en',
): DesensitizedNotificationPayload {
  const safeThread = sanitizeLabel(threadName, 'MuseDesk');
  const safeSender = sanitizeLabel(senderName, '');

  if (kind === 'approval') {
    return lang === 'zh'
      ? {
          title: `${safeThread} · 等待确认`,
          body: '有一项操作需要你确认，点击直达处理。',
        }
      : {
          title: `${safeThread} · Approval needed`,
          body: 'An action needs your confirmation. Click to review.',
        };
  }

  if (kind === 'workflow_gate') {
    return lang === 'zh'
      ? {
          title: `${safeThread} · 等你拍板`,
          body: '当前阶段需要你拍板确认，点击查看结果。',
        }
      : {
          title: `${safeThread} · Sign-off needed`,
          body: 'A workflow milestone needs your decision. Click to open.',
        };
  }

  if (kind === 'relay_paused') {
    return lang === 'zh'
      ? {
          title: `${safeThread} · 协作已暂停`,
          body: '群聊自动协作已暂停，需要你回复确认方向。',
        }
      : {
          title: `${safeThread} · Group paused`,
          body: 'Group handoff paused. Click to review and continue.',
        };
  }

  if (kind === 'reply_needed') {
    return lang === 'zh'
      ? {
          title: `${safeThread} · 等你回复`,
          body: safeSender ? `${safeSender}有明确问题等你确认，点击直达。` : '有明确问题等你确认，点击直达。',
        }
      : {
          title: `${safeThread} · Reply needed`,
          body: safeSender
            ? `${safeSender} has a question waiting for you. Click to open.`
            : 'A question is waiting for your reply. Click to open.',
        };
  }

  return lang === 'zh'
    ? {
        title: `${safeThread} · 有新回复`,
        body: safeSender ? `${safeSender}已完成回复，点击查看详情。` : '已完成回复，点击查看详情。',
      }
    : {
        title: `${safeThread} · New reply`,
        body: safeSender ? `${safeSender} finished replying. Click to view.` : 'Finished replying. Click to view.',
      };
}
