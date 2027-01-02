import { useSyncExternalStore } from 'react';
import { stripMessageCopyText } from '@/features/chat/messageQuickActions';
import { formatExportTimestamp, redactSensitiveTokens, sanitizeMarkdownHeading } from '@/lib/markdownExport';

export const STARRED_MESSAGES_STORAGE_KEY = 'musedesk:starred-messages:v1';
export const MAX_STARRED_PER_THREAD = 30;
export const MAX_STARRED_GLOBAL = 150;
export const MAX_STARRED_EXCERPT_CHARS = 180;
export const MAX_STARRED_SENDER_CHARS = 40;
export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?: (key: string) => void; }
export interface StarredMessageRecord { messageId: string; dbId?: number; senderLabel: string; excerpt: string; ts: number; starredAt: number; }
export interface StarredMessageInput { messageId: string; dbId?: number; senderLabel: string; rawText: string; ts?: number; }
export type StarredMessagesMap = Record<string, StarredMessageRecord[]>;
export const EMPTY_STARRED_LIST: readonly StarredMessageRecord[] = Object.freeze([]);
let memoryMap: StarredMessagesMap = {};
let hydratedFromDefault = false;
const listeners = new Set<() => void>();

const resolveDefaultStorage = (): StorageLike | null => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const clipCodePoints = (raw: string, max: number) => { const c = Array.from(raw); return c.length <= max ? raw : `${c.slice(0, max).join('')}…`; };
const toPositiveNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const sanitizeSender = (raw: string) => clipCodePoints(redactSensitiveTokens(raw || '').replace(/\s+/g, ' ').trim() || 'Message', MAX_STARRED_SENDER_CHARS);

export function buildStarredThreadKey(hostId?: string | null, threadId?: string | null): string {
  const h = (hostId ?? '').trim(); const t = (threadId ?? '').trim();
  return h && t ? `${h}::${t}` : '';
}

export function buildStarredExcerpt(rawText: string): string {
  return clipCodePoints(redactSensitiveTokens(stripMessageCopyText(rawText || '')).replace(/\s+/g, ' ').trim(), MAX_STARRED_EXCERPT_CHARS);
}

function sanitizeRecord(raw: unknown): StarredMessageRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const messageId = typeof r.messageId === 'string' ? r.messageId.trim() : '';
  const excerpt = typeof r.excerpt === 'string' ? buildStarredExcerpt(r.excerpt) : '';
  if (!messageId || !excerpt) return null;
  const out: StarredMessageRecord = { messageId, senderLabel: sanitizeSender(typeof r.senderLabel === 'string' ? r.senderLabel : ''), excerpt, ts: toPositiveNum(r.ts), starredAt: toPositiveNum(r.starredAt) };
  const dbId = toPositiveNum(r.dbId);
  if (dbId > 0) out.dbId = Math.floor(dbId);
  return out;
}

function pruneStarredMap(map: StarredMessagesMap): StarredMessagesMap {
  const flat: Array<{ key: string; rec: StarredMessageRecord }> = [];
  for (const [key, list] of Object.entries(map)) {
    if (!key || !Array.isArray(list)) continue;
    const seen = new Set<string>();
    let kept = 0;
    for (const rec of [...list].sort((a, b) => b.starredAt - a.starredAt)) {
      if (seen.has(rec.messageId)) continue;
      seen.add(rec.messageId);
      flat.push({ key, rec });
      if (++kept >= MAX_STARRED_PER_THREAD) break;
    }
  }
  flat.sort((a, b) => b.rec.starredAt - a.rec.starredAt);
  const out: StarredMessagesMap = {};
  for (const { key, rec } of flat.slice(0, MAX_STARRED_GLOBAL)) (out[key] ??= []).push(rec);
  return out;
}

function sanitizeMap(parsed: unknown): StarredMessagesMap {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const rawMap: StarredMessagesMap = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!k || !Array.isArray(v)) continue;
    const list = v.map(sanitizeRecord).filter((item): item is StarredMessageRecord => item !== null);
    if (list.length > 0) rawMap[k] = list;
  }
  return pruneStarredMap(rawMap);
}

export function readStarredMessagesMap(storage?: StorageLike | null): StarredMessagesMap {
  if (storage !== undefined) {
    if (!storage) return {};
    try { const raw = storage.getItem(STARRED_MESSAGES_STORAGE_KEY); return raw ? sanitizeMap(JSON.parse(raw)) : {}; } catch { return {}; }
  }
  if (!hydratedFromDefault) {
    hydratedFromDefault = true;
    const store = resolveDefaultStorage();
    if (store) { try { const raw = store.getItem(STARRED_MESSAGES_STORAGE_KEY); if (raw) memoryMap = sanitizeMap(JSON.parse(raw)); } catch { /* memory fallback */ } }
  }
  return memoryMap;
}

function persistStarredMap(map: StarredMessagesMap, storage?: StorageLike | null): StarredMessagesMap {
  const pruned = pruneStarredMap(map);
  const useDefault = storage === undefined;
  if (useDefault) { memoryMap = pruned; hydratedFromDefault = true; }
  const target = useDefault ? resolveDefaultStorage() : storage;
  if (target) {
    try {
      if (Object.keys(pruned).length === 0 && typeof target.removeItem === 'function') target.removeItem(STARRED_MESSAGES_STORAGE_KEY);
      else target.setItem(STARRED_MESSAGES_STORAGE_KEY, JSON.stringify(pruned));
    } catch { /* privacy mode / quota full */ }
  }
  if (useDefault) { for (const fn of listeners) fn(); }
  return pruned;
}

export function getStarredMessages(hostId?: string | null, threadId?: string | null, storage?: StorageLike | null): readonly StarredMessageRecord[] {
  const key = buildStarredThreadKey(hostId, threadId);
  return key ? (readStarredMessagesMap(storage)[key] ?? EMPTY_STARRED_LIST) : EMPTY_STARRED_LIST;
}

function dropByMessageId(current: StarredMessagesMap, key: string, msgId: string, storage?: StorageLike | null): StarredMessagesMap {
  const remaining = (current[key] ?? []).filter((item) => item.messageId !== msgId);
  const nextMap = { ...current };
  if (remaining.length > 0) nextMap[key] = remaining; else delete nextMap[key];
  return persistStarredMap(nextMap, storage);
}

export function toggleStarredMessage(
  hostId: string | null | undefined, threadId: string | null | undefined, input: StarredMessageInput, opts?: { storage?: StorageLike | null; nowMs?: number },
): { starred: boolean; items: readonly StarredMessageRecord[] } {
  const key = buildStarredThreadKey(hostId, threadId);
  const msgId = (input.messageId || '').trim();
  if (!key || !msgId) return { starred: false, items: EMPTY_STARRED_LIST };
  const current = readStarredMessagesMap(opts?.storage);
  const list = current[key] ?? [];
  if (list.some((item) => item.messageId === msgId)) return { starred: false, items: dropByMessageId(current, key, msgId, opts?.storage)[key] ?? EMPTY_STARRED_LIST };
  const excerpt = buildStarredExcerpt(input.rawText);
  if (!excerpt) return { starred: false, items: list.length > 0 ? list : EMPTY_STARRED_LIST };
  const rec: StarredMessageRecord = { messageId: msgId, senderLabel: sanitizeSender(input.senderLabel), excerpt, ts: toPositiveNum(input.ts), starredAt: opts?.nowMs ?? Date.now() };
  const dbId = toPositiveNum(input.dbId);
  if (dbId > 0) rec.dbId = Math.floor(dbId);
  const saved = persistStarredMap({ ...current, [key]: [rec, ...list] }, opts?.storage);
  return { starred: true, items: saved[key] ?? EMPTY_STARRED_LIST };
}

export function removeStarredMessage(hostId: string | null | undefined, threadId: string | null | undefined, messageId: string, opts?: { storage?: StorageLike | null }): boolean {
  const key = buildStarredThreadKey(hostId, threadId);
  const msgId = messageId.trim();
  if (!key || !msgId) return false;
  const current = readStarredMessagesMap(opts?.storage);
  if (!current[key]?.some((item) => item.messageId === msgId)) return false;
  dropByMessageId(current, key, msgId, opts?.storage);
  return true;
}

export function buildStarredDigestMarkdown(opts: { threadTitle?: string; items: readonly StarredMessageRecord[]; isZh: boolean }): string {
  const heading = sanitizeMarkdownHeading(opts.threadTitle, opts.isZh ? '当前会话' : 'Current thread');
  const title = opts.isZh ? `# 收藏消息摘要 — ${heading}` : `# Starred Messages Digest — ${heading}`;
  if (opts.items.length === 0) return `${title}\n\n${opts.isZh ? '_暂无收藏消息_' : '_No starred messages_'}`;
  const lines = opts.items.map((item) => {
    const sender = redactSensitiveTokens(item.senderLabel).replace(/\s+/g, ' ').trim();
    const excerpt = redactSensitiveTokens(item.excerpt).replace(/\s+/g, ' ').trim();
    const timeStr = formatExportTimestamp(item.ts);
    return opts.isZh ? `- **${sender}**${timeStr ? ` (${timeStr})` : ''}：${excerpt}` : `- **${sender}**${timeStr ? ` (${timeStr})` : ''}: ${excerpt}`;
  });
  return `${title}\n\n${lines.join('\n')}`;
}

export function subscribeStarredMessages(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function resetStarredMessagesMemoryForTest(): void { memoryMap = {}; hydratedFromDefault = false; }
export function useStarredMessages(hostId?: string | null, threadId?: string | null): readonly StarredMessageRecord[] {
  const getSnapshot = () => getStarredMessages(hostId, threadId);
  try { return useSyncExternalStore(subscribeStarredMessages, getSnapshot, () => EMPTY_STARRED_LIST); } catch { return getSnapshot(); }
}
