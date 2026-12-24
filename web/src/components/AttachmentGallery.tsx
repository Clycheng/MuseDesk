import { useEffect } from 'react';
import { Download, Image as ImageIcon, Loader2, Paperclip } from 'lucide-react';
import type { MessageAttachment } from '@musedesk/core';
import { useT } from '@/lib/i18n';

interface AttachmentGalleryProps {
  attachments: MessageAttachment[];
  variant: 'user' | 'agent';
  cache: Record<string, string>;
  loadingIds: Record<string, boolean>;
  onRequestPreview: (attachmentId: string) => void;
  onOpenLightbox: (url: string) => void;
}

function isImageAttachment(att: MessageAttachment): boolean {
  const mime = (att.mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(att.name || '');
}

export function AttachmentGallery({
  attachments,
  variant,
  cache,
  loadingIds,
  onRequestPreview,
  onOpenLightbox,
}: AttachmentGalleryProps) {
  const { pick } = useT();
  useEffect(() => {
    for (const att of attachments) {
      if (!isImageAttachment(att)) continue;
      if (att.previewUrl || cache[att.id]) continue;
      if (att.id && att.id.startsWith('att_')) {
        onRequestPreview(att.id);
      }
    }
  }, [attachments, cache, onRequestPreview]);

  if (!attachments.length) return null;

  const isUser = variant === 'user';

  return (
    <div className={isUser ? 'mb-1.5 flex flex-wrap gap-1.5' : 'flex flex-wrap gap-2'}>
      {attachments.map((att) => {
        const isImg = isImageAttachment(att);
        const src = att.previewUrl || cache[att.id];

        if (isImg && src) {
          return (
            <div
              key={att.id}
              className={`group relative overflow-hidden rounded-2xl transition ${
                isUser
                  ? 'bg-black/10'
                  : 'border border-[var(--sep)] bg-[var(--surface-solid)] shadow-sm ring-1 ring-black/5 dark:ring-white/8'
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenLightbox(src)}
                className="block cursor-zoom-in overflow-hidden transition hover:opacity-95"
              >
                <img
                  src={src}
                  alt={att.name}
                  loading="lazy"
                  className={
                    isUser
                      ? 'max-h-56 max-w-[280px] object-cover'
                      : 'max-h-[420px] max-w-[min(520px,78vw)] object-contain bg-[var(--fill-2)]'
                  }
                />
              </button>
              {!isUser && (
                <a
                  href={src}
                  download={att.name || 'image.png'}
                  title={pick('下载原图', 'Download')}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-2 bottom-2 inline-flex h-7.5 w-7.5 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-md transition group-hover:opacity-100 hover:bg-black/75"
                >
                  <Download size={13} />
                </a>
              )}
            </div>
          );
        }

        if (isImg) {
          const isLoading = Boolean(loadingIds[att.id]);
          return (
            <button
              key={att.id}
              type="button"
              onClick={() => att.id?.startsWith('att_') && onRequestPreview(att.id)}
              className={`flex h-28 w-44 flex-col items-center justify-center gap-1.5 rounded-2xl border text-xs transition ${
                isUser
                  ? 'border-white/20 bg-white/10 text-white/90 hover:bg-white/15'
                  : 'border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
              }`}
            >
              {isLoading ? (
                <Loader2 size={16} className="animate-spin text-[var(--accent)]" />
              ) : (
                <ImageIcon size={16} className="opacity-75" />
              )}
              <span className="max-w-[140px] truncate px-2 font-medium">{att.name}</span>
              <span className="text-[10px] opacity-70">
                {isLoading ? pick('正在加载原图…', 'Loading image…') : pick('点击加载图片', 'Tap to load')}
              </span>
            </button>
          );
        }

        return (
          <span
            key={att.id}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium ${
              isUser
                ? 'bg-white/15 text-white'
                : 'border border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink)]'
            }`}
          >
            <Paperclip size={12} />
            {att.name}
          </span>
        );
      })}
    </div>
  );
}
