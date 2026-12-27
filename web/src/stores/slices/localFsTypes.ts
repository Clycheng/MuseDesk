import { EMPTY_ARCHIVE_STATS } from '@/lib/constants';
import type { ArchiveStats } from '@/types/musedesk';

export const emptyArchiveStats: ArchiveStats = EMPTY_ARCHIVE_STATS;

export interface LocalFSShortcut {
  label: string;
  path: string;
  kind: string;
}

export interface LocalFSEntry {
  name: string;
  path: string;
  isDir: boolean;
  isImage: boolean;
  ext?: string;
  mimeType?: string;
  size: number;
  modTimeMs: number;
}

export interface LocalImageCacheItem {
  dataUrl: string;
  name: string;
  size: number;
  mimeType: string;
  modTimeMs?: number;
}

export interface LocalFSState {
  loading: boolean;
  path: string;
  parentPath: string;
  isGitRepo?: boolean;
  shortcuts: LocalFSShortcut[];
  entries: LocalFSEntry[];
  error: string;
}

export interface UploadLocalFileResult {
  ok: boolean;
  dirPath?: string;
  savedName?: string;
  savedPath?: string;
  renamed?: boolean;
  size?: number;
  modTimeMs?: number;
  error?: string;
}

export interface LocalImageViewerState {
  open: boolean;
  path: string;
  list: Array<{ path: string; name: string; size?: number }>;
  error: string;
}

export const emptyLocalFS: LocalFSState = {
  loading: false,
  path: '',
  parentPath: '',
  shortcuts: [],
  entries: [],
  error: '',
};

export interface LocalFileViewerState {
  open: boolean;
  loading: boolean;
  progress?: number;
  path: string;
  name: string;
  ext: string;
  mimeType: string;
  size: number;
  modTimeMs?: number;
  isText: boolean;
  textContent: string;
  dataUrl: string;
  error: string;
}

export interface QueuedMessageItem {
  id: string;
  clientMsgId?: string;
  text: string;
  attachmentCount?: number;
  enqueuedAt?: number;
}

export const emptyLocalFileViewer: LocalFileViewerState = {
  open: false,
  loading: false,
  path: '',
  name: '',
  ext: '',
  mimeType: '',
  size: 0,
  isText: false,
  textContent: '',
  dataUrl: '',
  error: '',
};

export const emptyLocalImageViewer: LocalImageViewerState = {
  open: false,
  path: '',
  list: [],
  error: '',
};
