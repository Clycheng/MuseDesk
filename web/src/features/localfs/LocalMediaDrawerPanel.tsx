import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ChevronRight, Eye, EyeOff, Folder, FolderOpen, HardDrive, Home, RefreshCw, Search, ShieldCheck, Upload, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { buildSimpleBreadcrumbs, isLocalImageExt, MAX_UPLOAD_FILE_BYTES, normalizeFileExt, pathBasename } from '@/lib/workspaceFiles';
import type { LocalFSEntry, LocalFSShortcut, LocalImageCacheItem, UploadLocalFileResult } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { LocalMediaFileGrid } from './LocalMediaFileGrid';
import { LocalMediaDropzoneOverlay, LocalMediaUploadBanners } from './LocalMediaUploadBanners';
import { filterLocalFSEntries, getShortcutLabel, type UploadedFileSummary, type UploadProgressState } from './localFsHelpers';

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
      if (!f || f.size <= 0) {
        errs.push(pick(`「${f?.name || '文件'}」是空文件（0 B），已跳过`, `"${f?.name || 'File'}" is empty (0 B) and was skipped`));
        continue;
      }
      if (f.size > MAX_UPLOAD_FILE_BYTES) {
        errs.push(pick(`「${f.name}」超过 25 MiB 上限，无法直传`, `"${f.name}" exceeds the 25 MiB limit`));
        continue;
      }
      setUploadProgress({ index: i + 1, total: files.length, fileName: f.name, pct: 1, chunked: f.size > 4 * 1024 * 1024 });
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

            <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-3.5 py-3.5 sm:px-5 sm:py-4">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-xs">
                  <FolderOpen size={16} />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-[16px] font-bold tracking-tight">{pick('工作区文件', 'Workspace Files')}</h2>
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
                    <HardDrive size={11} className="shrink-0 text-emerald-500" />
                    <span className="truncate">{hostName}</span>
                    <span>·</span>
                    <span className="truncate font-medium text-emerald-700 dark:text-emerald-400">
                      {pick('端到端直传 · 云端不落盘', 'Direct stream · Zero cloud storage')}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {onUploadFile && (
                  <button
                    type="button" data-testid="workspace-files-upload-btn" disabled={!canUploadHere}
                    onClick={() => uploadInputRef.current?.click()}
                    title={!hostOnline ? pick('主机离线，暂时无法上传', 'Host is offline') : pick('上传文件到当前目录（最大 25 MiB）', 'Upload files to this folder (up to 25 MiB)')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 disabled:opacity-40"
                  >
                    <Upload size={13} />
                    <span>{pick('上传文件', 'Upload')}</span>
                  </button>
                )}
                <button
                  type="button" onClick={onClose} aria-label={pick('关闭', 'Close')}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="space-y-2.5 border-b border-[var(--sep)] bg-[var(--fill-2)]/45 px-3.5 py-3 sm:px-5">
              {visibleShortcuts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {visibleShortcuts.map((s) => (
                    <button
                      key={s.path} type="button" data-shortcut-kind={s.kind} onClick={() => onNavigate(s.path, effectiveShowHidden)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                        path === s.path ? 'bg-[var(--accent)] text-white shadow-xs' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 hover:text-[var(--ink)] dark:ring-white/10'
                      }`}
                    >
                      {s.kind === 'home' ? <Home size={11} /> : <Folder size={11} />}
                      <span>{getShortcutLabel(s, isSimple, isGitRepo, pick)}</span>
                    </button>
                  ))}
                </div>
              )}

              {isSimple ? (
                <div className="flex items-center gap-1.5" data-testid="simple-breadcrumbs-bar">
                  <button
                    type="button" disabled={!simpleBreadcrumbs.canGoUp || !parentPath || loading}
                    onClick={() => parentPath && onNavigate(parentPath, false)}
                    title={pick('返回上级目录', 'Up one level')} aria-label={pick('返回上级目录', 'Up one level')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-35 dark:ring-white/10"
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <nav aria-label={pick('当前目录位置', 'Current folder location')} className="flex h-9 min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-xl bg-[var(--surface-solid)] px-3 text-xs ring-1 ring-black/6 dark:ring-white/10">
                    {simpleBreadcrumbs.items.length === 0 ? (
                      <span className="truncate text-[var(--ink-3)]">{pick('正在读取…', 'Loading…')}</span>
                    ) : (
                      simpleBreadcrumbs.items.map((item, idx) => {
                        const isLast = idx === simpleBreadcrumbs.items.length - 1;
                        return (
                          <div key={`${item.label}-${idx}`} className="flex shrink-0 items-center gap-1">
                            {idx > 0 && <ChevronRight size={12} className="shrink-0 text-[var(--ink-3)]" />}
                            {item.collapsed ? (
                              <span className="px-0.5 text-[var(--ink-3)]">…</span>
                            ) : isLast || !item.path ? (
                              <span className="max-w-[160px] truncate font-semibold text-[var(--ink)]">{item.label}</span>
                            ) : (
                              <button type="button" onClick={() => onNavigate(item.path, false)} className="max-w-[120px] truncate font-medium text-[var(--ink-2)] transition hover:text-[var(--accent)]">
                                {item.label}
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </nav>
                  <button
                    type="button" onClick={() => onNavigate(path || workspacePath, false)} title={pick('刷新目录', 'Refresh')} aria-label={pick('刷新目录', 'Refresh')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:ring-white/10"
                  >
                    <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); onNavigate(pathInput.trim() || workspacePath, showHidden); }} className="flex items-center gap-1.5">
                  <button
                    type="button" disabled={!parentPath || loading} onClick={() => parentPath && onNavigate(parentPath, showHidden)}
                    title={pick('返回上级目录', 'Up one level')} aria-label={pick('返回上级目录', 'Up one level')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-35 dark:ring-white/10"
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <input
                    type="text" data-testid="geek-path-input" value={pathInput} onChange={(e) => setPathInput(e.target.value)}
                    placeholder={pick('输入电脑任意目录路径，回车跳转…', 'Paste any Mac/Linux folder path and press Enter…')}
                    className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                  />
                  <button
                    type="button" onClick={() => onNavigate(path || workspacePath, showHidden)} title={pick('刷新目录', 'Refresh')} aria-label={pick('刷新目录', 'Refresh')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:ring-white/10"
                  >
                    <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
                  </button>
                </form>
              )}

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
                  <input
                    type="text" value={query} onChange={(e) => setQuery(e.target.value)}
                    placeholder={pick('按文件名筛选当前目录…', 'Filter files in this folder…')}
                    className="h-8 w-full rounded-xl bg-[var(--surface-solid)] pr-7 pl-8 text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)]/40 dark:ring-white/8"
                  />
                  {query && (
                    <button type="button" onClick={() => setQuery('')} aria-label={pick('清空筛选', 'Clear filter')} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-3)] hover:text-[var(--ink)]">
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 sm:justify-end">
                  <div role="tablist" aria-label={pick('文件类型筛选', 'Filter by file type')} data-testid="files-filter-bar" className="inline-flex items-center rounded-xl bg-[var(--fill)] p-0.5">
                    {([
                      { id: 'all', label: pick('全部', 'All') },
                      { id: 'docs', label: pick('文档与表格', 'Docs & Sheets') },
                      { id: 'images', label: pick('图片', 'Images') },
                    ] as const).map((tab) => (
                      <button
                        key={tab.id} type="button" role="tab" aria-selected={filterMode === tab.id} data-filter-mode={tab.id}
                        onClick={() => setFilterMode(tab.id)}
                        className={`h-7 rounded-lg px-2.5 text-[11px] whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                          filterMode === tab.id ? 'bg-[var(--surface-solid)] font-semibold text-[var(--ink)] shadow-xs' : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  {!isSimple && (
                    <button
                      type="button" data-testid="geek-hidden-toggle"
                      onClick={() => { const next = !showHidden; setShowHidden(next); onNavigate(path || workspacePath, next); }}
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                        showHidden ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8'
                      }`}
                    >
                      {showHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                      <span>{pick('隐藏目录', 'Hidden')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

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
