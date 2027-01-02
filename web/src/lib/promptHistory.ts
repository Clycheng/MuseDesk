import { type ImeKeyEventLike, isImeComposingKeyEvent } from '@/lib/imeGuard';
import { extractUserMessageFileRefs } from '@/lib/workspaceFiles';

export const PROMPT_HISTORY_STORAGE_KEY = 'musedesk:prompt-history:v1';
export const MAX_PROMPT_HISTORY_PER_THREAD = 30;
export const MAX_PROMPT_HISTORY_THREADS = 40;
export const MAX_PROMPT_HISTORY_CHARS = 4000;
export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?: (key: string) => void; }
export interface PromptHistoryRecord { entries: string[]; updatedAt: number; }
export type PromptHistoryMap = Record<string, PromptHistoryRecord>;
export interface PromptHistoryNavState { index: number; total: number; savedDraft: string; }
export interface PromptHistoryStepResult { nextInput: string; nextNav: PromptHistoryNavState | null; cursorPlacement: 'start' | 'end'; }
export interface PromptHistoryKeyLike extends ImeKeyEventLike { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; }
export interface PromptHistoryMessageLike { from?: string; streaming?: boolean; text?: string; }
let memoryHistory: PromptHistoryMap = {};
let hydratedFromDefault = false;
const resolveDefaultStorage = (): StorageLike | null => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const clipPromptText = (raw: string): string => {
  const t = raw.trim();
  if (!t) return '';
  const chars = Array.from(t);
  return chars.length <= MAX_PROMPT_HISTORY_CHARS ? t : chars.slice(0, MAX_PROMPT_HISTORY_CHARS).join('');
};

export function buildPromptHistoryKey(hostId?: string | null, threadId?: string | null): string {
  const h = (hostId ?? '').trim(); const t = (threadId ?? '').trim();
  return h && t ? `${h}::${t}` : '';
}

function dedupeAndCapEntries(rawEntries: unknown[]): string[] {
  const out: string[] = [];
  for (const item of rawEntries) {
    if (typeof item !== 'string') continue;
    const clipped = clipPromptText(item);
    if (!clipped || out[out.length - 1] === clipped) continue;
    out.push(clipped);
    if (out.length >= MAX_PROMPT_HISTORY_PER_THREAD) break;
  }
  return out;
}

function pruneHistoryMap(map: PromptHistoryMap): PromptHistoryMap {
  const pairs = Object.entries(map).filter(([k, v]) => Boolean(k) && Array.isArray(v.entries) && v.entries.length > 0);
  if (pairs.length <= MAX_PROMPT_HISTORY_THREADS) return Object.fromEntries(pairs);
  pairs.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(pairs.slice(0, MAX_PROMPT_HISTORY_THREADS));
}

function sanitizeHistoryMap(parsed: unknown): PromptHistoryMap {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: PromptHistoryMap = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const rec = v as { entries?: unknown; updatedAt?: unknown };
    if (!Array.isArray(rec.entries)) continue;
    const entries = dedupeAndCapEntries(rec.entries);
    if (entries.length === 0) continue;
    out[k] = { entries, updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0 };
  }
  return pruneHistoryMap(out);
}

export function readPromptHistoryMap(storage?: StorageLike | null): PromptHistoryMap {
  if (storage !== undefined) {
    if (!storage) return {};
    try { const raw = storage.getItem(PROMPT_HISTORY_STORAGE_KEY); return raw ? sanitizeHistoryMap(JSON.parse(raw)) : {}; } catch { return {}; }
  }
  if (!hydratedFromDefault) {
    hydratedFromDefault = true;
    const store = resolveDefaultStorage();
    if (store) { try { const raw = store.getItem(PROMPT_HISTORY_STORAGE_KEY); if (raw) memoryHistory = sanitizeHistoryMap(JSON.parse(raw)); } catch { /* memory fallback */ } }
  }
  return memoryHistory;
}

function persistHistoryMap(map: PromptHistoryMap, storage?: StorageLike | null): void {
  const pruned = pruneHistoryMap(map);
  const useDefault = storage === undefined;
  if (useDefault) { memoryHistory = pruned; hydratedFromDefault = true; }
  const target = useDefault ? resolveDefaultStorage() : storage;
  if (target) {
    try {
      if (Object.keys(pruned).length === 0 && typeof target.removeItem === 'function') target.removeItem(PROMPT_HISTORY_STORAGE_KEY);
      else target.setItem(PROMPT_HISTORY_STORAGE_KEY, JSON.stringify(pruned));
    } catch { /* privacy mode / quota full */ }
  }
}

export function getPromptHistory(hostId?: string | null, threadId?: string | null, storage?: StorageLike | null): readonly string[] {
  const key = buildPromptHistoryKey(hostId, threadId);
  return key ? (readPromptHistoryMap(storage)[key]?.entries ?? []) : [];
}

export function recordPromptHistory(hostId: string | null | undefined, threadId: string | null | undefined, rawText: string, opts?: { storage?: StorageLike | null; nowMs?: number }): boolean {
  const key = buildPromptHistoryKey(hostId, threadId);
  const clipped = clipPromptText(rawText);
  if (!key || !clipped) return false;
  const current = readPromptHistoryMap(opts?.storage);
  const prevEntries = current[key]?.entries ?? [];
  const nextEntries = prevEntries[0] === clipped ? prevEntries : [clipped, ...prevEntries].slice(0, MAX_PROMPT_HISTORY_PER_THREAD);
  persistHistoryMap({ ...current, [key]: { entries: nextEntries, updatedAt: opts?.nowMs ?? Date.now() } }, opts?.storage);
  return true;
}

export function resolveEffectivePromptHistory(
  hostId?: string | null, threadId?: string | null, loadedMessages?: readonly PromptHistoryMessageLike[] | null, storage?: StorageLike | null,
): readonly string[] {
  const local = getPromptHistory(hostId, threadId, storage);
  if (local.length > 0 || !loadedMessages?.length) return local;
  const out: string[] = [];
  for (let i = loadedMessages.length - 1; i >= 0; i -= 1) {
    const m = loadedMessages[i];
    if (m.from !== 'user' || m.streaming) continue;
    const clipped = clipPromptText(extractUserMessageFileRefs(m.text || '').body);
    if (!clipped || out[out.length - 1] === clipped) continue;
    out.push(clipped);
    if (out.length >= MAX_PROMPT_HISTORY_PER_THREAD) break;
  }
  return out;
}

export const isCursorOnFirstLine = (value: string, pos: number): boolean => !value.slice(0, Math.max(0, Math.min(pos, value.length))).includes('\n');
export const isCursorOnLastLine = (value: string, pos: number): boolean => !value.slice(Math.max(0, Math.min(pos, value.length))).includes('\n');

export function stepPromptHistory(params: {
  event: PromptHistoryKeyLike; input: string; selectionStart: number; selectionEnd: number;
  popoversOpen: boolean; history: readonly string[]; nav: PromptHistoryNavState | null;
}): PromptHistoryStepResult | null {
  const { event, input, selectionStart, selectionEnd, popoversOpen, history, nav } = params;
  if (isImeComposingKeyEvent(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || popoversOpen || history.length === 0) return null;
  if (nav !== null && event.key === 'Escape') return { nextInput: nav.savedDraft, nextNav: null, cursorPlacement: 'end' };
  if (selectionStart !== selectionEnd) return null;
  if (nav === null) {
    return event.key === 'ArrowUp' && input.length === 0
      ? { nextInput: history[0], nextNav: { index: 0, total: history.length, savedDraft: '' }, cursorPlacement: 'start' }
      : null;
  }
  if (event.key === 'ArrowUp') {
    if (!isCursorOnFirstLine(input, selectionStart)) return null;
    const nextIdx = Math.min(nav.index + 1, history.length - 1);
    return { nextInput: history[nextIdx], nextNav: { index: nextIdx, total: history.length, savedDraft: nav.savedDraft }, cursorPlacement: 'start' };
  }
  if (event.key === 'ArrowDown') {
    if (!isCursorOnLastLine(input, selectionEnd)) return null;
    if (nav.index > 0) {
      const nextIdx = nav.index - 1;
      return { nextInput: history[nextIdx], nextNav: { index: nextIdx, total: history.length, savedDraft: nav.savedDraft }, cursorPlacement: 'end' };
    }
    return { nextInput: nav.savedDraft, nextNav: null, cursorPlacement: 'end' };
  }
  return null;
}
export function resetPromptHistoryMemoryForTest(): void { memoryHistory = {}; hydratedFromDefault = false; }
