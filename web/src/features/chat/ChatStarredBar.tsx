import { AlertCircle, Check, Copy, Star, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LOAD_MORE_STEP } from '@/features/chat/chatFeedWindowLogic';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { formatExportTimestamp } from '@/lib/markdownExport';
import { buildStarredDigestMarkdown, type StarredMessageRecord } from '@/lib/starredMessages';
import { getMinDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Thread } from '@/types/musedesk';

const COPY_SUCCESS_MS = 1500;
const COPY_FAILED_MS = 3000;
type CopyStatus = 'idle' | 'copied' | 'failed';
type TimerHandle = ReturnType<typeof setTimeout>;

function scheduleTimer(fn: () => void, ms: number): TimerHandle {
  return typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? (window.setTimeout(fn, ms) as unknown as TimerHandle) : setTimeout(fn, ms);
}
function clearTimer(id: TimerHandle): void {
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') window.clearTimeout(id as unknown as number);
  else clearTimeout(id);
}

export function findLoadedStarredMessage<T extends { id: string; dbId?: number }>(
  messages: readonly T[],
  target: { messageId: string; dbId?: number },
): T | undefined {
  return messages.find((m) => m.id === target.messageId || (target.dbId !== undefined && m.dbId === target.dbId));
}

export interface ChatStarredBarProps {
  thread: Thread;
  items: readonly StarredMessageRecord[];
  hasMoreBefore?: boolean;
  loadingOlder?: boolean;
  onJumpToMessage: (target: { messageId: string; dbId?: number }) => void;
  onRemoveStar: (messageId: string) => void;
  onLoadOlder?: () => void;
  onClose: () => void;
}

export function ChatStarredBar({
  thread, items, hasMoreBefore = false, loadingOlder: loadingOlderProp,
  onJumpToMessage, onRemoveStar, onLoadOlder, onClose,
}: ChatStarredBarProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const storeLoadingOlder = useWorkspaceStore((s) => Boolean(s.loadingOlderByThread[thread.id]));
  const fetchThreadMessages = useWorkspaceStore((s) => s.fetchThreadMessages);
  const loadingOlder = loadingOlderProp ?? storeLoadingOlder;
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const [missingTarget, setMissingTarget] = useState<{ messageId: string; dbId?: number } | null>(null);
  const timerRef = useRef<TimerHandle | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; if (timerRef.current !== null) { clearTimer(timerRef.current); timerRef.current = null; } };
  }, []);
  useEffect(() => { setMissingTarget(null); }, [thread.id]);
  useEffect(() => { if (missingTarget && findLoadedStarredMessage(thread.messages, missingTarget)) setMissingTarget(null); }, [missingTarget, thread.messages]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleCopyDigest = async () => {
    if (items.length === 0) return;
    const ok = await copyTextWithFallback(buildStarredDigestMarkdown({ threadTitle: thread.name, items, isZh }));
    if (!mountedRef.current) return;
    if (timerRef.current !== null) clearTimer(timerRef.current);
    setCopyStatus(ok ? 'copied' : 'failed');
    timerRef.current = scheduleTimer(() => {
      timerRef.current = null;
      if (mountedRef.current) setCopyStatus('idle');
    }, ok ? COPY_SUCCESS_MS : COPY_FAILED_MS);
  };

  const handleSelectItem = (item: StarredMessageRecord) => {
    const found = findLoadedStarredMessage(thread.messages, item);
    if (!found) { setMissingTarget({ messageId: item.messageId, dbId: item.dbId }); return; }
    setMissingTarget(null);
    onJumpToMessage({ messageId: found.id, dbId: found.dbId ?? item.dbId });
  };

  const handleLoadOlder = () => {
    if (loadingOlder) return;
    if (onLoadOlder) { onLoadOlder(); return; }
    const beforeId = getMinDbId(thread.messages);
    fetchThreadMessages(thread.id, beforeId > 0 ? { beforeId, limit: LOAD_MORE_STEP } : { limit: LOAD_MORE_STEP });
  };

  return (
    <div data-testid="chat-starred-bar" className="z-20 shrink-0 border-b border-[var(--sep)] bg-[var(--surface)]/95 px-3 py-2 backdrop-blur-xl sm:px-5">
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
            <Star size={13.5} className="fill-amber-400 text-amber-500" aria-hidden="true" />
            <span>{pick('收藏消息', 'Starred messages')}</span>
            <span data-testid="chat-starred-count" className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)] tabular-nums">{items.length}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {items.length > 0 && (
              <button
                type="button" data-testid="chat-starred-copy-digest" onClick={() => void handleCopyDigest()}
                className="inline-flex h-7 items-center gap-1 rounded-xl bg-[var(--fill)] px-2.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                {copyStatus === 'copied' ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  : copyStatus === 'failed' ? <AlertCircle size={12} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
                  : <Copy size={12} aria-hidden="true" />}
                <span>{copyStatus === 'copied' ? pick('已复制', 'Copied') : pick('复制摘要', 'Copy digest')}</span>
              </button>
            )}
            <button
              type="button" data-testid="chat-starred-close" onClick={onClose} title={pick('关闭', 'Close')} aria-label={pick('关闭', 'Close')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <X size={13.5} aria-hidden="true" />
            </button>
          </div>
        </div>

        {copyStatus === 'failed' && (
          <div role="status" data-testid="chat-starred-copy-failed" className="rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            {pick('剪贴板不可用，请手动选中收藏内容复制', 'Clipboard unavailable — select starred items to copy manually')}
          </div>
        )}

        {missingTarget && (
          <div role="status" data-testid="chat-starred-not-loaded" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            <span>{pick('该消息尚未加载到当前页面，请先加载更早消息后重试', 'This message is not loaded yet — load older messages and try again')}</span>
            {hasMoreBefore && (
              <button
                type="button" data-testid="chat-starred-load-older" disabled={loadingOlder} onClick={handleLoadOlder}
                className="rounded-lg bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)] disabled:cursor-wait disabled:opacity-50"
              >
                {loadingOlder ? pick('加载中…', 'Loading…') : pick('加载更早消息', 'Load older messages')}
              </button>
            )}
          </div>
        )}

        {items.length === 0 ? (
          <p data-testid="chat-starred-empty" className="py-1 text-[11.5px] text-[var(--ink-3)]">
            {pick('尚未收藏消息，悬停任意消息点击「收藏」即可保存关键结论', 'No starred messages yet — hover any message and click "Star" to save key takeaways')}
          </p>
        ) : (
          <div className="max-h-[196px] space-y-1 overflow-y-auto pr-0.5">
            {items.map((item) => (
              <div key={item.messageId} className="flex items-start gap-1.5 rounded-xl border border-[var(--sep)]/80 bg-[var(--surface-solid)]/80 px-2.5 py-1.5 transition hover:border-[var(--accent)]/40">
                <button type="button" data-testid="chat-starred-item" onClick={() => handleSelectItem(item)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                    <span className="truncate font-semibold text-[var(--ink-2)]">{item.senderLabel}</span>
                    {item.ts > 0 && <span className="shrink-0 font-mono text-[10.5px] tabular-nums">{formatExportTimestamp(item.ts)}</span>}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--ink)]">{item.excerpt}</p>
                </button>
                <button
                  type="button" data-testid="chat-starred-remove-btn" onClick={() => onRemoveStar(item.messageId)}
                  title={pick('取消收藏', 'Unstar message')} aria-label={pick('取消收藏', 'Unstar message')}
                  className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--ink-3)] transition hover:bg-[var(--fill)] hover:text-amber-500"
                >
                  <Star size={12} className="fill-amber-400 text-amber-500" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
