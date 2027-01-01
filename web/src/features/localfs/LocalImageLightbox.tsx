import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Loader2, ShieldCheck } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { LocalImageCacheItem } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import {
  buildLightboxCiteFile,
  type LightboxListItem,
  resolveLightboxKeyAction,
  resolveLightboxNav,
  stepLightboxZoom,
} from './localImageLightboxLogic';
import { LocalImageLightboxToolbar } from './LocalImageLightboxToolbar';

export interface LocalImageLightboxProps {
  open: boolean;
  path: string;
  list: LightboxListItem[];
  error?: string;
  imageCache: Record<string, LocalImageCacheItem>;
  imageLoading: Record<string, boolean>;
  onSelectPath: (nextPath: string) => void;
  onClose: () => void;
  uiMode?: UIMode;
  canCite?: boolean;
  onCiteFile?: (file: ReferencedLocalFile) => void;
}

export function LocalImageLightbox({
  open, path, list, error, imageCache, imageLoading, onSelectPath, onClose,
  uiMode = 'geek', canCite = false, onCiteFile,
}: LocalImageLightboxProps) {
  const { pick } = useT();
  const [zoom, setZoom] = useState(1);

  const item = imageCache[path];
  const loading = Boolean(imageLoading[path]);
  const nav = resolveLightboxNav(list, path, item?.name);

  useEffect(() => { setZoom(1); }, [path, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const action = resolveLightboxKeyAction(e.key, nav);
      if (!action) return;
      if (action.type === 'close') onClose();
      else if (action.type === 'select') onSelectPath(action.path);
      else if (action.type === 'zoom_in') setZoom((z) => stepLightboxZoom(z, 1));
      else if (action.type === 'zoom_out') setZoom((z) => stepLightboxZoom(z, -1));
      else if (action.type === 'zoom_reset') setZoom(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, nav, onSelectPath, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onClick={onClose}
          data-testid="local-image-lightbox"
          className="fixed inset-0 z-[80] flex flex-col bg-black/84 p-3 backdrop-blur-2xl sm:p-5"
        >
          <LocalImageLightboxToolbar
            path={path}
            displayName={nav.displayName}
            size={item?.size}
            dataUrl={item?.dataUrl}
            zoom={zoom}
            isSimple={uiMode === 'simple'}
            canCite={canCite}
            showCite={Boolean(onCiteFile && path)}
            pick={pick}
            onZoomOut={() => setZoom((z) => stepLightboxZoom(z, -1))}
            onZoomReset={() => setZoom(1)}
            onZoomIn={() => setZoom((z) => stepLightboxZoom(z, 1))}
            onCite={onCiteFile ? () => onCiteFile(buildLightboxCiteFile({ path, displayName: nav.displayName, cachedSize: item?.size, listSize: list[nav.curIdx]?.size })) : undefined}
            onClose={onClose}
          />

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto py-4">
            {nav.hasPrev && nav.prevPath && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onSelectPath(nav.prevPath!); }}
                className="fixed top-1/2 left-4 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white ring-1 ring-white/20 backdrop-blur-xl transition hover:bg-white/25 active:scale-95"
                aria-label="Previous image"
              >
                <ChevronLeft size={22} />
              </button>
            )}
            {nav.hasNext && nav.nextPath && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onSelectPath(nav.nextPath!); }}
                className="fixed top-1/2 right-4 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white ring-1 ring-white/20 backdrop-blur-xl transition hover:bg-white/25 active:scale-95"
                aria-label="Next image"
              >
                <ChevronRight size={22} />
              </button>
            )}

            <div onClick={(e) => e.stopPropagation()} className="flex max-h-full max-w-full items-center justify-center">
              {item?.dataUrl ? (
                <motion.img
                  key={path}
                  initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={APPLE_SPRING}
                  src={item.dataUrl}
                  alt={nav.displayName}
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                  className="max-h-[78vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl transition-transform duration-150"
                />
              ) : error ? (
                <div className="rounded-2xl bg-red-500/20 px-5 py-4 text-center text-sm text-red-200 ring-1 ring-red-400/30">{error}</div>
              ) : (
                <div className="flex flex-col items-center gap-3.5 rounded-3xl bg-white/8 px-8 py-7 text-center text-white ring-1 ring-white/15 backdrop-blur-xl">
                  <div className="relative flex h-14 w-14 items-center justify-center">
                    <span className="radar-ring absolute inset-0 rounded-full bg-sky-400/40" />
                    <span className="relative inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30">
                      <Loader2 size={24} className="animate-spin" />
                    </span>
                  </div>
                  <div className="text-sm font-semibold">
                    {loading ? pick('正在从你的电脑实时加密直读原图…', 'Streaming original image live from your machine…') : pick('准备从本机实时读取…', 'Preparing live local stream…')}
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-300">
                    <ShieldCheck size={12} />
                    {pick('云端不保存任何图片 · 关闭后立即释放内存', 'Zero cloud image storage · freed immediately on close')}
                  </div>
                </div>
              )}
            </div>
          </div>

          {list.length > 1 && nav.curIdx >= 0 && (
            <div onClick={(e) => e.stopPropagation()} className="mx-auto inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium text-white/85 ring-1 ring-white/15 backdrop-blur-xl">
              <span>{nav.curIdx + 1} / {list.length}</span>
              <span className="text-white/40">·</span>
              <span className="text-white/65">{pick('← → 方向键切换 · +/- 缩放 · Esc 关闭', '← → Navigate · +/- Zoom · Esc Close')}</span>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
