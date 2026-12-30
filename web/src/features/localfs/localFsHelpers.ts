import { FileCode2, FileSpreadsheet, FileText, Globe, Presentation } from 'lucide-react';
import {
  getOfficeDocInfo,
  isDelimitedTextFile,
  isDocOrSheetFile,
  normalizeFileExt,
  type FileVisualKind,
} from '@/lib/workspaceFiles';
import type { LocalFSEntry, LocalFSShortcut, LocalFileViewerState } from '@/stores/useWorkspaceStore';

export const HTML_PREVIEW_SANDBOX = 'allow-scripts allow-forms';

export interface UploadedFileSummary {
  savedName: string;
  savedPath: string;
  renamed: boolean;
  ext?: string;
  size?: number;
  isImage?: boolean;
}

export interface UploadProgressState {
  index: number;
  total: number;
  fileName: string;
  pct: number;
  chunked: boolean;
}

export function formatBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelTime(ms: number, pick: (zh: string, en: string) => string): string {
  if (!ms) return '';
  const d = new Date(ms);
  const diff = Date.now() - ms;
  if (diff < 60_000) return pick('刚刚', 'Just now');
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatDateTime(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getFileVisualStyle(kind: FileVisualKind): {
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

export function getShortcutLabel(
  s: LocalFSShortcut,
  isSimple: boolean,
  isGitRepo: boolean | undefined,
  pick: (zh: string, en: string) => string,
): string {
  switch (s.kind) {
    case 'workspace':
      return isSimple || isGitRepo === false
        ? pick(`工作区 · ${s.label}`, `Workspace · ${s.label}`)
        : pick(`项目 · ${s.label}`, `Repo · ${s.label}`);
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
}

export function filterLocalFSEntries(
  entries: LocalFSEntry[],
  query: string,
  filterMode: 'all' | 'docs' | 'images',
): {
  dirs: LocalFSEntry[];
  files: LocalFSEntry[];
  images: LocalFSEntry[];
  galleryList: Array<{ path: string; name: string; size?: number }>;
} {
  const q = query.trim().toLowerCase();
  const dirs = entries.filter((e) => e.isDir && (!q || e.name.toLowerCase().includes(q)));
  const files =
    filterMode === 'images'
      ? []
      : entries.filter((e) => {
          if (e.isDir || e.isImage) return false;
          if (filterMode === 'docs' && !isDocOrSheetFile(e.ext || e.name)) return false;
          return !q || e.name.toLowerCase().includes(q);
        });
  const images =
    filterMode === 'docs'
      ? []
      : entries.filter((e) => e.isImage && (!q || e.name.toLowerCase().includes(q)));
  const galleryList = images.map((img) => ({ path: img.path, name: img.name, size: img.size }));
  return { dirs, files, images, galleryList };
}

export function isRealLocalFilePath(filePath?: string): boolean {
  return Boolean(filePath && (filePath.includes('/') || filePath.includes('\\')));
}

export function classifyPreviewFile(viewer: Pick<LocalFileViewerState, 'ext' | 'name' | 'mimeType' | 'isText' | 'textContent'>) {
  const extLower = normalizeFileExt(viewer.ext || viewer.name);
  const mimeLower = (viewer.mimeType || '').toLowerCase();
  const isPDF = mimeLower === 'application/pdf' || extLower === 'pdf';
  const isVideo = mimeLower.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(extLower);
  const isAudio = mimeLower.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg'].includes(extLower);
  const isHTML = viewer.isText && (extLower === 'html' || extLower === 'htm' || mimeLower.includes('text/html'));
  const isMarkdown = viewer.isText && (extLower === 'md' || extLower === 'markdown' || mimeLower.includes('markdown'));
  const delimitedKind = viewer.isText ? isDelimitedTextFile(extLower, viewer.mimeType) : null;
  const officeInfo = getOfficeDocInfo(extLower || viewer.name);
  const canRender = Boolean(viewer.textContent) && (isHTML || isMarkdown || Boolean(delimitedKind));
  return { extLower, isPDF, isVideo, isAudio, isHTML, isMarkdown, delimitedKind, officeInfo, canRender };
}
