import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LOAD_MORE_STEP } from '@/features/chat/chatFeedWindowLogic';
import { type ChatSearchMatch, collectThreadSearchSenders, countSearchableLoadedMessages, searchThreadMessages, stepSearchMatchIndex } from '@/features/chat/chatSearchHelpers';
import { useT } from '@/lib/i18n';
import { getMinDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Thread } from '@/types/musedesk';

export interface ChatSearchBarProps {
  thread: Thread;
  agents: Agent[];
  hasMoreBefore?: boolean;
  loadingOlder?: boolean;
  focusNonce?: number;
  initialQuery?: string;
  initialSenderId?: string;
  onHighlightMatch: (match: ChatSearchMatch | null) => void;
  onLoadOlder?: () => void;
  onClose: () => void;
}

export function ChatSearchBar({
  thread, agents, hasMoreBefore = false, loadingOlder: loadingOlderProp,
  focusNonce = 0, initialQuery = '', initialSenderId = '',
  onHighlightMatch, onLoadOlder, onClose,
}: ChatSearchBarProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const storeLoadingOlder = useWorkspaceStore((s) => Boolean(s.loadingOlderByThread[thread.id]));
  const fetchThreadMessages = useWorkspaceStore((s) => s.fetchThreadMessages);
  const loadingOlder = loadingOlderProp ?? storeLoadingOlder;
  const inputRef = useRef<HTMLInputElement>(null);
  const onHighlightRef = useRef(onHighlightMatch);
  onHighlightRef.current = onHighlightMatch;

  const [query, setQuery] = useState(initialQuery);
  const [senderId, setSenderId] = useState(initialSenderId);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [jumpNonce, setJumpNonce] = useState(0);

  const senders = useMemo(() => collectThreadSearchSenders(thread.messages, agents, isZh), [thread.messages, agents, isZh]);
  const loadedCount = useMemo(() => countSearchableLoadedMessages(thread.messages), [thread.messages]);
  const matches = useMemo(() => searchThreadMessages(thread.messages, { query, senderId }), [thread.messages, query, senderId]);
  const hasCriteria = Boolean(query.trim() || senderId.trim());
  const effectiveIdx = matches.length === 0 ? -1 : activeIdx >= 0 && activeIdx < matches.length ? activeIdx : matches.length - 1;
  const activeMatch = effectiveIdx >= 0 ? matches[effectiveIdx] ?? null : null;
  const activeMessageId = activeMatch?.messageId ?? null;
  const activeDbId = activeMatch?.dbId;
  const activeOrigIdx = activeMatch?.origIdx ?? -1;
  const activeFrom = activeMatch?.from ?? '';

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, [focusNonce]);
  useEffect(() => { setActiveIdx(matches.length > 0 ? matches.length - 1 : -1); }, [query, senderId, thread.id, matches.length]);
  useEffect(() => {
    onHighlightRef.current(
      activeMessageId ? { messageId: activeMessageId, dbId: activeDbId, origIdx: activeOrigIdx, from: activeFrom } : null,
    );
  }, [activeMessageId, activeDbId, activeOrigIdx, activeFrom, jumpNonce]);

  const handleStep = (dir: 'prev' | 'next') => {
    if (matches.length === 0) return;
    setActiveIdx(stepSearchMatchIndex(effectiveIdx, matches.length, dir));
    setJumpNonce((n) => n + 1);
  };

  const handleLoadOlder = () => {
    if (loadingOlder) return;
    if (onLoadOlder) { onLoadOlder(); return; }
    const beforeId = getMinDbId(thread.messages);
    fetchThreadMessages(thread.id, beforeId > 0 ? { beforeId, limit: LOAD_MORE_STEP } : { limit: LOAD_MORE_STEP });
  };

  const showEmpty = hasCriteria && matches.length === 0;
  const showFooterRow = showEmpty || hasMoreBefore;

  return (
    <div data-testid="chat-search-bar" className="z-20 shrink-0 border-b border-[var(--sep)] bg-[var(--surface)]/95 px-3 py-2 backdrop-blur-xl sm:px-5">
      <div className="mx-auto flex w-full max-w-[780px] flex-wrap items-center gap-1.5">
        <div className="relative flex min-w-[160px] flex-1 items-center">
          <Search size={14} className="pointer-events-none absolute left-2.5 text-[var(--ink-3)]" aria-hidden="true" />
          <input
            ref={inputRef} type="search" data-testid="chat-search-input" value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
              if (e.key === 'Enter') { e.preventDefault(); handleStep(e.shiftKey ? 'prev' : 'next'); }
            }}
            placeholder={pick('搜索已加载消息、附件名或引用…', 'Search loaded messages, attachments, or citations...')}
            aria-label={pick('搜索消息', 'Search messages')}
            className="h-8 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] pr-2.5 pl-8 text-xs text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus:border-[var(--accent)]"
          />
        </div>

        <select
          data-testid="chat-search-sender-select" value={senderId} onChange={(e) => setSenderId(e.target.value)}
          aria-label={pick('筛选发言人', 'Filter sender')}
          className="h-8 max-w-[150px] rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
        >
          <option value="">{pick('全部发言人', 'All senders')}</option>
          {senders.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
        </select>

        <span data-testid="chat-search-counter" className="min-w-[44px] text-center font-mono text-[11px] font-semibold text-[var(--ink-2)] tabular-nums">
          {matches.length > 0 ? `${effectiveIdx + 1} / ${matches.length}` : '0 / 0'}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button" data-testid="chat-search-prev" disabled={matches.length === 0}
            onClick={() => handleStep('prev')} title={pick('上一条命中', 'Previous match')} aria-label={pick('上一条命中', 'Previous match')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--fill)] text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronUp size={15} aria-hidden="true" />
          </button>
          <button
            type="button" data-testid="chat-search-next" disabled={matches.length === 0}
            onClick={() => handleStep('next')} title={pick('下一条命中', 'Next match')} aria-label={pick('下一条命中', 'Next match')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--fill)] text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <button
            type="button" data-testid="chat-search-close" onClick={onClose}
            title={pick('关闭搜索', 'Close search')} aria-label={pick('关闭搜索', 'Close search')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {showFooterRow && (
        <div className="mx-auto mt-1.5 flex w-full max-w-[780px] flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-3)]">
          {showEmpty ? (
            <span data-testid="chat-search-empty">
              {pick(`当前已加载的 ${loadedCount} 条消息中无匹配结果，可更换关键词或切换发言人。`, `No matches in ${loadedCount} loaded messages. Try another keyword or sender.`)}
            </span>
          ) : (
            <span data-testid="chat-search-scope">
              {pick(`仅检索已加载的 ${loadedCount} 条消息`, `Searching ${loadedCount} loaded messages only`)}
            </span>
          )}
          {hasMoreBefore && (
            <button
              type="button" data-testid="chat-search-load-older" disabled={loadingOlder} onClick={handleLoadOlder}
              className="rounded-lg bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-wait disabled:opacity-50"
            >
              {loadingOlder ? pick('加载中…', 'Loading…') : pick('加载更早消息', 'Load older messages')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
