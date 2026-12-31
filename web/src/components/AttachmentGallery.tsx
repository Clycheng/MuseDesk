import { useEffect, useState } from 'react';
import { Eye, Image as ImageIcon, Loader2, Paperclip, ShieldCheck } from 'lucide-react';
import type { MessageAttachment } from '@musedesk/core';
import { useT } from '@/lib/i18n';

export interface AttachmentGalleryProps {
  attachments: MessageAttachment[];
  variant: 'user' | 'agent';
  cache: Record<string, string>;
  textCache?: Record<string, string>;
  loadingIds: Record<string, boolean>;
  onRequestPreview: (attachmentId: string) => void;
  onOpenLightbox: (url: string, urls?: string[], activeIndex?: number) => void;
  onOpenFile?: (file: { name: string; mimeType?: string; size?: number; textContent?: string; dataUrl: string }) => void;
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
 * Never auto-downloads historical images over WS. Ready thumbnails (inline previewUrl
 * or already-cached images) render as a WeChat-style visual grid; uncached historical
 * attachments remain click-to-stream cards until the user explicitly taps them.
 */
export function AttachmentGallery({
  attachments, variant, cache, textCache = {}, loadingIds, onRequestPreview, onOpenLightbox, onOpenFile,
}: AttachmentGalleryProps) {
  const { pick } = useT();
  const [pendingOpen, setPendingOpen] = useState<{ id: string; att: MessageAttachment; isImg: boolean } | null>(null);

  useEffect(() => {
    if (!pendingOpen) return;
    const ready = cache[pendingOpen.id];
    if (ready) {
      const target = pendingOpen;
      setPendingOpen(null);
      if (target.isImg) {
        const urls = attachments.filter(isImageAttachment).map((a) => a.previewUrl || cache[a.id] || '').filter(Boolean);
        const idx = urls.indexOf(ready);
        onOpenLightbox(ready, urls.length > 0 ? urls : [ready], idx >= 0 ? idx : 0);
      } else if (onOpenFile) {
        onOpenFile({
          name: target.att.name || 'file',
          mimeType: target.att.mimeType,
          size: target.att.size,
          textContent: textCache[target.id],
          dataUrl: ready,
        });
      } else {
        const a = document.createElement('a');
        a.href = ready;
        a.download = target.att.name || 'file';
        a.click();
      }
    } else if (!loadingIds[pendingOpen.id]) {
      const t = window.setTimeout(() => setPendingOpen((cur) => (cur?.id === pendingOpen.id ? null : cur)), 400);
      return () => window.clearTimeout(t);
    }
  }, [pendingOpen, attachments, cache, textCache, loadingIds, onOpenLightbox, onOpenFile]);

  if (!attachments.length) return null;

  const isUser = variant === 'user';
  const readyImages: Array<{ att: MessageAttachment; src: string }> = [];
  const cardAttachments: MessageAttachment[] = [];

  for (const att of attachments) {
    const readySrc = att.previewUrl || cache[att.id];
    if (isImageAttachment(att) && readySrc) readyImages.push({ att, src: readySrc });
    else cardAttachments.push(att);
  }
  const readyUrls = readyImages.map((item) => item.src);

  return (
    <div className={isUser ? 'mb-1.5 flex flex-col gap-2' : 'flex flex-col gap-2'}>
      {readyImages.length > 0 && (
        <div
          data-testid="attachment-image-grid"
          className={
            readyImages.length === 1
              ? 'grid w-full max-w-[260px] grid-cols-1 gap-2'
              : 'grid w-full max-w-[380px] grid-cols-2 gap-2 sm:grid-cols-3'
          }
        >
          {readyImages.map(({ att, src }, idx) => (
            <button
              key={att.id}
              type="button"
              onClick={() => onOpenLightbox(src, readyUrls, idx)}
              title={att.name || 'image.png'}
              className={`group relative overflow-hidden rounded-2xl text-left transition active:scale-[0.98] ${
                readyImages.length === 1 ? 'aspect-[4/3]' : 'aspect-square'
              } ${
                isUser
                  ? 'bg-white/12 ring-1 ring-white/25 hover:ring-white/45'
                  : 'bg-[var(--surface-solid)] shadow-xs ring-1 ring-black/10 hover:ring-[var(--accent)]/55 dark:ring-white/12'
              }`}
            >
              <img
                src={src}
                alt={att.name || 'image.png'}
                loading="lazy"
                className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
              />
              <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 via-black/25 to-transparent px-2 pt-4 pb-1.5 text-[10.5px] font-medium text-white">
                {att.name || 'image.png'}
              </span>
            </button>
          ))}
        </div>
      )}

      {cardAttachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {cardAttachments.map((att) => {
            const isImg = isImageAttachment(att);
            const readySrc = att.previewUrl || cache[att.id];
            const isLoading = Boolean(loadingIds[att.id]) || pendingOpen?.id === att.id;
            const sizeStr = formatSize(att.size);

            return (
              <button
                key={att.id}
                type="button"
                onClick={() => {
                  if (readySrc) {
                    onOpenFile?.({ name: att.name || 'file', mimeType: att.mimeType, size: att.size, textContent: textCache[att.id], dataUrl: readySrc });
                    return;
                  }
                  if (att.id?.startsWith('att_')) {
                    setPendingOpen({ id: att.id, att, isImg });
                    onRequestPreview(att.id);
                  }
                }}
                className={`group flex min-w-[210px] max-w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition active:scale-[0.98] sm:max-w-[310px] ${
                  isUser
                    ? 'bg-white/14 text-white ring-1 ring-white/22 hover:bg-white/20'
                    : 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs ring-1 ring-black/8 hover:ring-[var(--accent)]/45 dark:ring-white/10'
                }`}
              >
                <span
                  className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                    isUser
                      ? 'bg-white/18 text-white'
                      : isImg
                        ? 'bg-sky-500/12 text-sky-600 group-hover:bg-sky-500/18 dark:text-sky-300'
                        : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  }`}
                >
                  {isLoading ? <Loader2 size={18} className="animate-spin" /> : isImg ? <ImageIcon size={18} /> : <Paperclip size={17} />}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold">{att.name || (isImg ? 'image.png' : 'file')}</div>
                  <div className={`mt-0.5 flex items-center gap-1.5 text-[11px] ${isUser ? 'text-white/80' : 'text-[var(--ink-2)]'}`}>
                    {isLoading ? (
                      <span className="font-medium">{pick('正在从本机实时加载…', 'Streaming from host…')}</span>
                    ) : (
                      <>
                        <ShieldCheck size={11} className={isUser ? 'text-emerald-200' : 'text-emerald-500'} />
                        <span>
                          {readySrc
                            ? pick('点击预览 / 下载', 'Preview / Download')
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
          })}
        </div>
      )}
    </div>
  );
}
