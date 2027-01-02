import { Check, Copy, CornerUpLeft, Pin } from 'lucide-react';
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

export interface MessageBubbleActionsBarProps {
  align: 'left' | 'right';
  copyText: string;
  onQuoteReply?: () => void;
  onFlash?: (msg: string) => void;
  pinButton?: MessageBubblePinButton;
}

export function MessageBubbleActionsBar({
  align,
  copyText,
  onQuoteReply,
  onFlash,
  pinButton,
}: MessageBubbleActionsBarProps) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
  }, []);

  const cleanCopy = stripMessageCopyText(copyText);
  if (!cleanCopy && !pinButton) return null;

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
