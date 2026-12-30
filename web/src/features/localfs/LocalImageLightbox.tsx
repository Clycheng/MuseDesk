import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Download, Loader2, MessageSquarePlus, ShieldCheck, X, ZoomIn, ZoomOut } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { normalizeFileExt } from '@/lib/workspaceFiles';
import type { LocalImageCacheItem } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { formatBytes } from './localFsHelpers';

export interface LocalImageLightboxProps {
  open: boolean;
  path: string;
  list: Array<{ path: string; name: string; size?: number }>;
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
  open,
  path,
  list,
  error,
  imageCache,
  imageLoading,
  onSelectPath,
  onClose,
  uiMode = 'geek',
  canCite = false,
  onCiteFile,
}: LocalImageLightboxProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [zoom, setZoom] = useState(1);

  const curIdx = list.findIndex((x) => x.path === path);
  const hasPrev = curIdx > 0;
  const hasNext = curIdx >= 0 && curIdx < list.length - 1;

  useEffect(() => {
    setZoom(1);
  }, [path, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onSelectPath(list[curIdx - 1].path);
      else if (e.key === 'ArrowRight' && hasNext) onSelectPath(list[curIdx + 1].path);
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
      else if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      else if (e.key === '0') setZoom(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, hasPrev, hasNext, curIdx, list, onSelectPath, onClose]);

  const item = imageCache[path];
  const loading = Boolean(imageLoading[path]);
  const displayName = item?.name || list[curIdx]?.name || path.split('/').pop() || 'Image';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          data-testid="local-image-lightbox"
          className="fixed inset-0 z-[80] flex flex-col bg-black/84 p-3 backdrop-blur-2xl sm:p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-white ring-1 ring-white/15 backdrop-blur-xl"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold">{displayName}</span>
                {item?.size ? (
                  <span className="shrink-0 rounded-full bg-white/12 px-2 py-0.5 font-mono text-[11px] text-white/80">
                    {formatBytes(item.size)}
                  </span>
                ) : null}
                <span className="hidden shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 sm:inline-flex">
                  <ShieldCheck size={11} />
                  {pick('本机直读 · 云端 0 存储', 'Live Local Stream · 0 Cloud Storage')}
                </span>
              </div>
              {!isSimple && (
                <div data-testid="lightbox-abs-path" className="mt-0.5 truncate font-mono text-[11px] text-white/55" title={path}>
                  {path}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                title={pick('缩小', 'Zoom out')}
              >
                <ZoomOut size={15} />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="h-8 rounded-full bg-white/10 px-2.5 font-mono text-xs font-semibold hover:bg-white/20"
                title={pick('重置缩放', 'Reset zoom')}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                title={pick('放大', 'Zoom in')}
              >
                <ZoomIn size={15} />
              </button>
              {onCiteFile && path && (
                <button
                  type="button"
                  data-testid="lightbox-cite-btn"
                  disabled={!canCite}
                  title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                  onClick={() =>
                    onCiteFile({
                      path,
                      name: displayName,
                      ext: normalizeFileExt(displayName) || undefined,
                      size: item?.size ?? list[curIdx]?.size,
                      isImage: true,
                    })
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-sky-500/25 px-3 text-xs font-semibold text-sky-100 ring-1 ring-sky-400/35 transition hover:bg-sky-500/35 disabled:opacity-45"
                >
                  <MessageSquarePlus size={13} />
                  <span>{pick('引用到对话', 'Cite in chat')}</span>
                </button>
              )}
              {item?.dataUrl && (
                <a
                  href={item.dataUrl}
                  download={displayName}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-white/15 px-3 text-xs font-semibold hover:bg-white/25"
                >
                  <Download size={13} />
                  <span className="hidden sm:inline">{pick('下载', 'Save')}</span>
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
                aria-label={pick('关闭', 'Close')}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto py-4">
            {hasPrev && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onSelectPath(list[curIdx - 1].path); }}
                className="fixed top-1/2 left-4 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white ring-1 ring-white/20 backdrop-blur-xl transition hover:bg-white/25 active:scale-95"
                aria-label="Previous image"
              >
                <ChevronLeft size={22} />
              </button>
            )}
            {hasNext && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onSelectPath(list[curIdx + 1].path); }}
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
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={APPLE_SPRING}
                  src={item.dataUrl}
                  alt={displayName}
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                  className="max-h-[78vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl transition-transform duration-150"
                />
              ) : error ? (
                <div className="rounded-2xl bg-red-500/20 px-5 py-4 text-center text-sm text-red-200 ring-1 ring-red-400/30">
                  {error}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3.5 rounded-3xl bg-white/8 px-8 py-7 text-center text-white ring-1 ring-white/15 backdrop-blur-xl">
                  <div className="relative flex h-14 w-14 items-center justify-center">
                    <span className="radar-ring absolute inset-0 rounded-full bg-sky-400/40" />
                    <span className="relative inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30">
                      <Loader2 size={24} className="animate-spin" />
                    </span>
                  </div>
                  <div className="text-sm font-semibold">
                    {loading
                      ? pick('正在从你的电脑实时加密直读原图…', 'Streaming original image live from your machine…')
                      : pick('准备从本机实时读取…', 'Preparing live local stream…')}
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-300">
                    <ShieldCheck size={12} />
                    {pick('云端不保存任何图片 · 关闭后立即释放内存', 'Zero cloud image storage · freed immediately on close')}
                  </div>
                </div>
              )}
            </div>
          </div>

          {list.length > 1 && curIdx >= 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mx-auto inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium text-white/85 ring-1 ring-white/15 backdrop-blur-xl"
            >
              <span>{curIdx + 1} / {list.length}</span>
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
