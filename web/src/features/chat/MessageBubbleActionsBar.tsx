import { Check, Copy, CornerUpLeft, Pin, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { stripMessageCopyText } from '@/features/chat/messageQuickActions';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';

const COPY_FEEDBACK_MS = 1500;

export interface MessageBubblePinButton {
  label: string;
  title: string;
  testId?: string;
  onClick: () => void;
}

export interface MessageBubbleStarButton {
  starred: boolean;
  onClick: () => void;
}

export interface MessageBubbleActionsBarProps {
  align: 'left' | 'right';
  copyText: string;
  onQuoteReply?: () => void;
  onFlash?: (msg: string) => void;
  pinButton?: MessageBubblePinButton;
  starButton?: MessageBubbleStarButton;
}

export function MessageBubbleActionsBar({
  align,
  copyText,
  onQuoteReply,
  onFlash,
  pinButton,
  starButton,
}: MessageBubbleActionsBarProps) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
  }, []);

  const cleanCopy = stripMessageCopyText(copyText);
  if (!cleanCopy && !pinButton && !starButton) return null;

  const handleCopy = async () => {
    if (!cleanCopy) return;
    const ok = await copyTextWithFallback(cleanCopy);
    if (!ok) {
      onFlash?.(pick('剪贴板写入失败，请手动选中文本复制。', 'Clipboard write failed. Select the text to copy manually.'));
      return;
    }
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    setCopied(true);
    timerRef.current = setTimeout(() => { timerRef.current = null; setCopied(false); }, COPY_FEEDBACK_MS);
    onFlash?.(pick('已复制消息内容', 'Message copied'));
  };

  const btnCls =
    'inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-[var(--accent)]/40 hover:text-[var(--ink)]';
  const posCls = align === 'left'
    ? 'mt-1.5 flex flex-wrap items-center justify-start gap-1 md:pointer-events-none md:absolute md:-bottom-3.5 md:left-2 md:z-10 md:mt-0 md:opacity-0 md:transition-opacity md:duration-150 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100'
    : 'mt-1.5 flex flex-wrap items-center justify-end gap-1 md:pointer-events-none md:absolute md:right-2 md:-bottom-3.5 md:z-10 md:mt-0 md:opacity-0 md:transition-opacity md:duration-150 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100';

  return (
    <div data-testid="msg-bubble-actions-bar" className={posCls}>
      {cleanCopy && (
        <button
          type="button" data-testid="msg-copy-btn" onClick={() => void handleCopy()}
          title={pick('复制消息', 'Copy message')} aria-label={pick('复制消息', 'Copy message')}
          className={btnCls}
        >
          {copied ? <Check size={10.5} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> : <Copy size={10.5} aria-hidden="true" />}
          <span>{copied ? pick('已复制', 'Copied') : pick('复制消息', 'Copy message')}</span>
        </button>
      )}
      {cleanCopy && onQuoteReply && (
        <button
          type="button" data-testid="msg-quote-reply-btn" onClick={onQuoteReply}
          title={pick('引用回复', 'Quote reply')} aria-label={pick('引用回复', 'Quote reply')}
          className={btnCls}
        >
          <CornerUpLeft size={10.5} aria-hidden="true" />
          <span>{pick('引用回复', 'Quote reply')}</span>
        </button>
      )}
      {starButton && (
        <button
          type="button" data-testid="msg-star-btn" aria-pressed={starButton.starred} onClick={starButton.onClick}
          title={starButton.starred ? pick('取消收藏', 'Unstar message') : pick('收藏消息', 'Star message')}
          aria-label={starButton.starred ? pick('取消收藏', 'Unstar message') : pick('收藏消息', 'Star message')}
          className={starButton.starred
            ? 'inline-flex h-6 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2 text-[11px] font-medium text-amber-700 shadow-xs backdrop-blur-md transition hover:bg-amber-500/20 dark:text-amber-300'
            : btnCls}
        >
          <Star size={10.5} className={starButton.starred ? 'fill-amber-400 text-amber-500' : ''} aria-hidden="true" />
          <span>{starButton.starred ? pick('已收藏', 'Starred') : pick('收藏', 'Star')}</span>
        </button>
      )}
      {pinButton && (
        <button
          type="button" data-testid={pinButton.testId} onClick={pinButton.onClick} title={pinButton.title}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
        >
          <Pin size={10.5} aria-hidden="true" />
          <span>{pinButton.label}</span>
        </button>
      )}
    </div>
  );
}
