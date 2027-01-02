import { AlertCircle, ArrowDownToLine, Check, Copy, StickyNote, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { isImeComposingKeyEvent } from '@/lib/imeGuard';
import { buildThreadNoteKey, clearThreadNote, flushThreadNoteByKey, getThreadNote, MAX_THREAD_NOTE_CHARS } from '@/lib/threadNotes';

const DEBOUNCE_MS = 200;
const COPY_SUCCESS_MS = 1500;
const COPY_FAILED_MS = 3000;
type CopyStatus = 'idle' | 'copied' | 'failed';
type TimerHandle = ReturnType<typeof setTimeout>;

const scheduleTimer = (fn: () => void, ms: number): TimerHandle =>
  typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? (window.setTimeout(fn, ms) as unknown as TimerHandle) : setTimeout(fn, ms);
const clearTimer = (id: TimerHandle): void => {
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') window.clearTimeout(id as unknown as number);
  else clearTimeout(id);
};

export interface ChatScratchpadBarProps {
  hostId: string;
  threadId: string;
  onInsertToInput: (text: string) => void;
  onClose: () => void;
}

export function ChatScratchpadBar({ hostId, threadId, onInsertToInput, onClose }: ChatScratchpadBarProps) {
  const { pick } = useT();
  const noteKey = buildThreadNoteKey(hostId, threadId);
  const [draft, setDraft] = useState<string>(() => getThreadNote(hostId, threadId));
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const activeKeyRef = useRef<string | null>(noteKey);
  const draftRef = useRef<string>(draft);
  const debounceRef = useRef<TimerHandle | null>(null);
  const copyTimerRef = useRef<TimerHandle | null>(null);
  const mountedRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const cancelDebounce = () => { if (debounceRef.current !== null) { clearTimer(debounceRef.current); debounceRef.current = null; } };
  const flushActive = () => { cancelDebounce(); flushThreadNoteByKey(activeKeyRef.current, draftRef.current); };

  useEffect(() => {
    if (activeKeyRef.current === noteKey) return;
    flushActive();
    activeKeyRef.current = noteKey;
    const loaded = getThreadNote(hostId, threadId);
    draftRef.current = loaded;
    setDraft(loaded);
    setCopyStatus('idle');
  }, [hostId, threadId, noteKey]);

  useEffect(() => {
    mountedRef.current = true;
    const onBeforeUnload = () => flushActive();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isImeComposingKeyEvent(e)) { e.preventDefault(); flushActive(); onCloseRef.current(); }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', onBeforeUnload);
      window.addEventListener('keydown', onKeyDown);
    }
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) { clearTimer(copyTimerRef.current); copyTimerRef.current = null; }
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', onBeforeUnload);
        window.removeEventListener('keydown', onKeyDown);
      }
      flushActive();
    };
  }, []);

  const handleChange = (nextVal: string) => {
    draftRef.current = nextVal;
    setDraft(nextVal);
    cancelDebounce();
    debounceRef.current = scheduleTimer(() => { debounceRef.current = null; flushThreadNoteByKey(activeKeyRef.current, draftRef.current); }, DEBOUNCE_MS);
  };

  const handleCopy = async () => {
    if (!draftRef.current.trim()) return;
    let ok = false;
    try { ok = await copyTextWithFallback(draftRef.current); } catch { ok = false; }
    if (!mountedRef.current) return;
    if (copyTimerRef.current !== null) clearTimer(copyTimerRef.current);
    setCopyStatus(ok ? 'copied' : 'failed');
    copyTimerRef.current = scheduleTimer(() => { copyTimerRef.current = null; if (mountedRef.current) setCopyStatus('idle'); }, ok ? COPY_SUCCESS_MS : COPY_FAILED_MS);
  };

  const handleClear = () => {
    cancelDebounce();
    clearThreadNote(hostId, threadId);
    draftRef.current = '';
    setDraft('');
    setCopyStatus('idle');
    textareaRef.current?.focus();
  };

  const hasText = draft.trim().length > 0;
  return (
    <div data-testid="chat-scratchpad-bar" className="relative z-20 shrink-0 border-b border-[var(--sep)] bg-[var(--surface)]/95 px-3 py-2.5 backdrop-blur-xl sm:px-5">
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
            <StickyNote size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span>{pick('本机便签', 'Local scratchpad')}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button" data-testid="scratchpad-insert-btn" disabled={!hasText}
              onClick={() => { if (!draftRef.current.trim()) return; flushActive(); onInsertToInput(draftRef.current); }}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 text-[11px] font-medium text-[var(--accent)] transition hover:opacity-90 disabled:opacity-40"
            >
              <ArrowDownToLine size={11} aria-hidden="true" />
              <span>{pick('插入输入框', 'Insert into input')}</span>
            </button>
            <button
              type="button" data-testid="scratchpad-copy-btn" disabled={!hasText} onClick={() => void handleCopy()}
              className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition disabled:opacity-40 ${
                copyStatus === 'failed'
                  ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                  : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]'
              }`}
            >
              {copyStatus === 'copied' ? <Check size={11} className="text-emerald-500" aria-hidden="true" />
                : copyStatus === 'failed' ? <AlertCircle size={11} className="text-amber-600 dark:text-amber-300" aria-hidden="true" />
                : <Copy size={11} aria-hidden="true" />}
              <span>{copyStatus === 'copied' ? pick('已复制', 'Copied') : copyStatus === 'failed' ? pick('复制失败', 'Copy failed') : pick('复制', 'Copy')}</span>
            </button>
            <button
              type="button" data-testid="scratchpad-clear-btn" disabled={!hasText} onClick={handleClear}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-medium text-[var(--ink-2)] transition hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40"
            >
              <Trash2 size={11} aria-hidden="true" />
              <span>{pick('清空便签', 'Clear notes')}</span>
            </button>
            <button
              type="button" data-testid="scratchpad-close-btn" onClick={() => { flushActive(); onClose(); }}
              title={pick('收起便签', 'Close scratchpad')} aria-label={pick('收起便签', 'Close scratchpad')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
        {copyStatus === 'failed' && (
          <div role="status" className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            {pick('剪贴板不可用，请手动选中便签内容复制', 'Clipboard unavailable — select scratchpad text to copy manually')}
          </div>
        )}
        <textarea
          ref={textareaRef} rows={3} maxLength={MAX_THREAD_NOTE_CHARS} value={draft} onChange={(e) => handleChange(e.target.value)}
          aria-label={pick('本机便签', 'Local scratchpad')}
          placeholder={pick('随手记下要点、待办或分段思路，仅保存在本机浏览器…', 'Jot down notes, tasks, or rough ideas — saved only in this browser…')}
          className="w-full resize-y rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-[13px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>
    </div>
  );
}
