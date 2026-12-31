import { motion } from 'framer-motion';
import { Pin } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { extractUserMessageFileRefs, isLocalImageExt } from '@/lib/workspaceFiles';
import { AttachmentGallery } from '@/components/AttachmentGallery';
import { renderHighlightedMentions, renderRefFileIcon } from '@/features/chat/chatHelpers';
import { formatSenderIdentityBadge, isSharedMemberHost } from '@/features/team/teamApi';
import type { ChatMessage, Host } from '@/types/musedesk';

export interface ChatUserMessageRowProps {
  message: ChatMessage;
  activeHost: Host;
  hostAgentNames: string[];
  isSimple: boolean;
  attachmentCache: Record<string, string>;
  attachmentTextCache: Record<string, string>;
  attachmentLoading: Record<string, boolean>;
  onRequestAttachmentPreview: (attachmentId: string) => void;
  onOpenLightbox: (url: string, urls?: string[], activeIndex?: number) => void;
  onOpenInlineFilePreview: (file: { name: string; mimeType?: string; size?: number; textContent?: string; dataUrl: string }) => void;
  onOpenLocalImage: (path: string) => void;
  onOpenLocalFile: (path: string) => void;
  onPinConstraint: (text: string) => void;
}

export function ChatUserMessageRow({
  message,
  activeHost,
  hostAgentNames,
  isSimple,
  attachmentCache,
  attachmentTextCache,
  attachmentLoading,
  onRequestAttachmentPreview,
  onOpenLightbox,
  onOpenInlineFilePreview,
  onOpenLocalImage,
  onOpenLocalFile,
  onPinConstraint,
}: ChatUserMessageRowProps) {
  const { locale } = useT();
  const hasAtts = Boolean(message.attachments && message.attachments.length > 0);
  const parsedRefs = extractUserMessageFileRefs(message.text || '');
  const hasFileRefs = parsedRefs.refs.length > 0;
  const displayBody = hasFileRefs ? parsedRefs.body : message.text;
  const senderBadge = formatSenderIdentityBadge(message, locale !== 'en');
  const isMemberBubble = senderBadge?.isMember === true;
  const isSharedView = isSharedMemberHost(activeHost);

  return (
    <motion.div
      data-testid="chat-user-message"
      data-message-id={message.id}
      data-message-db-id={message.dbId ?? undefined}
      data-sender-role={message.senderRole || undefined}
      data-client-msg-id={message.clientMsgId || undefined}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex justify-end hover:z-10"
    >
      <div className="group/bubble relative max-w-[min(560px,82%)]">
        {senderBadge && (
          <div className="mb-1 flex justify-end">
            <span
              data-testid="user-sender-badge"
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                isMemberBubble
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[var(--fill)] text-[var(--ink-2)]'
              }`}
            >
              {senderBadge.label}
            </span>
          </div>
        )}
        <div
          className={`overflow-hidden rounded-[20px] rounded-br-md ${
            isMemberBubble
              ? 'bg-emerald-600 text-white shadow-[0_6px_16px_-10px_rgba(16,185,129,0.55)]'
              : 'bg-[var(--accent)] text-white shadow-[0_6px_16px_-10px_var(--accent)]'
          } ${hasAtts ? 'p-2' : 'px-3.5 py-2.5'}`}
        >
          {hasAtts && message.attachments && (
            <AttachmentGallery
              attachments={message.attachments}
              variant="user"
              cache={attachmentCache}
              textCache={attachmentTextCache}
              loadingIds={attachmentLoading}
              onRequestPreview={onRequestAttachmentPreview}
              onOpenLightbox={onOpenLightbox}
              onOpenFile={onOpenInlineFilePreview}
            />
          )}
          {hasFileRefs && (
            <div className={`flex flex-wrap gap-1.5 ${hasAtts ? 'px-1.5 pt-1' : ''} ${displayBody ? 'mb-1.5' : ''}`}>
              {parsedRefs.refs.map((ref) => (
                <button
                  key={ref.path}
                  type="button"
                  data-testid="message-file-ref-pill"
                  title={isSimple ? ref.name : ref.path}
                  onClick={() => (ref.isImage || isLocalImageExt(ref.ext || ref.name) ? onOpenLocalImage(ref.path) : onOpenLocalFile(ref.path))}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/18 px-2.5 py-1 text-xs font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/28"
                >
                  {renderRefFileIcon(ref, 12)}
                  <span className="max-w-[200px] truncate">{ref.name}</span>
                </button>
              ))}
            </div>
          )}
          {displayBody && (
            <div className={`text-[15px] leading-relaxed whitespace-pre-wrap ${hasAtts ? 'px-1.5 pt-0.5 pb-1' : ''}`}>
              {renderHighlightedMentions(displayBody, hostAgentNames)}
            </div>
          )}
        </div>
        {!isSimple && !isSharedView && (displayBody || message.text)?.trim() && (
          <div className="absolute right-2 -bottom-3 z-10 opacity-75 transition-opacity duration-150 md:pointer-events-none md:opacity-0 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100">
            <button
              type="button"
              onClick={() => onPinConstraint(displayBody || message.text)}
              title="固定为「必须遵守」记忆（新开一轮时永久保留）"
              className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
            >
              <Pin size={10.5} />
              <span>固定记忆</span>
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
}
