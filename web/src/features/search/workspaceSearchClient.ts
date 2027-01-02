import { dispatchFeedRevealMessage } from '@/features/chat/chatFeedWindowLogic';
import { GENERAL_WORKSPACE_ID, matchesSelectedWorkspace } from '@/features/sidebar/workspaceScope';
import { hostWS } from '@/lib/ws';
import { getMinDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { SharedDoc, Thread, WorkspaceInfo, WsEnvelope } from '@/types/musedesk';

export interface WorkspaceMessageHit {
  messageId: string; dbId: number; threadId: string; threadName: string;
  threadType: 'dm' | 'group'; sender: string; snippet: string; ts: number;
}
export interface WorkspaceDocHit {
  id: string; title: string; summary: string; sourceEngine: string; updatedAt: number;
}
export interface WorkspaceSearchResult {
  ok: boolean; requestId: string; workspaceId: string; query: string;
  error?: string; messages: WorkspaceMessageHit[]; docs: WorkspaceDocHit[];
}

const DETAILS_MARKER_RE = /<!--\s*MUSEDESK_DETAILS\s*-->/gi;
const HIGHLIGHT_CLASSES = ['ring-2', 'ring-[var(--accent)]', 'rounded-2xl', 'transition-shadow'];
let activeJumpNonce = 0;

export const stripDetailsMarker = (text: string): string =>
  String(text || '').replace(DETAILS_MARKER_RE, ' ').replace(/\s+/g, ' ').trim();

export function extractCenteredSnippet(rawText: string, query: string, maxLen = 140): string {
  const clean = stripDetailsMarker(rawText);
  if (!clean || clean.length <= maxLen) return clean;
  const q = query.trim().toLowerCase(), idx = q ? clean.toLowerCase().indexOf(q) : 0;
  if (idx < 0) return `${clean.slice(0, maxLen - 1)}…`;
  const start = Math.max(0, Math.min(idx - Math.max(0, Math.floor((maxLen - q.length) / 2)), clean.length - maxLen));
  const end = Math.min(clean.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

export const resolveFullThreadId = (hostId: string, threadId: string): string => {
  const clean = String(threadId || '').trim();
  return !clean || !hostId || clean.startsWith(`${hostId}:`) ? clean : `${hostId}:${clean}`;
};

export function parseWorkspaceSearchEnvelope(env: WsEnvelope | null | undefined): WorkspaceSearchResult | null {
  if (!env || env.type !== 'workspace.search.result') return null;
  const b = (env.body || {}) as Record<string, unknown>;
  const mapList = <T,>(arr: unknown, fn: (r: Record<string, unknown>) => T): T[] =>
    Array.isArray(arr) ? arr.map((x) => fn((x || {}) as Record<string, unknown>)) : [];
  return {
    ok: b.ok !== false, requestId: String(b.requestId || ''), workspaceId: String(b.workspaceId || ''),
    query: String(b.query || ''), error: typeof b.error === 'string' && b.error ? b.error : undefined,
    messages: mapList(b.messages, (r) => ({
      messageId: String(r.messageId || ''), dbId: Number(r.dbId || 0), threadId: String(r.threadId || ''),
      threadName: String(r.threadName || ''), threadType: r.threadType === 'group' ? 'group' : 'dm',
      sender: String(r.sender || ''), snippet: String(r.snippet || ''), ts: Number(r.ts || 0),
    })),
    docs: mapList(b.docs, (r) => ({
      id: String(r.id || ''), title: String(r.title || ''), summary: String(r.summary || ''),
      sourceEngine: String(r.sourceEngine || ''), updatedAt: Number(r.updatedAt || 0),
    })),
  };
}

export function searchWorkspaceRemote(
  workspaceId: string, query: string, requestId: string,
  opts?: { limit?: number; timeoutMs?: number; signal?: AbortSignal },
): Promise<WorkspaceSearchResult> {
  const cleanQuery = query.trim();
  const effectiveWs = !workspaceId || workspaceId === 'ws_shared' ? GENERAL_WORKSPACE_ID : workspaceId;
  const empty = (error?: string): WorkspaceSearchResult => ({
    ok: !error, requestId, workspaceId: effectiveWs, query: cleanQuery, error, messages: [], docs: [],
  });
  if (!cleanQuery || typeof window === 'undefined' || opts?.signal?.aborted) return Promise.resolve(empty());
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: WorkspaceSearchResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      opts?.signal?.removeEventListener('abort', onAbort);
      resolve(res);
    };
    const onAbort = () => finish(empty('aborted'));
    const onEnv = (evt: Event) => {
      const parsed = parseWorkspaceSearchEnvelope((evt as CustomEvent<WsEnvelope>).detail);
      if (parsed && parsed.requestId === requestId) finish(parsed);
    };
    const timer = window.setTimeout(() => finish(empty('timeout')), opts?.timeoutMs ?? 8000);
    window.addEventListener('musedesk:ws-envelope', onEnv);
    opts?.signal?.addEventListener('abort', onAbort, { once: true });
    if (!hostWS.send('workspace.search', '', '', { requestId, workspaceId: effectiveWs, query: cleanQuery, limit: opts?.limit ?? 15 })) finish(empty('offline'));
  });
}

export function scheduleDebouncedWorkspaceSearch(params: {
  workspaceId: string; query: string; delayMs?: number; limit?: number;
  getSeq: () => number; nextSeq: () => number; onResult: (res: WorkspaceSearchResult) => void;
}): () => void {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => {
    const seq = params.nextSeq();
    void searchWorkspaceRemote(params.workspaceId, params.query, `ws_search_${seq}_${Date.now()}`, { limit: params.limit ?? 15, signal: ctrl?.signal })
      .then((res) => { if (!ctrl?.signal.aborted && params.getSeq() === seq) params.onResult(res); });
  }, params.delayMs ?? 200);
  return () => { clearTimeout(timer); ctrl?.abort(); };
}

export function searchMemberLocal(
  threads: Thread[], docs: SharedDoc[], query: string, limit = 15, workspaceId = 'all', workspaces: WorkspaceInfo[] = [],
): WorkspaceSearchResult {
  const cleanQuery = query.trim(), qLower = cleanQuery.toLowerCase();
  if (!qLower) return { ok: true, requestId: 'local', workspaceId, query: '', messages: [], docs: [] };
  const msgHits: WorkspaceMessageHit[] = [];
  for (const t of threads) {
    if (workspaceId !== 'all' && !matchesSelectedWorkspace(workspaceId, workspaces, t.workspace, t.workspaceId)) continue;
    for (const m of t.messages) {
      const stripped = m.from === 'system' || !m.text ? '' : stripDetailsMarker(m.text);
      if (!stripped || !stripped.toLowerCase().includes(qLower)) continue;
      msgHits.push({
        messageId: m.id, dbId: m.dbId ?? 0, threadId: t.id, threadName: t.name,
        threadType: t.type, sender: m.from, snippet: extractCenteredSnippet(stripped, cleanQuery, 140), ts: m.ts || 0,
      });
    }
  }
  msgHits.sort((a, b) => b.ts - a.ts || b.dbId - a.dbId);
  const docHits: WorkspaceDocHit[] = docs
    .filter((d) => (workspaceId === 'all' || matchesSelectedWorkspace(workspaceId, workspaces, undefined, d.workspaceId)) &&
      (d.title.toLowerCase().includes(qLower) || d.summary.toLowerCase().includes(qLower)))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, limit)
    .map((d) => ({ id: d.id, title: d.title, summary: d.summary.slice(0, 200), sourceEngine: d.sourceEngine, updatedAt: d.updatedAt }));
  return { ok: true, requestId: 'local', workspaceId, query: cleanQuery, messages: msgHits.slice(0, limit), docs: docHits };
}

export async function jumpToSearchedMessage(
  hostId: string, fullThreadId: string, messageId: string, dbId?: number,
  opts?: { maxWaitMs?: number; pollMs?: number; highlightMs?: number; maxBackfillPages?: number },
): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const nonce = ++activeJumpNonce, resolvedTid = resolveFullThreadId(hostId, fullThreadId);
  const deadline = Date.now() + (opts?.maxWaitMs ?? 2500);
  let backfillCount = 0;
  dispatchFeedRevealMessage({ threadId: resolvedTid, messageId, dbId });
  while (Date.now() <= deadline) {
    if (nonce !== activeJumpNonce) return false;
    const byDb = typeof dbId === 'number' && dbId > 0 ? document.querySelector<HTMLElement>(`[data-message-db-id="${Math.floor(dbId)}"]`) : null;
    const el = byDb ?? (messageId ? Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).find((n) => n.getAttribute('data-message-id') === messageId) ?? null : null);
    if (el) {
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      el.classList?.add(...HIGHLIGHT_CLASSES);
      setTimeout(() => el.classList?.remove(...HIGHLIGHT_CLASSES), opts?.highlightMs ?? 2000);
      return true;
    }
    dispatchFeedRevealMessage({ threadId: resolvedTid, messageId, dbId });
    if (typeof dbId === 'number' && dbId > 0 && backfillCount < (opts?.maxBackfillPages ?? 2)) {
      const st = useWorkspaceStore.getState(), th = st.threads.find((t) => t.id === resolvedTid), oldest = th ? getMinDbId(th.messages) : 0;
      if (th && oldest > dbId && th.hasMoreBefore !== false && !st.loadingOlderByThread[resolvedTid]) {
        backfillCount += 1;
        st.fetchThreadMessages(resolvedTid, { beforeId: oldest, limit: 30 });
      }
    }
    await new Promise((r) => setTimeout(r, opts?.pollMs ?? 100));
  }
  return false;
}
