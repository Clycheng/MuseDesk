import { useSyncExternalStore } from 'react';

export const PROMPT_SNIPPETS_STORAGE_KEY = 'musedesk:prompt-snippets:v1';
export const MAX_CUSTOM_SNIPPETS = 40;
export const MAX_SNIPPET_TITLE_CHARS = 40;
export const MAX_SNIPPET_CONTENT_CHARS = 4000;

export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?: (key: string) => void; }
export interface PromptSnippet { id: string; title: string; content: string; createdAt: number; builtin?: boolean; }
export type AddPromptSnippetResult = { ok: true; item: PromptSnippet } | { ok: false; error: 'empty_content' | 'limit_reached' };

const BUILTIN_SPECS = [
  {
    id: 'builtin:conclusion-evidence',
    zhTitle: '结论与证据先行', enTitle: 'Conclusion & Evidence First',
    zhContent: '请先用 3 句话给出结论，再列出关键证据（文件路径、命令输出或测试结果），并明确标出尚未核实的部分。',
    enContent: 'Lead with a 3-sentence conclusion, then list key evidence (file paths, command output, or test results), and flag anything not yet verified.',
  },
  {
    id: 'builtin:readonly-root-cause',
    zhTitle: '只读排查根因', enTitle: 'Read-Only Root Cause Analysis',
    zhContent: '先不要修改代码。请只读相关源码和日志，定位根本原因、影响范围与最小修复方案，待我确认后再动手修改。',
    enContent: 'Do not edit any files yet. Inspect the relevant source code and logs, identify the root cause, impact scope, and smallest fix, and wait for my confirmation before changing code.',
  },
  {
    id: 'builtin:compare-options',
    zhTitle: '方案利弊与风险对比', enTitle: 'Compare Options & Risks',
    zhContent: '请给出 2 到 3 套可行方案，逐项对比改动范围、风险、回滚成本与验证方法，并说明你的推荐理由。',
    enContent: 'Propose 2 to 3 viable options, compare scope of changes, risks, rollback cost, and verification steps for each, and state your recommendation.',
  },
  {
    id: 'builtin:progress-blockers',
    zhTitle: '阶段进度与阻塞汇报', enTitle: 'Progress & Blocker Update',
    zhContent: '请按三段简明汇报当前进度：1）已完成事项与核验证据；2）剩余待办；3）当前阻塞点及需要我确认的决策。',
    enContent: 'Summarize current status in three short sections: 1) Completed work with evidence; 2) Remaining items; 3) Active blockers and decisions needed from me.',
  },
] as const;

const BUILTIN_IDS = new Set<string>(BUILTIN_SPECS.map((s) => s.id));
const EMPTY_SNIPPETS: readonly PromptSnippet[] = [];

let memorySnippets: PromptSnippet[] = [];
let hydratedFromDefault = false;
const listeners = new Set<() => void>();

function resolveDefaultStorage(): StorageLike | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function clipChars(raw: string, max: number): string {
  return raw.length <= max ? raw : Array.from(raw).slice(0, max).join('');
}

export function suggestSnippetTitle(content: string): string {
  return clipChars(content.replace(/\s+/g, ' ').trim(), 24);
}

export function getBuiltinPromptSnippets(isZh: boolean): PromptSnippet[] {
  return BUILTIN_SPECS.map((s) => ({
    id: s.id, title: isZh ? s.zhTitle : s.enTitle, content: isZh ? s.zhContent : s.enContent, createdAt: 0, builtin: true,
  }));
}

function sanitizeCustomList(parsed: unknown): PromptSnippet[] {
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: PromptSnippet[] = [];
  for (const raw of parsed) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as { id?: unknown; title?: unknown; content?: unknown; createdAt?: unknown };
    if (typeof rec.id !== 'string' || !rec.id.trim() || BUILTIN_IDS.has(rec.id) || seen.has(rec.id)) continue;
    if (typeof rec.content !== 'string' || !rec.content.trim()) continue;
    const content = clipChars(rec.content.trim(), MAX_SNIPPET_CONTENT_CHARS);
    const title = clipChars((typeof rec.title === 'string' ? rec.title.trim() : '') || suggestSnippetTitle(content), MAX_SNIPPET_TITLE_CHARS);
    seen.add(rec.id);
    out.push({ id: rec.id, title, content, createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : 0 });
    if (out.length >= MAX_CUSTOM_SNIPPETS) break;
  }
  return out;
}

export function readCustomPromptSnippets(storage?: StorageLike | null): readonly PromptSnippet[] {
  if (storage !== undefined) {
    if (!storage) return EMPTY_SNIPPETS;
    try { const raw = storage.getItem(PROMPT_SNIPPETS_STORAGE_KEY); return raw ? sanitizeCustomList(JSON.parse(raw)) : []; } catch { return []; }
  }
  if (!hydratedFromDefault) {
    hydratedFromDefault = true;
    const store = resolveDefaultStorage();
    if (store) {
      try { const raw = store.getItem(PROMPT_SNIPPETS_STORAGE_KEY); if (raw) memorySnippets = sanitizeCustomList(JSON.parse(raw)); } catch { /* memory fallback */ }
    }
  }
  return memorySnippets;
}

function persistCustomSnippets(next: PromptSnippet[], storage?: StorageLike | null): void {
  const useDefault = storage === undefined;
  if (useDefault) { memorySnippets = next; hydratedFromDefault = true; }
  const target = useDefault ? resolveDefaultStorage() : storage;
  if (target) {
    try {
      if (next.length === 0 && typeof target.removeItem === 'function') target.removeItem(PROMPT_SNIPPETS_STORAGE_KEY);
      else target.setItem(PROMPT_SNIPPETS_STORAGE_KEY, JSON.stringify(next));
    } catch { /* Safari private mode / quota full: keep memory fallback */ }
  }
  if (useDefault) { for (const fn of listeners) fn(); }
}

export function addCustomPromptSnippet(
  title: string, content: string, opts?: { storage?: StorageLike | null; nowMs?: number },
): AddPromptSnippetResult {
  const cleanContent = clipChars(content.trim(), MAX_SNIPPET_CONTENT_CHARS);
  if (!cleanContent) return { ok: false, error: 'empty_content' };
  const current = readCustomPromptSnippets(opts?.storage);
  if (current.length >= MAX_CUSTOM_SNIPPETS) return { ok: false, error: 'limit_reached' };
  const nowMs = opts?.nowMs ?? Date.now();
  const cleanTitle = clipChars(title.trim() || suggestSnippetTitle(cleanContent), MAX_SNIPPET_TITLE_CHARS);
  const item: PromptSnippet = { id: `custom-${nowMs}-${Math.random().toString(36).slice(2, 7)}`, title: cleanTitle, content: cleanContent, createdAt: nowMs };
  persistCustomSnippets([item, ...current], opts?.storage);
  return { ok: true, item };
}

export function deleteCustomPromptSnippet(id: string, storage?: StorageLike | null): boolean {
  if (!id || BUILTIN_IDS.has(id)) return false;
  const current = readCustomPromptSnippets(storage);
  const next = current.filter((s) => s.id !== id);
  if (next.length === current.length) return false;
  persistCustomSnippets(next, storage);
  return true;
}

export function filterPromptSnippets(items: readonly PromptSnippet[], query: string): PromptSnippet[] {
  const needle = query.trim().toLowerCase();
  return needle ? items.filter((s) => s.title.toLowerCase().includes(needle) || s.content.toLowerCase().includes(needle)) : [...items];
}

export function appendSnippetToDraft(currentDraft: string, snippetContent: string): string {
  const clean = snippetContent.trim();
  if (!clean) return currentDraft;
  return currentDraft.trim() ? `${currentDraft.trimEnd()}\n\n${clean}` : clean;
}

export function subscribePromptSnippets(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetPromptSnippetsMemoryForTest(): void { memorySnippets = []; hydratedFromDefault = false; }
export function useCustomPromptSnippets(): readonly PromptSnippet[] {
  return useSyncExternalStore(subscribePromptSnippets, () => readCustomPromptSnippets(), () => EMPTY_SNIPPETS);
}
