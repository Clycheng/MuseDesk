import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';

export interface ImageLightboxProps {
  url: string | null;
  urls?: string[];
  activeIndex?: number;
  onSelectIndex?: (idx: number) => void;
  onClose: () => void;
}

export function ImageLightbox({ url, urls, activeIndex, onSelectIndex, onClose }: ImageLightboxProps) {
  const gallery = urls && urls.length > 0 ? urls : url ? [url] : [];
  const resolvedIdx =
    typeof activeIndex === 'number' && activeIndex >= 0 && activeIndex < gallery.length
      ? activeIndex
      : url
        ? Math.max(0, gallery.indexOf(url))
        : 0;
  const displayUrl = url ? gallery[resolvedIdx] || url : null;
  const canNav = gallery.length > 1 && Boolean(onSelectIndex);
  const hasPrev = canNav && resolvedIdx > 0;
  const hasNext = canNav && resolvedIdx < gallery.length - 1;

  useEffect(() => {
    if (!displayUrl || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onSelectIndex?.(resolvedIdx - 1);
      else if (e.key === 'ArrowRight' && hasNext) onSelectIndex?.(resolvedIdx + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [displayUrl, hasPrev, hasNext, resolvedIdx, onSelectIndex, onClose]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {displayUrl && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[999] flex cursor-zoom-out items-center justify-center bg-black/78 p-4 backdrop-blur-md sm:p-6"
        >
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            aria-label="关闭预览"
            className="fixed top-4 right-4 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/16 text-white backdrop-blur-md transition hover:bg-white/28"
          >
            <X size={18} />
          </button>
          {hasPrev && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSelectIndex?.(resolvedIdx - 1); }}
              aria-label="上一张"
              className="fixed top-1/2 left-4 z-10 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/16 text-white ring-1 ring-white/20 backdrop-blur-md transition hover:bg-white/28 active:scale-95"
            >
              <ChevronLeft size={22} />
            </button>
          )}
          {hasNext && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSelectIndex?.(resolvedIdx + 1); }}
              aria-label="下一张"
              className="fixed top-1/2 right-4 z-10 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/16 text-white ring-1 ring-white/20 backdrop-blur-md transition hover:bg-white/28 active:scale-95"
            >
              <ChevronRight size={22} />
            </button>
          )}
          <motion.img
            key={displayUrl}
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={APPLE_SPRING}
            src={displayUrl}
            alt="预览"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[84vh] max-w-[92vw] cursor-default rounded-2xl shadow-2xl"
          />
          {gallery.length > 1 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed bottom-5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-white/14 px-3.5 py-1 text-xs font-medium text-white ring-1 ring-white/20 backdrop-blur-md"
            >
              {resolvedIdx + 1} / {gallery.length}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
