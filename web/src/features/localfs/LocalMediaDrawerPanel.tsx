import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { buildSimpleBreadcrumbs, isLocalImageExt, normalizeFileExt, pathBasename } from '@/lib/workspaceFiles';
import type { LocalFSEntry, LocalFSShortcut, LocalImageCacheItem, UploadLocalFileResult } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { LocalMediaDrawerToolbar, validateLocalUploadFile } from './LocalMediaDrawerToolbar';
import { LocalMediaFileGrid } from './LocalMediaFileGrid';
import { LocalMediaDropzoneOverlay, LocalMediaUploadBanners } from './LocalMediaUploadBanners';
import { filterLocalFSEntries, type UploadedFileSummary, type UploadProgressState } from './localFsHelpers';

export interface LocalMediaDrawerProps {
  open: boolean;
  onClose: () => void;
  hostName: string;
  workspacePath?: string;
  path: string;
  parentPath: string;
  shortcuts: LocalFSShortcut[];
  entries: LocalFSEntry[];
  loading: boolean;
  error: string;
  imageCache: Record<string, LocalImageCacheItem>;
  imageLoading: Record<string, boolean>;
  onNavigate: (dirPath?: string, showHidden?: boolean) => void;
  onOpenImage: (imgPath: string, gallery: Array<{ path: string; name: string; size?: number }>) => void;
  onOpenFile: (filePath: string, meta?: { size?: number; modTimeMs?: number; mimeType?: string }) => void;
  uiMode?: UIMode;
  isGitRepo?: boolean;
  hostOnline?: boolean;
  canCite?: boolean;
  hasTopOverlay?: boolean;
  onCiteFile?: (files: ReferencedLocalFile | ReferencedLocalFile[]) => void;
  onUploadFile?: (dirPath: string, file: File, onProgress: (pct: number, chunked: boolean) => void) => Promise<UploadLocalFileResult>;
}

export function LocalMediaDrawer({
  open, onClose, hostName, workspacePath, path, parentPath, shortcuts, entries, loading, error,
  imageCache, imageLoading, onNavigate, onOpenImage, onOpenFile, uiMode = 'geek', isGitRepo,
  hostOnline = true, canCite = false, hasTopOverlay = false, onCiteFile, onUploadFile,
}: LocalMediaDrawerProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [pathInput, setPathInput] = useState(path);
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'docs' | 'images'>('all');

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const highlightTimerRef = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<UploadedFileSummary[] | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [recentSavedPaths, setRecentSavedPaths] = useState<Set<string>>(new Set());

  useEffect(() => { setPathInput(path); }, [path]);
  useEffect(() => {
    if (!open) { dragDepthRef.current = 0; setDragOver(false); return; }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !hasTopOverlay) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, hasTopOverlay, onClose]);
  useEffect(() => () => { if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current); }, []);

  const visibleShortcuts = useMemo(() => (isSimple ? shortcuts.filter((s) => s.kind !== 'home') : shortcuts), [shortcuts, isSimple]);
  const simpleBreadcrumbs = useMemo(() => buildSimpleBreadcrumbs(path, visibleShortcuts, pick), [path, visibleShortcuts, pick]);
  const currentDirLabel = useMemo(() => {
    if (isSimple && simpleBreadcrumbs.items.length > 0) return simpleBreadcrumbs.items[simpleBreadcrumbs.items.length - 1].label;
    return pathBasename(path) || pick('当前文件夹', 'Current folder');
  }, [isSimple, simpleBreadcrumbs, path, pick]);

  const { dirs: filteredDirs, files: filteredFiles, images: filteredImages, galleryList } = useMemo(
    () => filterLocalFSEntries(entries, query, filterMode),
    [entries, query, filterMode],
  );

  const canUploadHere = Boolean(onUploadFile && hostOnline && path && !error && !uploadProgress);
  const effectiveShowHidden = isSimple ? false : showHidden;

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (!files.length || !onUploadFile || !path) return;
    setUploadSuccess(null);
    setUploadErrors([]);
    const succeeded: UploadedFileSummary[] = [];
    const errs: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const check = validateLocalUploadFile(f, pick);
      if (!check.ok) { errs.push(check.error); continue; }
      setUploadProgress({ index: i + 1, total: files.length, fileName: f.name, pct: 1, chunked: check.chunked });
      const res = await onUploadFile(path, f, (pct, chunked) => {
        setUploadProgress({ index: i + 1, total: files.length, fileName: f.name, pct, chunked });
      });
      if (res.ok && res.savedPath && res.savedName) {
        const ext = normalizeFileExt(res.savedName);
        succeeded.push({ savedName: res.savedName, savedPath: res.savedPath, renamed: Boolean(res.renamed), ext: ext || undefined, size: res.size ?? f.size, isImage: isLocalImageExt(res.savedName) });
      } else {
        errs.push(res.error ? `${f.name}: ${res.error}` : pick(`「${f.name}」上传失败`, `Failed to upload "${f.name}"`));
      }
    }

    setUploadProgress(null);
    if (errs.length > 0) setUploadErrors(errs);
    if (succeeded.length > 0) {
      setUploadSuccess(succeeded);
      setRecentSavedPaths(new Set(succeeded.map((item) => item.savedPath)));
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => setRecentSavedPaths(new Set()), 3000);
      onNavigate(path, effectiveShowHidden);
    }
  };

  const hasDraggedFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const handleDragEnter = (e: DragEvent) => { if (canUploadHere && hasDraggedFiles(e)) { e.preventDefault(); e.stopPropagation(); dragDepthRef.current += 1; setDragOver(true); } };
  const handleDragOver = (e: DragEvent) => { if (canUploadHere && hasDraggedFiles(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } };
  const handleDragLeave = (e: DragEvent) => { if (hasDraggedFiles(e)) { e.preventDefault(); e.stopPropagation(); dragDepthRef.current = Math.max(0, dragDepthRef.current - 1); if (dragDepthRef.current === 0) setDragOver(false); } };
  const handleDrop = (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); dragDepthRef.current = 0; setDragOver(false); if (canUploadHere && e.dataTransfer?.files?.length) void handleUploadFiles(e.dataTransfer.files); };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          className="fixed inset-0 z-[70] bg-black/28 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }} animate={{ x: 0 }} exit={{ x: '105%' }} transition={APPLE_SPRING}
            onDragEnter={handleDragEnter} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
            data-testid="workspace-files-drawer"
            className="absolute top-2 right-2 bottom-2 flex w-[min(560px,calc(100%-16px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/6 sm:top-3 sm:right-3 sm:bottom-3 sm:w-[min(560px,calc(100%-24px))] sm:rounded-[28px] dark:ring-white/10"
          >
            <LocalMediaDropzoneOverlay dragOver={dragOver} currentDirLabel={currentDirLabel} />
            <input
              ref={uploadInputRef} type="file" multiple className="hidden" data-testid="workspace-files-upload-input"
              onChange={(e) => { if (e.target.files?.length) void handleUploadFiles(e.target.files); e.target.value = ''; }}
            />
            <LocalMediaDrawerToolbar
              hostName={hostName} hostOnline={hostOnline} isSimple={isSimple} isGitRepo={isGitRepo}
              path={path} parentPath={parentPath} workspacePath={workspacePath} loading={loading}
              hasUploadHandler={Boolean(onUploadFile)} canUploadHere={canUploadHere}
              visibleShortcuts={visibleShortcuts} simpleBreadcrumbs={simpleBreadcrumbs}
              pathInput={pathInput} onPathInputChange={setPathInput} query={query} onQueryChange={setQuery}
              filterMode={filterMode} onFilterModeChange={setFilterMode}
              showHidden={showHidden} effectiveShowHidden={effectiveShowHidden}
              onToggleHidden={() => { const next = !showHidden; setShowHidden(next); onNavigate(path || workspacePath, next); }}
              onNavigate={onNavigate} onTriggerUpload={() => uploadInputRef.current?.click()} onClose={onClose}
            />
            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4 sm:px-5">
              <LocalMediaUploadBanners
                uploadProgress={uploadProgress} uploadSuccess={uploadSuccess} uploadErrors={uploadErrors} dirError={error}
                canCite={canCite} onCiteFile={onCiteFile} onDismissSuccess={() => setUploadSuccess(null)} onDismissErrors={() => setUploadErrors([])}
              />
              <LocalMediaFileGrid
                loading={loading} error={error} entriesCount={entries.length} filteredDirs={filteredDirs} filteredFiles={filteredFiles}
                filteredImages={filteredImages} galleryList={galleryList} imageCache={imageCache} imageLoading={imageLoading}
                recentSavedPaths={recentSavedPaths} canUploadHere={canUploadHere} hasUploadHandler={Boolean(onUploadFile)} canCite={canCite}
                onTriggerUpload={() => uploadInputRef.current?.click()} onResetFilters={() => { setQuery(''); setFilterMode('all'); }}
                onOpenDir={(dirPath) => { setQuery(''); onNavigate(dirPath, effectiveShowHidden); }}
                onOpenFile={onOpenFile} onOpenImage={onOpenImage} onCiteFile={onCiteFile}
              />
            </div>
            <div className="flex items-center justify-between border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-3.5 py-2.5 text-[11px] text-[var(--ink-2)] sm:px-5">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} className="shrink-0 text-emerald-500" />
                <span>{pick('端到端直传本机，云端不保存任何文件内容，关闭后释放内存', 'Direct local transfer — zero cloud storage, memory cleared on close')}</span>
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
