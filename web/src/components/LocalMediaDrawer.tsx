import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Folder,
  Globe,
  HardDrive,
  Home,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { MarkdownBody } from '@/components/MarkdownBody';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { LocalFSEntry, LocalFSShortcut, LocalFileViewerState, LocalImageCacheItem } from '@/stores/useWorkspaceStore';

function formatBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRelTime(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const diff = Date.now() - ms;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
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
  onOpenFile: (filePath: string) => void;
}) {
  const { pick } = useT();
  const [pathInput, setPathInput] = useState(path);
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'images'>('all');

  useEffect(() => {
    setPathInput(path);
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filteredDirs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => e.isDir && (!q || e.name.toLowerCase().includes(q)));
  }, [entries, query]);

  const filteredImages = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => e.isImage && (!q || e.name.toLowerCase().includes(q)));
  }, [entries, query]);

  const filteredOtherFiles = useMemo(() => {
    if (filterMode === 'images') return [];
    const q = query.trim().toLowerCase();
    return entries.filter((e) => !e.isDir && !e.isImage && (!q || e.name.toLowerCase().includes(q)));
  }, [entries, query, filterMode]);

  const galleryList = useMemo(
    () => filteredImages.map((img) => ({ path: img.path, name: img.name, size: img.size })),
    [filteredImages],
  );

  // Zero auto-prefetch: never pull images in the background so browsing stays instant
  // and makes our "zero cloud storage, live on-demand load only" guarantee tangible.

  const shortcutLabel = (s: LocalFSShortcut) => {
    switch (s.kind) {
      case 'workspace':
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
            className="absolute top-3 right-3 bottom-3 flex w-[min(540px,calc(100%-24px))] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/6 dark:ring-white/10"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-xs">
                    <ImageIcon size={16} />
                  </span>
                  <div>
                    <h2 className="text-[16px] font-bold tracking-tight">
                      {pick('本机文件与图片', 'Local Files & Images')}
                    </h2>
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
                      <HardDrive size={11} className="text-emerald-500" />
                      <span>{hostName}</span>
                      <span>·</span>
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">
                        {pick('云端 0 存储 · 按需直传', 'Zero Cloud Storage · Live Stream')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            {/* Shortcuts & Path Bar */}
            <div className="space-y-2.5 border-b border-[var(--sep)] bg-[var(--fill-2)]/45 px-5 py-3">
              {shortcuts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {shortcuts.map((s) => {
                    const active = path === s.path;
                    return (
                      <button
                        key={s.path}
                        type="button"
                        onClick={() => onNavigate(s.path, showHidden)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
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
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] disabled:opacity-35 dark:ring-white/10"
                >
                  <ArrowLeft size={15} />
                </button>
                <input
                  type="text"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  placeholder={pick('输入电脑任意目录路径，回车跳转…', 'Paste any Mac/Linux folder path and press Enter…')}
                  className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                />
                <button
                  type="button"
                  onClick={() => onNavigate(path || workspacePath, showHidden)}
                  title={pick('刷新目录', 'Refresh')}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] dark:ring-white/10"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
                </button>
              </form>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={pick('按文件名筛选当前目录…', 'Filter files in this folder…')}
                    className="h-8 w-full rounded-xl bg-[var(--surface-solid)] pr-3 pl-8 text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)]/40 dark:ring-white/8"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setFilterMode((m) => (m === 'all' ? 'images' : 'all'))}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition ${
                    filterMode === 'images'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8'
                  }`}
                >
                  <ImageIcon size={12} />
                  {filterMode === 'images' ? pick('仅图片', 'Images') : pick('全部', 'All')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !showHidden;
                    setShowHidden(next);
                    onNavigate(path || workspacePath, next);
                  }}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition ${
                    showHidden
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8'
                  }`}
                >
                  {showHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                  {pick('隐藏目录', 'Hidden')}
                </button>
              </div>
            </div>

            {/* Main Finder-Style Content */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {error && (
                <div className="mb-3 rounded-2xl bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-400">
                  {error}
                </div>
              )}

              {loading && entries.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-xs text-[var(--ink-2)]">
                  <Loader2 size={24} className="animate-spin text-[var(--accent)]" />
                  <span className="mt-2.5">{pick('正在读取电脑目录…', 'Reading local directory…')}</span>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Subfolders */}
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
                              onNavigate(dir.path, showHidden);
                            }}
                            className="group flex items-center gap-2.5 rounded-2xl bg-[var(--fill-2)]/75 px-3 py-2.5 text-left transition hover:bg-[var(--fill)] active:scale-[0.98]"
                          >
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500 transition group-hover:scale-105">
                              <Folder size={16} className="fill-sky-500/20" />
                            </span>
                            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">{dir.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Image Gallery */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
                        {pick(`图片 (${filteredImages.length})`, `Images (${filteredImages.length})`)}
                      </span>
                      {filteredImages.length > 0 && (
                        <span className="text-[11px] text-[var(--ink-3)]">
                          {pick('点击任意图片高清大图预览', 'Click any image for HD preview')}
                        </span>
                      )}
                    </div>

                    {filteredImages.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-[var(--sep)] py-10 text-center">
                        <ImageIcon size={28} className="mx-auto text-[var(--ink-3)] opacity-60" />
                        <p className="mt-2 text-xs font-medium text-[var(--ink-2)]">
                          {pick('当前目录没有图片文件', 'No image files in this folder')}
                        </p>
                        <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                          {pick('可点上方「桌面 / 下载」或进入子文件夹查看', 'Switch to Desktop, Downloads, or open a subfolder above')}
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        {filteredImages.map((img) => {
                          const loaded = Boolean(imageCache[img.path]?.dataUrl);
                          const isBusy = Boolean(imageLoading[img.path]);
                          return (
                            <motion.button
                              key={img.path}
                              type="button"
                              whileHover={{ y: -2 }}
                              whileTap={{ scale: 0.98 }}
                              onClick={() => onOpenImage(img.path, galleryList)}
                              className="group flex flex-col overflow-hidden rounded-2xl bg-[var(--fill-2)]/70 text-left ring-1 ring-black/5 transition hover:ring-[var(--accent)]/50 dark:ring-white/8"
                            >
                              <div className="relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 overflow-hidden bg-gradient-to-br from-sky-500/[0.06] via-transparent to-indigo-500/[0.06] px-3 text-center">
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
                                <span className="absolute bottom-1.5 left-2 inline-flex items-center gap-1 text-[9.5px] font-medium text-emerald-600/90 dark:text-emerald-400/90">
                                  <ShieldCheck size={10} />
                                  {pick('云端 0 存储', '0 Cloud Store')}
                                </span>
                              </div>
                              <div className="border-t border-[var(--sep)]/60 bg-[var(--surface-solid)]/70 px-3 py-2">
                                <div className="truncate text-xs font-semibold text-[var(--ink)]" title={img.name}>
                                  {img.name}
                                </div>
                                <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-[var(--ink-3)]">
                                  <span>{formatBytes(img.size)}</span>
                                  <span>{formatRelTime(img.modTimeMs)}</span>
                                </div>
                              </div>
                            </motion.button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {/* Other Local Files (click-to-stream preview / download) */}
                  {filteredOtherFiles.length > 0 && (
                    <div>
                      <div className="mb-2 text-[11px] font-bold tracking-wide text-[var(--ink-3)] uppercase">
                        {pick(`文件 (${filteredOtherFiles.length})`, `Files (${filteredOtherFiles.length})`)}
                      </div>
                      <div className="space-y-1.5">
                        {filteredOtherFiles.map((f) => (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => onOpenFile(f.path)}
                            className="group flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)]/70 px-3 py-2 text-left transition hover:bg-[var(--fill)] active:scale-[0.99]"
                          >
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--accent)] ring-1 ring-black/5 dark:ring-white/10">
                              <FileText size={15} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold text-[var(--ink)]">{f.name}</div>
                              <div className="text-[10.5px] text-[var(--ink-3)]">
                                {formatBytes(f.size)} · {formatRelTime(f.modTimeMs)}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ink-2)] group-hover:text-[var(--accent)]">
                              {pick('实时查看', 'View')}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Privacy Footer */}
            <div className="flex items-center justify-between border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-5 py-2.5 text-[11px] text-[var(--ink-2)]">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-emerald-500" />
                {pick('仅按需读取图片，绝不上传云端存储，关闭即释放内存', 'Streamed on demand — zero cloud storage, freed on close')}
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
}: {
  open: boolean;
  path: string;
  list: Array<{ path: string; name: string; size?: number }>;
  error?: string;
  imageCache: Record<string, LocalImageCacheItem>;
  imageLoading: Record<string, boolean>;
  onSelectPath: (nextPath: string) => void;
  onClose: () => void;
}) {
  const { pick } = useT();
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
              <div className="mt-0.5 truncate font-mono text-[11px] text-white/55" title={path}>
                {path}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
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
                aria-label="Close"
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
              <span className="text-white/65">{pick('← → 方向键切换 · +/- 缩放 · Esc 关闭', '← → Navigate · +/- Zoom · Esc Close')}</span>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function LocalFilePreviewModal({
  viewer,
  onClose,
}: {
  viewer: LocalFileViewerState;
  onClose: () => void;
}) {
  const { pick } = useT();
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [expanded, setExpanded] = useState(false);

  const extLower = (viewer.ext || viewer.name.split('.').pop() || '').toLowerCase();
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
  const canRender = Boolean(viewer.textContent) && (isHTML || isMarkdown);

  useEffect(() => {
    if (!viewer.open) return;
    setViewMode(isHTML || isMarkdown ? 'preview' : 'source');
    setViewport('desktop');
    setExpanded(isHTML);
  }, [viewer.open, viewer.path, isHTML, isMarkdown]);

  useEffect(() => {
    if (!viewer.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewer.open, onClose]);

  const showRendered = canRender && viewMode === 'preview';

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
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  {isHTML ? <Globe size={17} /> : <FileCode2 size={17} />}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold">{viewer.name}</span>
                    {viewer.size > 0 && (
                      <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
                        {formatBytes(viewer.size)}
                      </span>
                    )}
                  </div>
                  <div className="max-w-[320px] truncate font-mono text-[11px] text-[var(--ink-3)] sm:max-w-[440px]" title={viewer.path}>
                    {viewer.path}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {/* Preview / Source Segmented Toggle for HTML & Markdown */}
                {canRender && (
                  <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 dark:ring-white/8">
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                        viewMode === 'preview'
                          ? 'bg-[var(--surface-solid)] text-[var(--accent)] shadow-xs'
                          : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <Eye size={12} />
                      <span>{pick('渲染预览', 'Preview')}</span>
                    </button>
                    <button
                      type="button"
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
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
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
              {viewer.loading ? (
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
              ) : viewer.error ? (
                <div className="rounded-2xl bg-red-500/10 px-4 py-4 text-center text-xs font-medium text-red-600 dark:text-red-400">
                  {viewer.error}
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
                <div className="mx-auto max-w-[780px] rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-5 shadow-xs sm:p-7">
                  <MarkdownBody text={viewer.textContent} />
                </div>
              ) : viewer.isText ? (
                <pre className="overflow-x-auto rounded-2xl bg-[#12141c] p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100">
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
                    {pick('该文件已从你的电脑实时读取完毕，点击下方按钮保存到当前设备。', 'Streamed live from your machine — tap below to save to this device.')}
                  </p>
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
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="text-emerald-500" />
              {showRendered && isHTML
                ? pick('安全沙箱隔离渲染（禁止访问工作台 Cookie 与本地凭证）· 云端 0 存储', 'Rendered inside isolated sandbox (no access to cookies or local credentials) · Zero cloud storage')
                : pick('仅按需读取非敏感文件，已自动拦截 .env / .ssh / 私钥等凭证路径', 'On-demand read only — .env, .ssh, and private keys are blocked automatically')}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
