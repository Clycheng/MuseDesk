import { Folder, FolderUp, Loader2, MessageSquarePlus, Search, Upload } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { getFileVisualKind, normalizeFileExt } from '@/lib/workspaceFiles';
import type { LocalFSEntry, LocalImageCacheItem } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { formatBytes, formatRelTime, getFileVisualStyle } from './localFsHelpers';
import { buildCitedLocalFile, LocalMediaImageGrid } from './LocalMediaImageGrid';

export interface LocalMediaFileGridProps {
  loading: boolean;
  error: string;
  entriesCount: number;
  filteredDirs: LocalFSEntry[];
  filteredFiles: LocalFSEntry[];
  filteredImages: LocalFSEntry[];
  galleryList: Array<{ path: string; name: string; size?: number }>;
  imageCache: Record<string, LocalImageCacheItem>;
  imageLoading: Record<string, boolean>;
  recentSavedPaths: Set<string>;
  canUploadHere: boolean;
  hasUploadHandler: boolean;
  canCite: boolean;
  onTriggerUpload: () => void;
  onResetFilters: () => void;
  onOpenDir: (dirPath: string) => void;
  onOpenFile: (filePath: string, meta?: { size?: number; modTimeMs?: number; mimeType?: string }) => void;
  onOpenImage: (imgPath: string, gallery: Array<{ path: string; name: string; size?: number }>) => void;
  onCiteFile?: (files: ReferencedLocalFile | ReferencedLocalFile[]) => void;
}

export function LocalMediaFileGrid({
  loading, error, entriesCount, filteredDirs, filteredFiles, filteredImages, galleryList,
  imageCache, imageLoading, recentSavedPaths, canUploadHere, hasUploadHandler, canCite,
  onTriggerUpload, onResetFilters, onOpenDir, onOpenFile, onOpenImage, onCiteFile,
}: LocalMediaFileGridProps) {
  const { pick } = useT();
  const totalVisible = filteredDirs.length + filteredFiles.length + filteredImages.length;

  if (loading && entriesCount === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-xs text-[var(--ink-2)]">
        <Loader2 size={24} className="animate-spin text-[var(--accent)]" />
        <span className="mt-2.5">{pick('正在读取电脑目录…', 'Reading local directory…')}</span>
      </div>
    );
  }

  if (!error && entriesCount === 0) {
    return (
      <div data-testid="workspace-files-empty-folder" className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/35 px-5 py-12 text-center">
        <FolderUp size={30} className="mx-auto text-[var(--ink-3)] opacity-75" />
        <p className="mt-3 text-sm font-semibold text-[var(--ink)]">{pick('这个文件夹里还没有文件', 'This folder is empty')}</p>
        <p className="mt-1 text-xs text-[var(--ink-2)]">
          {pick('把文件拖到这里，或点击下方按钮直接上传到本机目录。', 'Drop files here or upload directly to this local folder.')}
        </p>
        {hasUploadHandler && (
          <button type="button" disabled={!canUploadHere} onClick={onTriggerUpload} className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 disabled:opacity-40">
            <Upload size={13} />
            <span>{pick('上传文件', 'Upload files')}</span>
          </button>
        )}
      </div>
    );
  }

  if (!error && totalVisible === 0) {
    return (
      <div data-testid="workspace-files-empty-filter" className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/35 px-5 py-12 text-center">
        <Search size={26} className="mx-auto text-[var(--ink-3)] opacity-75" />
        <p className="mt-3 text-sm font-semibold text-[var(--ink)]">{pick('没有找到匹配的文件', 'No matching files')}</p>
        <p className="mt-1 text-xs text-[var(--ink-2)]">
          {pick('可以换个关键词，或切回「全部」查看当前目录。', 'Try another keyword or switch back to All.')}
        </p>
        <button type="button" onClick={onResetFilters} className="mt-4 inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]">
          {pick('重置筛选', 'Reset filters')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {filteredDirs.length > 0 && (
        <div>
          <div className="mb-2 text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
            {pick(`文件夹 (${filteredDirs.length})`, `Folders (${filteredDirs.length})`)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {filteredDirs.map((dir) => (
              <button
                key={dir.path}
                type="button"
                onClick={() => onOpenDir(dir.path)}
                className="group flex items-center gap-2.5 rounded-2xl bg-[var(--fill-2)]/75 px-3 py-2.5 text-left transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] active:scale-[0.98]"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 transition group-hover:scale-105 dark:text-sky-400">
                  <Folder size={16} className="fill-sky-500/20" />
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">{dir.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {filteredFiles.length > 0 && (
        <div>
          <div className="mb-2 text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
            {pick(`文档与文件 (${filteredFiles.length})`, `Files (${filteredFiles.length})`)}
          </div>
          <div className="space-y-1.5">
            {filteredFiles.map((f) => {
              const { boxClass, badgeClass, Icon } = getFileVisualStyle(getFileVisualKind(f.ext || f.name));
              const extLabel = (f.ext || normalizeFileExt(f.name)).toUpperCase();
              const isRecent = recentSavedPaths.has(f.path);
              return (
                <div
                  key={f.path}
                  data-testid="workspace-file-row"
                  data-file-name={f.name}
                  className={`group flex items-center gap-2 rounded-2xl bg-[var(--fill-2)]/70 px-3 py-2 transition hover:bg-[var(--fill)] ${
                    isRecent ? 'ring-2 ring-emerald-500/60 bg-emerald-500/8' : 'ring-1 ring-black/4 dark:ring-white/6'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenFile(f.path, { size: f.size, modTimeMs: f.modTimeMs, mimeType: f.mimeType })}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${boxClass}`}>
                      <Icon size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[var(--ink)]">{f.name}</span>
                        {extLabel && (
                          <span className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${badgeClass}`}>
                            {extLabel}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-[var(--ink-3)]">
                        {formatBytes(f.size)} · {formatRelTime(f.modTimeMs, pick)}
                      </div>
                    </div>
                  </button>
                  {onCiteFile && (
                    <button
                      type="button"
                      data-testid="file-row-cite-btn"
                      disabled={!canCite}
                      title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                      onClick={(e) => { e.stopPropagation(); onCiteFile(buildCitedLocalFile(f, false)); }}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] ring-1 ring-black/6 transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40 dark:ring-white/10"
                    >
                      <MessageSquarePlus size={12} />
                      <span>{pick('引用', 'Cite')}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {filteredImages.length > 0 && (
        <LocalMediaImageGrid
          filteredImages={filteredImages} galleryList={galleryList} imageCache={imageCache} imageLoading={imageLoading}
          recentSavedPaths={recentSavedPaths} canCite={canCite} onOpenImage={onOpenImage} onCiteFile={onCiteFile}
        />
      )}
    </div>
  );
}
