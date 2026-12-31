import { motion } from 'framer-motion';
import { Eye, Image as ImageIcon, Loader2, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { normalizeFileExt } from '@/lib/workspaceFiles';
import type { LocalFSEntry, LocalImageCacheItem } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { formatBytes, formatRelTime } from './localFsHelpers';

export function buildCitedLocalFile(
  entry: Pick<LocalFSEntry, 'path' | 'name' | 'ext' | 'size'>,
  isImage: boolean,
): ReferencedLocalFile {
  return {
    path: entry.path,
    name: entry.name,
    ext: entry.ext || normalizeFileExt(entry.name) || undefined,
    size: entry.size,
    isImage,
  };
}

export interface LocalMediaImageGridProps {
  filteredImages: LocalFSEntry[];
  galleryList: Array<{ path: string; name: string; size?: number }>;
  imageCache: Record<string, LocalImageCacheItem>;
  imageLoading: Record<string, boolean>;
  recentSavedPaths: Set<string>;
  canCite: boolean;
  onOpenImage: (imgPath: string, gallery: Array<{ path: string; name: string; size?: number }>) => void;
  onCiteFile?: (files: ReferencedLocalFile | ReferencedLocalFile[]) => void;
}

export function LocalMediaImageGrid({
  filteredImages,
  galleryList,
  imageCache,
  imageLoading,
  recentSavedPaths,
  canCite,
  onOpenImage,
  onCiteFile,
}: LocalMediaImageGridProps) {
  const { pick } = useT();

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
          {pick(`图片 (${filteredImages.length})`, `Images (${filteredImages.length})`)}
        </span>
        <span className="text-[11px] text-[var(--ink-3)]">{pick('点击任意图片高清大图预览', 'Click any image for HD preview')}</span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {filteredImages.map((img) => {
          const loaded = Boolean(imageCache[img.path]?.dataUrl);
          const isBusy = Boolean(imageLoading[img.path]);
          const isRecent = recentSavedPaths.has(img.path);
          return (
            <motion.div
              key={img.path}
              whileHover={{ y: -2 }}
              data-testid="workspace-image-card"
              className={`group flex flex-col overflow-hidden rounded-2xl bg-[var(--fill-2)]/70 text-left transition ${
                isRecent ? 'ring-2 ring-emerald-500/60' : 'ring-1 ring-black/5 hover:ring-[var(--accent)]/50 dark:ring-white/8'
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenImage(img.path, galleryList)}
                className="relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 overflow-hidden bg-gradient-to-br from-sky-500/[0.06] via-transparent to-indigo-500/[0.06] px-3 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {isBusy ? (
                  <>
                    <Loader2 size={20} className="animate-spin text-[var(--accent)]" />
                    <span className="text-[11px] font-semibold text-[var(--accent)]">{pick('本机实时直读中…', 'Streaming live…')}</span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--surface-solid)] text-sky-500 shadow-xs ring-1 ring-black/5 transition group-hover:scale-105 group-hover:text-[var(--accent)] dark:ring-white/10">
                      {loaded ? <Eye size={18} /> : <ImageIcon size={18} />}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--ink-2)] transition group-hover:text-[var(--accent)]">
                      {loaded ? pick('点击查看原图', 'Click to view') : pick('点击实时加载预览', 'Click to stream live')}
                    </span>
                  </>
                )}
                <span className="absolute top-2 right-2 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10px] font-semibold text-white uppercase backdrop-blur-md">
                  {img.ext || 'img'}
                </span>
                <span className="absolute bottom-1.5 left-2 inline-flex items-center gap-1 text-[9.5px] font-medium text-emerald-700/90 dark:text-emerald-400/90">
                  <ShieldCheck size={10} />
                  {pick('云端 0 存储', '0 Cloud Store')}
                </span>
              </button>
              <div className="border-t border-[var(--sep)]/60 bg-[var(--surface-solid)]/70 px-2.5 py-2">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--ink)]" title={img.name}>{img.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[var(--ink-3)]">
                      <span>{formatBytes(img.size)}</span>
                      <span>·</span>
                      <span>{formatRelTime(img.modTimeMs, pick)}</span>
                    </div>
                  </div>
                  {onCiteFile && (
                    <button
                      type="button"
                      data-testid="image-card-cite-btn"
                      disabled={!canCite}
                      title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCiteFile(buildCitedLocalFile(img, true));
                      }}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-2 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40"
                    >
                      <MessageSquarePlus size={11} />
                      <span>{pick('引用', 'Cite')}</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
