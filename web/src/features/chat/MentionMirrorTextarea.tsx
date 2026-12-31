import {
  type ClipboardEventHandler,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type AtomicMentionKey,
  computeAtomicMentionKeyDown,
  findMentionRanges,
} from '@/features/chat/mentionComposer';

const SHARED_TEXT_CLASSES =
  'w-full px-2 py-1 text-[16px] leading-relaxed sm:text-[15px] whitespace-pre-wrap break-words';

const ATOMIC_KEYS = new Set<AtomicMentionKey>(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight']);

export const IME_POST_COMPOSITION_GUARD_MS = 120;

export interface ImeKeyEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  nativeEvent?: {
    keyCode?: number;
    isComposing?: boolean;
  };
}

export interface ImeConfirmKeyCheck {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  composingRef: boolean;
  lastCompositionEndAt: number;
  now: number;
}

export function isImeComposingKeyEvent(e: ImeKeyEventLike): boolean {
  const isComposing = e.nativeEvent?.isComposing ?? e.isComposing;
  const keyCode = e.nativeEvent?.keyCode ?? e.keyCode;
  return isComposing === true || keyCode === 229 || e.key === 'Process';
}

export function shouldSuppressImeConfirmKey(check: ImeConfirmKeyCheck): boolean {
  if (check.composingRef) return true;
  if (isImeComposingKeyEvent(check)) return true;
  if (
    (check.key === 'Enter' || check.key === 'Tab') &&
    check.lastCompositionEndAt > 0 &&
    check.now - check.lastCompositionEndAt >= 0 &&
    check.now - check.lastCompositionEndAt < IME_POST_COMPOSITION_GUARD_MS
  ) {
    return true;
  }
  return false;
}

export interface MentionMirrorTextareaProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  enabled: boolean;
  memberNames: string[];
  placeholder?: string;
  rows?: number;
  onValueChange: (nextValue: string, cursorPos: number) => void;
  onSelectionChange?: (cursorPos: number) => void;
  onFocus?: FocusEventHandler<HTMLTextAreaElement>;
  onPaste?: ClipboardEventHandler<HTMLTextAreaElement>;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
}

export function MentionMirrorTextarea({
  textareaRef,
  value,
  enabled,
  memberNames,
  placeholder,
  rows = 1,
  onValueChange,
  onSelectionChange,
  onFocus,
  onPaste,
  onKeyDown,
}: MentionMirrorTextareaProps) {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const [isComposing, setIsComposing] = useState(false);

  const ranges = useMemo(
    () => (enabled ? findMentionRanges(value, memberNames) : []),
    [enabled, value, memberNames],
  );
  const showMirror = enabled && !isComposing && ranges.length > 0;

  const syncScroll = () => {
    const ta = textareaRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) return;
    mirror.scrollTop = ta.scrollTop;
    mirror.scrollLeft = ta.scrollLeft;
  };

  useEffect(() => {
    if (showMirror) syncScroll();
  }, [value, showMirror]);

  const mirrorNodes = useMemo(() => {
    if (!showMirror) return null;
    const nodes: ReactNode[] = [];
    let cursor = 0;
    for (const r of ranges) {
      if (r.start > cursor) {
        nodes.push(<span key={`t-${cursor}`}>{value.slice(cursor, r.start)}</span>);
      }
      nodes.push(
        <mark
          key={`m-${r.start}`}
          data-mention-pill={r.isAll ? 'all' : 'member'}
          className={
            r.isAll
              ? 'rounded bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'rounded bg-[var(--accent-soft)] text-[var(--accent)]'
          }
        >
          {value.slice(r.start, r.end)}
        </mark>,
      );
      cursor = r.end;
    }
    if (cursor < value.length) {
      nodes.push(<span key={`t-${cursor}`}>{value.slice(cursor)}</span>);
    }
    if (value.endsWith('\n')) {
      nodes.push(<span key="tail-zwsp">{'\u200b'}</span>);
    }
    return nodes;
  }, [showMirror, ranges, value]);

  return (
    <div className="relative w-full">
      {showMirror && (
        <div
          ref={mirrorRef}
          aria-hidden="true"
          data-testid="mention-mirror-layer"
          className={`pointer-events-none absolute inset-0 z-0 overflow-hidden text-[var(--ink)] ${SHARED_TEXT_CLASSES}`}
        >
          {mirrorNodes}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onFocus={onFocus}
        onPaste={onPaste}
        onScroll={syncScroll}
        onCompositionStart={() => {
          composingRef.current = true;
          lastCompositionEndAtRef.current = 0;
          setIsComposing(true);
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          lastCompositionEndAtRef.current = Date.now();
          setIsComposing(false);
          onSelectionChange?.(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
        }}
        onChange={(e) => {
          const el = e.currentTarget;
          onValueChange(el.value, el.selectionStart ?? el.value.length);
        }}
        onClick={(e) => {
          onSelectionChange?.(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
        }}
        onKeyUp={(e) => {
          if (composingRef.current || isImeComposingKeyEvent(e)) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
            onSelectionChange?.(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
          }
        }}
        onKeyDown={(e) => {
          if (
            shouldSuppressImeConfirmKey({
              key: e.key,
              keyCode: e.nativeEvent?.keyCode,
              isComposing: e.nativeEvent?.isComposing,
              composingRef: composingRef.current,
              lastCompositionEndAt: lastCompositionEndAtRef.current,
              now: Date.now(),
            })
          ) {
            return;
          }
          onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (!enabled) return;
          if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
          if (!ATOMIC_KEYS.has(e.key as AtomicMentionKey)) return;

          const el = e.currentTarget;
          const start = el.selectionStart ?? 0;
          const end = el.selectionEnd ?? start;
          const result = computeAtomicMentionKeyDown(
            value,
            start,
            end,
            e.key as AtomicMentionKey,
            memberNames,
          );
          if (!result.handled) return;

          e.preventDefault();
          const nextPos = result.cursorPos ?? start;
          if (result.text !== undefined) {
            onValueChange(result.text, nextPos);
            requestAnimationFrame(() => {
              const target = textareaRef.current;
              if (!target) return;
              target.setSelectionRange(nextPos, nextPos);
              syncScroll();
            });
          } else {
            el.setSelectionRange(nextPos, nextPos);
            onSelectionChange?.(nextPos);
          }
        }}
        className={`relative z-10 block max-h-[220px] min-h-[42px] resize-none bg-transparent outline-none placeholder:text-[var(--ink-3)] sm:min-h-[54px] ${SHARED_TEXT_CLASSES} ${
          showMirror
            ? 'text-transparent caret-[var(--ink)] selection:bg-[var(--accent)]/25'
            : 'text-[var(--ink)]'
        }`}
      />
    </div>
  );
}
