import { useEffect, useState } from 'react';
import { Eye, Image as ImageIcon, Loader2, Paperclip, ShieldCheck } from 'lucide-react';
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
  return /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(att.name || '');
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Zero-auto-preview Attachment Gallery:
 * Never auto-downloads historical images over WS. Every image stays as a crisp
 * click-to-stream card so users immediately feel & trust that MuseDesk does not
 * store images in the cloud — every view streams live from their own machine.
 */
export function AttachmentGallery({
  attachments,
  variant,
  cache,
  loadingIds,
  onRequestPreview,
  onOpenLightbox,
}: AttachmentGalleryProps) {
  const { pick } = useT();
  const [pendingOpenId, setPendingOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingOpenId) return;
    const ready = cache[pendingOpenId];
    if (ready) {
      setPendingOpenId(null);
      onOpenLightbox(ready);
    } else if (!loadingIds[pendingOpenId]) {
      // Stop waiting if request failed
      const t = window.setTimeout(() => setPendingOpenId((cur) => (cur === pendingOpenId ? null : cur)), 400);
      return () => window.clearTimeout(t);
    }
  }, [pendingOpenId, cache, loadingIds, onOpenLightbox]);

  if (!attachments.length) return null;

  const isUser = variant === 'user';

  return (
    <div className={isUser ? 'mb-1.5 flex flex-wrap gap-2' : 'flex flex-wrap gap-2'}>
      {attachments.map((att) => {
        const isImg = isImageAttachment(att);
        const readySrc = att.previewUrl || cache[att.id];

        if (isImg) {
          const isLoading = Boolean(loadingIds[att.id]) || pendingOpenId === att.id;
          const sizeStr = formatSize(att.size);

          return (
            <button
              key={att.id}
              type="button"
              onClick={() => {
                if (readySrc) {
                  onOpenLightbox(readySrc);
                  return;
                }
                if (att.id?.startsWith('att_')) {
                  setPendingOpenId(att.id);
                  onRequestPreview(att.id);
                }
              }}
              className={`group flex min-w-[220px] max-w-[300px] items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition active:scale-[0.98] ${
                isUser
                  ? 'bg-white/14 text-white ring-1 ring-white/22 hover:bg-white/20'
                  : 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs ring-1 ring-black/8 hover:ring-[var(--accent)]/45 dark:ring-white/10'
              }`}
            >
              <span
                className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                  isUser
                    ? 'bg-white/18 text-white'
                    : 'bg-sky-500/12 text-sky-600 group-hover:bg-sky-500/18 dark:text-sky-300'
                }`}
              >
                {isLoading ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <ImageIcon size={18} />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold">{att.name || 'image.png'}</div>
                <div
                  className={`mt-0.5 flex items-center gap-1.5 text-[11px] ${
                    isUser ? 'text-white/80' : 'text-[var(--ink-2)]'
                  }`}
                >
                  {isLoading ? (
                    <span className="font-medium">
                      {pick('正在从本机实时加载…', 'Streaming from host…')}
                    </span>
                  ) : (
                    <>
                      <ShieldCheck size={11} className={isUser ? 'text-emerald-200' : 'text-emerald-500'} />
                      <span>
                        {readySrc
                          ? pick('点击查看原图', 'Click to view')
                          : pick('点击从本机实时加载', 'Click to stream live')}
                      </span>
                      {sizeStr && <span className="opacity-70">· {sizeStr}</span>}
                    </>
                  )}
                </div>
              </div>

              <span
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                  isUser
                    ? 'bg-white/15 text-white group-hover:bg-white/25'
                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] group-hover:bg-[var(--accent-soft)] group-hover:text-[var(--accent)]'
                }`}
              >
                {isLoading ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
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
