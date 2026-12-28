import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderUp,
  Globe,
  HardDrive,
  Home,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Monitor,
  Presentation,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Table2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import {
  buildSimpleBreadcrumbs,
  CSV_PREVIEW_MAX_ROWS,
  filterDelimitedRows,
  getFileVisualKind,
  getOfficeDocInfo,
  isDelimitedTextFile,
  isDocOrSheetFile,
  isLocalImageExt,
  MAX_UPLOAD_FILE_BYTES,
  normalizeFileExt,
  parseDelimitedText,
  pathBasename,
  type FileVisualKind,
} from '@/lib/workspaceFiles';
import type {
  LocalFSEntry,
  LocalFSShortcut,
  LocalFileViewerState,
  LocalImageCacheItem,
  UploadLocalFileResult,
} from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';

function formatBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRelTime(ms: number, pick: (zh: string, en: string) => string): string {
  if (!ms) return '';
  const d = new Date(ms);
  const diff = Date.now() - ms;
  if (diff < 60_000) return pick('刚刚', 'Just now');
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatDateTime(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getFileVisualStyle(kind: FileVisualKind): {
  boxClass: string;
  badgeClass: string;
  Icon: typeof FileText;
} {
  switch (kind) {
    case 'spreadsheet':
      return {
        boxClass: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300',
        badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300',
        Icon: FileSpreadsheet,
      };
    case 'word':
      return {
        boxClass: 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/18 dark:text-blue-300',
        badgeClass: 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/18 dark:text-blue-300',
        Icon: FileText,
      };
    case 'presentation':
      return {
        boxClass: 'bg-orange-500/12 text-orange-700 dark:bg-orange-500/18 dark:text-orange-300',
        badgeClass: 'bg-orange-500/12 text-orange-700 dark:bg-orange-500/18 dark:text-orange-300',
        Icon: Presentation,
      };
    case 'pdf':
      return {
        boxClass: 'bg-rose-500/12 text-rose-700 dark:bg-rose-500/18 dark:text-rose-300',
        badgeClass: 'bg-rose-500/12 text-rose-700 dark:bg-rose-500/18 dark:text-rose-300',
        Icon: FileText,
      };
    case 'html':
      return {
        boxClass: 'bg-sky-500/12 text-sky-700 dark:bg-sky-500/18 dark:text-sky-300',
        badgeClass: 'bg-sky-500/12 text-sky-700 dark:bg-sky-500/18 dark:text-sky-300',
        Icon: Globe,
      };
    case 'markdown':
    case 'text':
      return {
        boxClass: 'bg-sky-500/12 text-sky-700 dark:bg-sky-500/18 dark:text-sky-300',
        badgeClass: 'bg-sky-500/12 text-sky-700 dark:bg-sky-500/18 dark:text-sky-300',
        Icon: FileText,
      };
    default:
      return {
        boxClass: 'bg-[var(--fill)] text-[var(--ink-2)]',
        badgeClass: 'bg-[var(--fill)] text-[var(--ink-2)]',
        Icon: FileCode2,
      };
  }
}

interface UploadedFileSummary {
  savedName: string;
  savedPath: string;
  renamed: boolean;
  ext?: string;
  size?: number;
  isImage?: boolean;
}

export function LocalMediaDrawer({
  open,
  onClose,
  hostName,
  workspacePath,
  path,
  parentPath,
  shortcuts,
  entries,
  loading,
  error,
  imageCache,
  imageLoading,
  onNavigate,
  onOpenImage,
  onOpenFile,
  uiMode = 'geek',
  isGitRepo,
  hostOnline = true,
  canCite = false,
  hasTopOverlay = false,
  onCiteFile,
  onUploadFile,
}: {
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
  onUploadFile?: (
    dirPath: string,
    file: File,
    onProgress: (pct: number, chunked: boolean) => void,
  ) => Promise<UploadLocalFileResult>;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [pathInput, setPathInput] = useState(path);
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'docs' | 'images'>('all');

  // Upload states
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const highlightTimerRef = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    index: number;
    total: number;
    fileName: string;
    pct: number;
    chunked: boolean;
  } | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<UploadedFileSummary[] | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [recentSavedPaths, setRecentSavedPaths] = useState<Set<string>>(new Set());

  useEffect(() => {
    setPathInput(path);
  }, [path]);

  useEffect(() => {
    if (!open) {
      dragDepthRef.current = 0;
      setDragOver(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasTopOverlay) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, hasTopOverlay, onClose]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const visibleShortcuts = useMemo(
    () => (isSimple ? shortcuts.filter((s) => s.kind !== 'home') : shortcuts),
    [shortcuts, isSimple],
  );

  const simpleBreadcrumbs = useMemo(
    () => buildSimpleBreadcrumbs(path, visibleShortcuts, pick),
    [path, visibleShortcuts, pick],
  );

  const currentDirLabel = useMemo(() => {
    if (isSimple && simpleBreadcrumbs.items.length > 0) {
      return simpleBreadcrumbs.items[simpleBreadcrumbs.items.length - 1].label;
    }
    return pathBasename(path) || pick('当前文件夹', 'Current folder');
  }, [isSimple, simpleBreadcrumbs, path, pick]);

  const filteredDirs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => e.isDir && (!q || e.name.toLowerCase().includes(q)));
  }, [entries, query]);

  const filteredFiles = useMemo(() => {
    if (filterMode === 'images') return [];
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (e.isDir || e.isImage) return false;
      if (filterMode === 'docs' && !isDocOrSheetFile(e.ext || e.name)) return false;
      return !q || e.name.toLowerCase().includes(q);
    });
  }, [entries, query, filterMode]);

  const filteredImages = useMemo(() => {
    if (filterMode === 'docs') return [];
    const q = query.trim().toLowerCase();
    return entries.filter((e) => e.isImage && (!q || e.name.toLowerCase().includes(q)));
  }, [entries, query, filterMode]);

  const galleryList = useMemo(
    () => filteredImages.map((img) => ({ path: img.path, name: img.name, size: img.size })),
    [filteredImages],
  );

  const canUploadHere = Boolean(onUploadFile && hostOnline && path && !error && !uploadProgress);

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
        errs.push(
          pick(`「${f?.name || '文件'}」是空文件（0 B），已跳过`, `"${f?.name || 'File'}" is empty (0 B) and was skipped`),
        );
        continue;
      }
      if (f.size > MAX_UPLOAD_FILE_BYTES) {
        errs.push(
          pick(`「${f.name}」超过 25 MiB 上限，无法直传`, `"${f.name}" exceeds the 25 MiB limit`),
        );
        continue;
      }

      setUploadProgress({
        index: i + 1,
        total: files.length,
        fileName: f.name,
        pct: 1,
        chunked: f.size > 4 * 1024 * 1024,
      });

      const res = await onUploadFile(path, f, (pct, chunked) => {
        setUploadProgress({
          index: i + 1,
          total: files.length,
          fileName: f.name,
          pct,
          chunked,
        });
      });

      if (res.ok && res.savedPath && res.savedName) {
        const ext = normalizeFileExt(res.savedName);
        succeeded.push({
          savedName: res.savedName,
          savedPath: res.savedPath,
          renamed: Boolean(res.renamed),
          ext: ext || undefined,
          size: res.size ?? f.size,
          isImage: isLocalImageExt(res.savedName),
        });
      } else {
        errs.push(
          res.error
            ? `${f.name}: ${res.error}`
            : pick(`「${f.name}」上传失败`, `Failed to upload "${f.name}"`),
        );
      }
    }

    setUploadProgress(null);
    if (errs.length > 0) {
      setUploadErrors(errs);
    }
    if (succeeded.length > 0) {
      setUploadSuccess(succeeded);
      const nextHighlights = new Set(succeeded.map((item) => item.savedPath));
      setRecentSavedPaths(nextHighlights);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setRecentSavedPaths(new Set());
      }, 3000);
      onNavigate(path, isSimple ? false : showHidden);
    }
  };

  const hasDraggedFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleDragEnter = (e: DragEvent) => {
    if (!canUploadHere || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (e: DragEvent) => {
    if (!canUploadHere || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragOver(false);
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (!canUploadHere) return;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      void handleUploadFiles(files);
    }
  };

  const shortcutLabel = (s: LocalFSShortcut) => {
    switch (s.kind) {
      case 'workspace':
        if (isSimple || isGitRepo === false) {
          return pick(`工作区 · ${s.label}`, `Workspace · ${s.label}`);
        }
        return pick(`项目 · ${s.label}`, `Repo · ${s.label}`);
      case 'desktop':
        return pick('桌面', 'Desktop');
      case 'downloads':
        return pick('下载', 'Downloads');
      case 'pictures':
        return pick('图片', 'Pictures');
      case 'documents':
        return pick('文稿', 'Documents');
      default:
        return pick('主目录', 'Home');
    }
  };

  const effectiveShowHidden = isSimple ? false : showHidden;
  const totalVisible = filteredDirs.length + filteredFiles.length + filteredImages.length;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[70] bg-black/28 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            data-testid="workspace-files-drawer"
            className="absolute top-2 right-2 bottom-2 flex w-[min(560px,calc(100%-16px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/6 sm:top-3 sm:right-3 sm:bottom-3 sm:w-[min(560px,calc(100%-24px))] sm:rounded-[28px] dark:ring-white/10"
          >
            {/* Drag & Drop Frost Overlay */}
            <AnimatePresence>
              {dragOver && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  data-testid="workspace-files-dropzone-overlay"
                  className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--surface-solid)]/92 px-6 text-center shadow-lg backdrop-blur-md"
                >
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    <CloudUpload size={24} />
                  </span>
                  <div className="mt-3 text-sm font-bold text-[var(--ink)]">
                    {pick(`松手上传到「${currentDirLabel}」`, `Drop to upload into "${currentDirLabel}"`)}
                  </div>
                  <div className="mt-1 text-xs text-[var(--ink-2)]">
                    {pick(
                      '单文件最大 25 MiB · 直传本机，云端不落盘',
                      'Up to 25 MiB per file · Direct to your computer, zero cloud storage',
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Hidden file input for multi-file upload */}
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="workspace-files-upload-input"
              onChange={(e) => {
                const files = e.target.files;
                if (files && files.length > 0) {
                  void handleUploadFiles(files);
                }
                e.target.value = '';
              }}
            />

            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-3.5 py-3.5 sm:px-5 sm:py-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-xs">
                    <FolderOpen size={16} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[16px] font-bold tracking-tight">
                      {pick('工作区文件', 'Workspace Files')}
                    </h2>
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
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {onUploadFile && (
                  <button
                    type="button"
                    data-testid="workspace-files-upload-btn"
                    disabled={!canUploadHere}
                    onClick={() => uploadInputRef.current?.click()}
                    title={
                      !hostOnline
                        ? pick('主机离线，暂时无法上传', 'Host is offline')
                        : pick('上传文件到当前目录（最大 25 MiB）', 'Upload files to this folder (up to 25 MiB)')
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 disabled:opacity-40"
                  >
                    <Upload size={13} />
                    <span>{pick('上传文件', 'Upload')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  aria-label={pick('关闭', 'Close')}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Shortcuts & Path / Breadcrumb Bar */}
            <div className="space-y-2.5 border-b border-[var(--sep)] bg-[var(--fill-2)]/45 px-3.5 py-3 sm:px-5">
              {visibleShortcuts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {visibleShortcuts.map((s) => {
                    const active = path === s.path;
                    return (
                      <button
                        key={s.path}
                        type="button"
                        data-shortcut-kind={s.kind}
                        onClick={() => onNavigate(s.path, effectiveShowHidden)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                          active
                            ? 'bg-[var(--accent)] text-white shadow-xs'
                            : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 hover:text-[var(--ink)] dark:ring-white/10'
                        }`}
                      >
                        {s.kind === 'home' ? <Home size={11} /> : <Folder size={11} />}
                        <span>{shortcutLabel(s)}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {isSimple ? (
                /* Simple Mode: Relative Breadcrumbs (zero raw absolute paths) */
                <div className="flex items-center gap-1.5" data-testid="simple-breadcrumbs-bar">
                  <button
                    type="button"
                    disabled={!simpleBreadcrumbs.canGoUp || !parentPath || loading}
                    onClick={() => parentPath && onNavigate(parentPath, false)}
                    title={pick('返回上级目录', 'Up one level')}
                    aria-label={pick('返回上级目录', 'Up one level')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-35 dark:ring-white/10"
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <nav
                    aria-label={pick('当前目录位置', 'Current folder location')}
                    className="flex h-9 min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-xl bg-[var(--surface-solid)] px-3 text-xs ring-1 ring-black/6 dark:ring-white/10"
                  >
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
                              <span className="max-w-[160px] truncate font-semibold text-[var(--ink)]">
                                {item.label}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onNavigate(item.path, false)}
                                className="max-w-[120px] truncate font-medium text-[var(--ink-2)] transition hover:text-[var(--accent)]"
                              >
                                {item.label}
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </nav>
                  <button
                    type="button"
                    onClick={() => onNavigate(path || workspacePath, false)}
                    title={pick('刷新目录', 'Refresh')}
                    aria-label={pick('刷新目录', 'Refresh')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:ring-white/10"
                  >
                    <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
                  </button>
                </div>
              ) : (
                /* Geek Mode: Full Absolute Path Input */
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onNavigate(pathInput.trim() || workspacePath, showHidden);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <button
                    type="button"
                    disabled={!parentPath || loading}
                    onClick={() => parentPath && onNavigate(parentPath, showHidden)}
                    title={pick('返回上级目录', 'Up one level')}
                    aria-label={pick('返回上级目录', 'Up one level')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-35 dark:ring-white/10"
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <input
                    type="text"
                    data-testid="geek-path-input"
                    value={pathInput}
                    onChange={(e) => setPathInput(e.target.value)}
                    placeholder={pick('输入电脑任意目录路径，回车跳转…', 'Paste any Mac/Linux folder path and press Enter…')}
                    className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                  />
                  <button
                    type="button"
                    onClick={() => onNavigate(path || workspacePath, showHidden)}
                    title={pick('刷新目录', 'Refresh')}
                    aria-label={pick('刷新目录', 'Refresh')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:ring-white/10"
                  >
                    <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
                  </button>
                </form>
              )}

              {/* Search + 3-Category Segmented Filter + (Geek Only) Hidden Toggle */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={pick('按文件名筛选当前目录…', 'Filter files in this folder…')}
                    className="h-8 w-full rounded-xl bg-[var(--surface-solid)] pr-7 pl-8 text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)]/40 dark:ring-white/8"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label={pick('清空筛选', 'Clear filter')}
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-3)] hover:text-[var(--ink)]"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 sm:justify-end">
                  <div
                    role="tablist"
                    aria-label={pick('文件类型筛选', 'Filter by file type')}
                    data-testid="files-filter-bar"
                    className="inline-flex items-center rounded-xl bg-[var(--fill)] p-0.5"
                  >
                    {(
                      [
                        { id: 'all', label: pick('全部', 'All') },
                        { id: 'docs', label: pick('文档与表格', 'Docs & Sheets') },
                        { id: 'images', label: pick('图片', 'Images') },
                      ] as const
                    ).map((tab) => {
                      const active = filterMode === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-filter-mode={tab.id}
                          onClick={() => setFilterMode(tab.id)}
                          className={`h-7 rounded-lg px-2.5 text-[11px] whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                            active
                              ? 'bg-[var(--surface-solid)] font-semibold text-[var(--ink)] shadow-xs'
                              : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  {!isSimple && (
                    <button
                      type="button"
                      data-testid="geek-hidden-toggle"
                      onClick={() => {
                        const next = !showHidden;
                        setShowHidden(next);
                        onNavigate(path || workspacePath, next);
                      }}
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                        showHidden
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8'
                      }`}
                    >
                      {showHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                      <span>{pick('隐藏目录', 'Hidden')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Main Content */}
            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4 sm:px-5">
              {/* Upload Progress Banner */}
              {uploadProgress && (
                <div
                  data-testid="upload-progress-banner"
                  className="mb-3 rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/45 px-3.5 py-3"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink)]">
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" />
                      <span className="truncate">
                        {uploadProgress.total > 1
                          ? pick(
                              `正在上传（${uploadProgress.index}/${uploadProgress.total}）：${uploadProgress.fileName} · ${uploadProgress.pct}%`,
                              `Uploading (${uploadProgress.index}/${uploadProgress.total}): ${uploadProgress.fileName} · ${uploadProgress.pct}%`,
                            )
                          : pick(
                              `正在上传「${uploadProgress.fileName}」… ${uploadProgress.pct}%`,
                              `Uploading "${uploadProgress.fileName}"… ${uploadProgress.pct}%`,
                            )}
                      </span>
                    </span>
                    {uploadProgress.chunked && (
                      <span className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                        {pick('分片直传中', 'Streaming chunks')}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                      style={{ width: `${Math.max(4, Math.min(100, uploadProgress.pct))}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Upload Success Banner */}
              {uploadSuccess && uploadSuccess.length > 0 && (
                <div
                  data-testid="upload-success-banner"
                  className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2 text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                        {uploadSuccess.length === 1 && uploadSuccess[0].renamed && (
                          <span className="inline-flex shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                            {pick('已重命名', 'Renamed')}
                          </span>
                        )}
                        <span className="break-all">
                          {uploadSuccess.length === 1
                            ? uploadSuccess[0].renamed
                              ? pick(
                                  `目录已有同名文件，已自动保存为「${uploadSuccess[0].savedName}」`,
                                  `File existed; saved as "${uploadSuccess[0].savedName}"`,
                                )
                              : pick(
                                  `已上传「${uploadSuccess[0].savedName}」`,
                                  `Uploaded "${uploadSuccess[0].savedName}"`,
                                )
                            : pick(
                                `已上传 ${uploadSuccess.length} 个文件`,
                                `Uploaded ${uploadSuccess.length} files`,
                              )}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {onCiteFile && (
                      <button
                        type="button"
                        data-testid="upload-success-cite-btn"
                        disabled={!canCite}
                        title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                        onClick={() =>
                          onCiteFile(
                            uploadSuccess.map((u) => ({
                              path: u.savedPath,
                              name: u.savedName,
                              ext: u.ext,
                              size: u.size,
                              isImage: u.isImage,
                            })),
                          )
                        }
                        className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-600 px-2.5 text-[11px] font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-45"
                      >
                        <MessageSquarePlus size={12} />
                        <span>{pick('引用到对话', 'Cite in chat')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setUploadSuccess(null)}
                      aria-label={pick('关闭提示', 'Dismiss')}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              )}

              {/* Upload Errors Banner */}
              {uploadErrors.length > 0 && (
                <div
                  data-testid="upload-error-banner"
                  className="mb-3 flex items-start justify-between gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <AlertCircle size={15} className="mt-0.5 shrink-0" />
                    <div className="min-w-0 space-y-1 font-medium">
                      {uploadErrors.map((msg, idx) => (
                        <div key={idx} className="break-words">
                          {msg}
                        </div>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUploadErrors([])}
                    aria-label={pick('关闭错误提示', 'Dismiss errors')}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-red-500/15"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Directory Read Error */}
              {error && (
                <div className="mb-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {loading && entries.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-xs text-[var(--ink-2)]">
                  <Loader2 size={24} className="animate-spin text-[var(--accent)]" />
                  <span className="mt-2.5">{pick('正在读取电脑目录…', 'Reading local directory…')}</span>
                </div>
              ) : !error && entries.length === 0 ? (
                /* Truly Empty Directory State */
                <div
                  data-testid="workspace-files-empty-folder"
                  className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/35 px-5 py-12 text-center"
                >
                  <FolderUp size={30} className="mx-auto text-[var(--ink-3)] opacity-75" />
                  <p className="mt-3 text-sm font-semibold text-[var(--ink)]">
                    {pick('这个文件夹里还没有文件', 'This folder is empty')}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ink-2)]">
                    {pick(
                      '把文件拖到这里，或点击下方按钮直接上传到本机目录。',
                      'Drop files here or upload directly to this local folder.',
                    )}
                  </p>
                  {onUploadFile && (
                    <button
                      type="button"
                      disabled={!canUploadHere}
                      onClick={() => uploadInputRef.current?.click()}
                      className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 disabled:opacity-40"
                    >
                      <Upload size={13} />
                      <span>{pick('上传文件', 'Upload files')}</span>
                    </button>
                  )}
                </div>
              ) : !error && totalVisible === 0 ? (
                /* Empty Filter / Search State */
                <div
                  data-testid="workspace-files-empty-filter"
                  className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/35 px-5 py-12 text-center"
                >
                  <Search size={26} className="mx-auto text-[var(--ink-3)] opacity-75" />
                  <p className="mt-3 text-sm font-semibold text-[var(--ink)]">
                    {pick('没有找到匹配的文件', 'No matching files')}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ink-2)]">
                    {pick(
                      '可以换个关键词，或切回「全部」查看当前目录。',
                      'Try another keyword or switch back to All.',
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setFilterMode('all');
                    }}
                    className="mt-4 inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
                  >
                    {pick('重置筛选', 'Reset filters')}
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* 1. Subfolders */}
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
                            onClick={() => {
                              setQuery('');
                              onNavigate(dir.path, effectiveShowHidden);
                            }}
                            className="group flex items-center gap-2.5 rounded-2xl bg-[var(--fill-2)]/75 px-3 py-2.5 text-left transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] active:scale-[0.98]"
                          >
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 transition group-hover:scale-105 dark:text-sky-400">
                              <Folder size={16} className="fill-sky-500/20" />
                            </span>
                            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">
                              {dir.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 2. Documents & Files */}
                  {filteredFiles.length > 0 && (
                    <div>
                      <div className="mb-2 text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
                        {pick(`文档与文件 (${filteredFiles.length})`, `Files (${filteredFiles.length})`)}
                      </div>
                      <div className="space-y-1.5">
                        {filteredFiles.map((f) => {
                          const visualKind = getFileVisualKind(f.ext || f.name);
                          const { boxClass, badgeClass, Icon } = getFileVisualStyle(visualKind);
                          const extLabel = (f.ext || normalizeFileExt(f.name)).toUpperCase();
                          const isRecent = recentSavedPaths.has(f.path);
                          return (
                            <div
                              key={f.path}
                              data-testid="workspace-file-row"
                              data-file-name={f.name}
                              className={`group flex items-center gap-2 rounded-2xl bg-[var(--fill-2)]/70 px-3 py-2 transition hover:bg-[var(--fill)] ${
                                isRecent
                                  ? 'ring-2 ring-emerald-500/60 bg-emerald-500/8'
                                  : 'ring-1 ring-black/4 dark:ring-white/6'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenFile(f.path, {
                                    size: f.size,
                                    modTimeMs: f.modTimeMs,
                                    mimeType: f.mimeType,
                                  })
                                }
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              >
                                <span
                                  className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${boxClass}`}
                                >
                                  <Icon size={15} />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-semibold text-[var(--ink)]">{f.name}</span>
                                    {extLabel && (
                                      <span
                                        className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${badgeClass}`}
                                      >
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
                                  title={
                                    canCite
                                      ? pick('引用到对话', 'Cite in chat')
                                      : pick('请先选择一个对话', 'Select a conversation first')
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onCiteFile({
                                      path: f.path,
                                      name: f.name,
                                      ext: f.ext || normalizeFileExt(f.name) || undefined,
                                      size: f.size,
                                      isImage: false,
                                    });
                                  }}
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

                  {/* 3. Image Gallery (only rendered when non-empty) */}
                  {filteredImages.length > 0 && (
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
                          {pick(`图片 (${filteredImages.length})`, `Images (${filteredImages.length})`)}
                        </span>
                        <span className="text-[11px] text-[var(--ink-3)]">
                          {pick('点击任意图片高清大图预览', 'Click any image for HD preview')}
                        </span>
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
                                isRecent
                                  ? 'ring-2 ring-emerald-500/60'
                                  : 'ring-1 ring-black/5 hover:ring-[var(--accent)]/50 dark:ring-white/8'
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
                                    <span className="text-[11px] font-semibold text-[var(--accent)]">
                                      {pick('本机实时直读中…', 'Streaming live…')}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--surface-solid)] text-sky-500 shadow-xs ring-1 ring-black/5 transition group-hover:scale-105 group-hover:text-[var(--accent)] dark:ring-white/10">
                                      {loaded ? <Eye size={18} /> : <ImageIcon size={18} />}
                                    </span>
                                    <span className="text-[11px] font-semibold text-[var(--ink-2)] transition group-hover:text-[var(--accent)]">
                                      {loaded
                                        ? pick('点击查看原图', 'Click to view')
                                        : pick('点击实时加载预览', 'Click to stream live')}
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
                                    <div className="truncate text-xs font-semibold text-[var(--ink)]" title={img.name}>
                                      {img.name}
                                    </div>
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
                                      title={
                                        canCite
                                          ? pick('引用到对话', 'Cite in chat')
                                          : pick('请先选择一个对话', 'Select a conversation first')
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onCiteFile({
                                          path: img.path,
                                          name: img.name,
                                          ext: img.ext || normalizeFileExt(img.name) || undefined,
                                          size: img.size,
                                          isImage: true,
                                        });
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
                  )}
                </div>
              )}
            </div>

            {/* Privacy Footer */}
            <div className="flex items-center justify-between border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-3.5 py-2.5 text-[11px] text-[var(--ink-2)] sm:px-5">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} className="shrink-0 text-emerald-500" />
                <span>
                  {pick(
                    '端到端直传本机，云端不保存任何文件内容，关闭后释放内存',
                    'Direct local transfer — zero cloud storage, memory cleared on close',
                  )}
                </span>
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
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
}: {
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
}) {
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
          {/* Floating Top Glass HUD */}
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
                <div
                  data-testid="lightbox-abs-path"
                  className="mt-0.5 truncate font-mono text-[11px] text-white/55"
                  title={path}
                >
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

          {/* Center Image Stage */}
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto py-4">
            {hasPrev && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPath(list[curIdx - 1].path);
                }}
                className="fixed top-1/2 left-4 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white ring-1 ring-white/20 backdrop-blur-xl transition hover:bg-white/25 active:scale-95"
                aria-label="Previous image"
              >
                <ChevronLeft size={22} />
              </button>
            )}
            {hasNext && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPath(list[curIdx + 1].path);
                }}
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

          {/* Bottom Filmstrip Counter */}
          {list.length > 1 && curIdx >= 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mx-auto inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium text-white/85 ring-1 ring-white/15 backdrop-blur-xl"
            >
              <span>
                {curIdx + 1} / {list.length}
              </span>
              <span className="text-white/40">·</span>
              <span className="text-white/65">
                {pick('← → 方向键切换 · +/- 缩放 · Esc 关闭', '← → Navigate · +/- Zoom · Esc Close')}
              </span>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function LocalFilePreviewModal({
  viewer, onClose, uiMode = 'geek', canCite = false, onCiteFile, workspaceRoot, onOpenLocalFile,
}: {
  viewer: LocalFileViewerState;
  onClose: () => void;
  uiMode?: UIMode;
  canCite?: boolean;
  onCiteFile?: (file: ReferencedLocalFile) => void;
  workspaceRoot?: string;
  onOpenLocalFile?: (localPath: string) => void;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [expanded, setExpanded] = useState(false);
  const [tableQuery, setTableQuery] = useState('');

  const extLower = normalizeFileExt(viewer.ext || viewer.name);
  const isPDF = viewer.mimeType === 'application/pdf' || extLower === 'pdf';
  const isVideo =
    viewer.mimeType.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(extLower);
  const isAudio =
    viewer.mimeType.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg'].includes(extLower);
  const isHTML =
    viewer.isText &&
    (extLower === 'html' || extLower === 'htm' || viewer.mimeType.toLowerCase().includes('text/html'));
  const isMarkdown =
    viewer.isText &&
    (extLower === 'md' || extLower === 'markdown' || viewer.mimeType.toLowerCase().includes('markdown'));
  const delimitedKind = viewer.isText ? isDelimitedTextFile(extLower, viewer.mimeType) : null;
  const officeInfo = getOfficeDocInfo(extLower || viewer.name);
  const canRender = Boolean(viewer.textContent) && (isHTML || isMarkdown || Boolean(delimitedKind));

  const parsedTable = useMemo(() => {
    if (!delimitedKind || !viewer.textContent) return null;
    return parseDelimitedText(viewer.textContent, delimitedKind === 'tsv' ? '\t' : ',');
  }, [delimitedKind, viewer.textContent]);

  const filteredTable = useMemo(() => {
    if (!parsedTable) return null;
    return filterDelimitedRows(parsedTable.rows, tableQuery, CSV_PREVIEW_MAX_ROWS);
  }, [parsedTable, tableQuery]);

  useEffect(() => {
    if (!viewer.open) return;
    setViewMode(isHTML || isMarkdown || Boolean(delimitedKind) ? 'preview' : 'source');
    setViewport('desktop');
    setExpanded(isHTML);
    setTableQuery('');
  }, [viewer.open, viewer.path, isHTML, isMarkdown, delimitedKind]);

  useEffect(() => {
    if (!viewer.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewer.open, onClose]);

  const showRendered = canRender && viewMode === 'preview';
  const visualKind = getFileVisualKind(extLower || viewer.name);
  const { boxClass: headerBoxClass, Icon: HeaderIcon } = getFileVisualStyle(visualKind);
  const isRealLocalPath = Boolean(viewer.path && (viewer.path.includes('/') || viewer.path.includes('\\')));

  const handleCiteCurrent = () => {
    if (!onCiteFile || !viewer.path) return;
    onCiteFile({
      path: viewer.path,
      name: viewer.name,
      ext: extLower || undefined,
      size: viewer.size || undefined,
      isImage: isLocalImageExt(viewer.name),
    });
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {viewer.open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          data-testid="local-file-preview-modal"
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 p-2 backdrop-blur-md sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className={`flex flex-col overflow-hidden rounded-[24px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 transition-[width,max-width,height] duration-200 dark:ring-white/10 ${
              expanded
                ? 'h-[92vh] w-[96vw] max-w-[1640px]'
                : 'max-h-[88vh] w-full max-w-[900px]'
            }`}
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-3.5 py-3 sm:px-5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${headerBoxClass}`}>
                  <HeaderIcon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="max-w-[180px] truncate text-sm font-bold sm:max-w-[340px]">{viewer.name}</span>
                    {viewer.size > 0 && (
                      <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
                        {formatBytes(viewer.size)}
                      </span>
                    )}
                    {isSimple && viewer.modTimeMs ? (
                      <span className="hidden shrink-0 text-[11px] text-[var(--ink-3)] sm:inline">
                        {formatDateTime(viewer.modTimeMs)}
                      </span>
                    ) : null}
                  </div>
                  {!isSimple && (
                    <div
                      data-testid="preview-modal-abs-path"
                      className="max-w-[220px] truncate font-mono text-[11px] text-[var(--ink-3)] sm:max-w-[440px]"
                      title={viewer.path}
                    >
                      {viewer.path}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={pick('关闭', 'Close')}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] sm:hidden"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex max-w-full flex-wrap items-center gap-1.5">
                {/* Preview / Source Segmented Toggle for CSV/TSV, HTML & Markdown */}
                {canRender && (
                  <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 dark:ring-white/8">
                    <button
                      type="button"
                      data-testid="preview-mode-rendered"
                      onClick={() => setViewMode('preview')}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                        viewMode === 'preview'
                          ? 'bg-[var(--surface-solid)] text-[var(--accent)] shadow-xs'
                          : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {delimitedKind ? <Table2 size={12} /> : <Eye size={12} />}
                      <span>
                        {delimitedKind ? pick('表格预览', 'Table') : pick('渲染预览', 'Preview')}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="preview-mode-source"
                      onClick={() => setViewMode('source')}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                        viewMode === 'source'
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <Code2 size={12} />
                      <span>{pick('源码', 'Source')}</span>
                    </button>
                  </div>
                )}

                {/* Desktop / Mobile Viewport Toggle for HTML Preview */}
                {showRendered && isHTML && (
                  <div className="hidden items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 sm:inline-flex dark:ring-white/8">
                    <button
                      type="button"
                      onClick={() => setViewport('desktop')}
                      title={pick('桌面宽度', 'Desktop width')}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
                        viewport === 'desktop'
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <Monitor size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewport('mobile')}
                      title={pick('手机宽度 (390px)', 'Mobile width (390px)')}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
                        viewport === 'mobile'
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <Smartphone size={13} />
                    </button>
                  </div>
                )}

                {/* Expand / Restore Toggle */}
                {(isHTML || isPDF || viewer.isText) && (
                  <button
                    type="button"
                    onClick={() => setExpanded((v) => !v)}
                    title={expanded ? pick('还原窗口', 'Restore size') : pick('展开全屏', 'Expand view')}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                  >
                    {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>
                )}

                {viewer.isText && viewer.textContent && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(viewer.textContent).catch(() => {});
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold hover:bg-[var(--fill-strong)]"
                  >
                    {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                    <span className="hidden sm:inline">{copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
                  </button>
                )}

                {onCiteFile && isRealLocalPath && (
                  <button
                    type="button"
                    data-testid="preview-modal-cite-btn"
                    disabled={!canCite}
                    title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                    onClick={handleCiteCurrent}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-emerald-500/12 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/20 disabled:opacity-45 dark:bg-emerald-500/18 dark:text-emerald-300"
                  >
                    <MessageSquarePlus size={12} />
                    <span className="hidden sm:inline">{pick('引用到对话', 'Cite in chat')}</span>
                    <span className="sm:hidden">{pick('引用', 'Cite')}</span>
                  </button>
                )}

                {viewer.dataUrl && (
                  <a
                    href={viewer.dataUrl}
                    download={viewer.name}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:brightness-110"
                  >
                    <Download size={12} />
                    <span>{pick('下载', 'Download')}</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  aria-label={pick('关闭', 'Close')}
                  className="hidden h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] sm:inline-flex"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div
              className={`min-h-0 flex-1 overflow-auto ${
                showRendered && isHTML
                  ? 'flex justify-center bg-[var(--fill-2)]/70 p-2.5 sm:p-4'
                  : 'p-4 sm:p-5'
              }`}
            >
              {viewer.error ? (
                <div className="rounded-2xl bg-red-500/10 px-4 py-4 text-center text-xs font-medium text-red-700 dark:text-red-300">
                  {viewer.error}
                </div>
              ) : officeInfo ? (
                /* Office Document Info Card (available immediately, even while binary stream is loading) */
                <div className="flex min-h-[320px] items-center justify-center py-6">
                  <div
                    data-testid="office-doc-info-card"
                    className="w-full max-w-[460px] rounded-3xl border border-[var(--sep)] bg-[var(--fill-2)]/45 p-6 text-center shadow-xs sm:p-7"
                  >
                    <span
                      className={`mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl ${headerBoxClass}`}
                    >
                      <HeaderIcon size={28} />
                    </span>
                    <div className="mt-3">
                      <span
                        className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold ${headerBoxClass}`}
                      >
                        {pick(officeInfo.badgeZh, officeInfo.badgeEn)}
                      </span>
                    </div>
                    <h3 className="mt-3 break-all text-base font-bold text-[var(--ink)]">{viewer.name}</h3>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--ink-3)]">
                      {viewer.size > 0 && <span>{formatBytes(viewer.size)}</span>}
                      {viewer.size > 0 && viewer.modTimeMs ? <span>·</span> : null}
                      {viewer.modTimeMs ? (
                        <span>
                          {pick('修改于', 'Modified')} {formatDateTime(viewer.modTimeMs)}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-4 text-xs leading-relaxed text-[var(--ink-2)]">
                      {pick(
                        '浏览器暂不直接渲染 Office 原生排版。你可以将此文件引用到当前对话，让 Agent 直接在电脑上读取分析，或下载到本地软件打开。',
                        'Native Office layouts are not rendered in the browser yet. Cite this file in chat for the Agent to analyze locally, or download it to open on your device.',
                      )}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                      {onCiteFile && isRealLocalPath && (
                        <button
                          type="button"
                          data-testid="office-card-cite-btn"
                          disabled={!canCite}
                          onClick={handleCiteCurrent}
                          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45"
                        >
                          <MessageSquarePlus size={14} />
                          <span>{pick('引用到对话让 Agent 分析', 'Cite in chat for Agent analysis')}</span>
                        </button>
                      )}
                      {viewer.loading ? (
                        <span
                          data-testid="office-card-download-loading"
                          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-xs font-semibold text-[var(--ink-2)]"
                        >
                          <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
                          <span>
                            {typeof viewer.progress === 'number' && viewer.progress > 0
                              ? pick(`准备下载… ${viewer.progress}%`, `Preparing download… ${viewer.progress}%`)
                              : pick('准备下载…', 'Preparing download…')}
                          </span>
                        </span>
                      ) : viewer.dataUrl ? (
                        <a
                          href={viewer.dataUrl}
                          download={viewer.name}
                          data-testid="office-card-download-btn"
                          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)]"
                        >
                          <Download size={14} />
                          <span>{pick('下载到本地', 'Download file')}</span>
                        </a>
                      ) : null}
                    </div>
                    {onCiteFile && isRealLocalPath && !canCite && (
                      <p className="mt-2.5 text-[11px] text-[var(--ink-3)]">
                        {pick('请先选择一个对话后再引用', 'Select a conversation first to cite this file')}
                      </p>
                    )}
                  </div>
                </div>
              ) : viewer.loading ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <Loader2 size={26} className="animate-spin text-[var(--accent)]" />
                  <div className="text-sm font-semibold">
                    {typeof viewer.progress === 'number' && viewer.progress > 0
                      ? pick(
                          `正在从本机分片直读文件… ${viewer.progress}%`,
                          `Streaming chunks live from your machine… ${viewer.progress}%`,
                        )
                      : pick('正在从本机实时加密直读文件…', 'Streaming file live from your machine…')}
                  </div>
                  {typeof viewer.progress === 'number' && viewer.progress > 0 && (
                    <div className="h-1.5 w-56 overflow-hidden rounded-full bg-[var(--fill)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                        style={{ width: `${Math.min(100, viewer.progress)}%` }}
                      />
                    </div>
                  )}
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck size={12} />
                    {pick('云端 0 存储 · 关闭即释放内存', 'Zero cloud storage · freed on close')}
                  </div>
                </div>
              ) : isVideo && viewer.dataUrl ? (
                <div className="flex flex-col items-center justify-center gap-3">
                  <video
                    src={viewer.dataUrl}
                    controls
                    playsInline
                    className="max-h-[72vh] w-full rounded-2xl bg-black shadow-lg"
                  />
                </div>
              ) : isAudio && viewer.dataUrl ? (
                <div className="flex flex-col items-center justify-center gap-4 py-12">
                  <audio src={viewer.dataUrl} controls className="w-full max-w-[480px]" />
                </div>
              ) : showRendered && delimitedKind && parsedTable && filteredTable ? (
                /* CSV / TSV Table Preview */
                <div className="space-y-3" data-testid="csv-table-preview">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative min-w-0 flex-1 sm:max-w-[340px]">
                      <Search
                        size={13}
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]"
                      />
                      <input
                        type="text"
                        data-testid="csv-search-input"
                        value={tableQuery}
                        onChange={(e) => setTableQuery(e.target.value)}
                        placeholder={pick('搜索表格内容…', 'Search rows…')}
                        className="h-8.5 w-full rounded-xl bg-[var(--fill-2)] pr-7 pl-8 text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                      />
                      {tableQuery && (
                        <button
                          type="button"
                          onClick={() => setTableQuery('')}
                          aria-label={pick('清空搜索', 'Clear search')}
                          className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-3)] hover:text-[var(--ink)]"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                    <div
                      data-testid="csv-stats-badge"
                      className="shrink-0 text-xs font-medium text-[var(--ink-2)] tabular-nums"
                    >
                      {tableQuery.trim()
                        ? pick(
                            `命中 ${filteredTable.matchedCount.toLocaleString()} / ${parsedTable.totalRows.toLocaleString()} 行 · ${parsedTable.columnCount} 列`,
                            `${filteredTable.matchedCount.toLocaleString()} of ${parsedTable.totalRows.toLocaleString()} rows · ${parsedTable.columnCount} cols`,
                          )
                        : pick(
                            `共 ${parsedTable.totalRows.toLocaleString()} 行 · ${parsedTable.columnCount} 列`,
                            `${parsedTable.totalRows.toLocaleString()} rows · ${parsedTable.columnCount} cols`,
                          )}
                    </div>
                  </div>

                  {filteredTable.truncated && (
                    <div
                      data-testid="csv-truncation-banner"
                      className="flex items-start gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:bg-amber-500/14 dark:text-amber-300"
                    >
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                      <span>
                        {pick(
                          `表格数据较多，当前展示前 ${CSV_PREVIEW_MAX_ROWS} 行（共 ${filteredTable.matchedCount.toLocaleString()} 行）。可下载完整文件，或引用到对话让 Agent 分析全部数据。`,
                          `Showing the first ${CSV_PREVIEW_MAX_ROWS} of ${filteredTable.matchedCount.toLocaleString()} rows. Download the full file or cite it in chat for Agent analysis.`,
                        )}
                      </span>
                    </div>
                  )}

                  {parsedTable.headers.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[var(--sep)] py-12 text-center text-xs text-[var(--ink-2)]">
                      {pick('表格内容为空', 'Table is empty')}
                    </div>
                  ) : filteredTable.visibleRows.length === 0 && tableQuery.trim() ? (
                    <div className="rounded-2xl border border-dashed border-[var(--sep)] py-12 text-center">
                      <p className="text-xs font-medium text-[var(--ink-2)]">
                        {pick('没有匹配的数据行', 'No matching rows')}
                      </p>
                      <button
                        type="button"
                        onClick={() => setTableQuery('')}
                        className="mt-3 inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
                      >
                        {pick('清空搜索', 'Clear search')}
                      </button>
                    </div>
                  ) : (
                    <div className="max-h-[58vh] overflow-auto rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="sticky top-0 z-10 bg-[#f1f2f5] text-[#14161f] dark:bg-[#27272a] dark:text-[#f5f5f7]">
                          <tr>
                            <th className="w-11 border-b border-[var(--sep)] px-2.5 py-2 font-mono text-[11px] font-semibold text-[var(--ink-3)]">
                              #
                            </th>
                            {parsedTable.headers.map((h, ci) => (
                              <th
                                key={ci}
                                className="max-w-[260px] border-b border-l border-[var(--sep)] px-3 py-2 font-semibold whitespace-nowrap"
                              >
                                {h || `Col ${ci + 1}`}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sep)]/70">
                          {filteredTable.visibleRows.map((row, ri) => (
                            <tr key={ri} className="transition hover:bg-[var(--fill-2)]/65">
                              <td className="px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                                {ri + 1}
                              </td>
                              {row.map((cell, ci) => (
                                <td
                                  key={ci}
                                  className="max-w-[300px] border-l border-[var(--sep)]/60 px-3 py-1.5 align-top whitespace-pre-wrap break-words text-[var(--ink)]"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : showRendered && isHTML ? (
                <iframe
                  key={`${viewer.path}-${viewport}`}
                  sandbox="allow-scripts allow-forms"
                  srcDoc={viewer.textContent}
                  title={viewer.name}
                  className={`rounded-2xl border border-[var(--sep)] bg-white shadow-lg transition-[width] duration-200 ${
                    viewport === 'mobile'
                      ? 'h-full min-h-[68vh] w-[390px] max-w-full'
                      : 'h-full min-h-[72vh] w-full'
                  }`}
                />
              ) : showRendered && isMarkdown ? (
                <DocumentPreviewFrame content={viewer.textContent} currentFilePath={viewer.path} workspaceRoot={workspaceRoot} onOpenLocalFile={onOpenLocalFile} wide={expanded} onWideChange={setExpanded} />
              ) : viewer.isText ? (
                <pre
                  data-testid="file-source-pre"
                  className="overflow-x-auto rounded-2xl bg-[#12141c] p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100"
                >
                  <code>{viewer.textContent}</code>
                </pre>
              ) : isPDF && viewer.dataUrl ? (
                <iframe
                  src={viewer.dataUrl}
                  title={viewer.name}
                  className="h-[72vh] w-full rounded-2xl border border-[var(--sep)] bg-white"
                />
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                  <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    <FileText size={26} />
                  </span>
                  <div className="text-sm font-bold">{viewer.name}</div>
                  <p className="text-xs text-[var(--ink-2)]">
                    {pick(
                      '该文件已从你的电脑实时读取完毕，点击下方按钮保存到当前设备。',
                      'Streamed live from your machine — tap below to save to this device.',
                    )}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {onCiteFile && isRealLocalPath && (
                      <button
                        type="button"
                        disabled={!canCite}
                        onClick={handleCiteCurrent}
                        className="inline-flex h-10 items-center gap-1.5 rounded-full bg-emerald-600 px-5 text-xs font-semibold text-white shadow-sm disabled:opacity-45"
                      >
                        <MessageSquarePlus size={14} />
                        <span>{pick('引用到对话', 'Cite in chat')}</span>
                      </button>
                    )}
                    {viewer.dataUrl && (
                      <a
                        href={viewer.dataUrl}
                        download={viewer.name}
                        className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-xs font-semibold text-white shadow-sm"
                      >
                        <Download size={14} /> {pick('保存到本地', 'Save File')}
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="shrink-0 text-emerald-500" />
              <span>
                {showRendered && isHTML
                  ? pick(
                      '安全沙箱隔离渲染（禁止访问工作台 Cookie 与本地凭证）· 云端 0 存储',
                      'Rendered inside isolated sandbox (no access to cookies or local credentials) · Zero cloud storage',
                    )
                  : pick(
                      '仅按需读取非敏感文件，已自动拦截 .env / .ssh / 私钥等凭证路径',
                      'On-demand read only — .env, .ssh, and private keys are blocked automatically',
                    )}
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
