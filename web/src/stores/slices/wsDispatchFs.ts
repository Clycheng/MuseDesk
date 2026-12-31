import {
  base64ToBytes,
  pendingDirectDownloads,
  pendingFileChunks,
  pendingUploads,
} from '@/stores/slices/storeHelpers';
import {
  emptyLocalFileViewer,
  type LocalFSEntry,
  type LocalFSShortcut,
  type LocalImageCacheItem,
  type StoreGet,
  type StoreSet,
  type UploadLocalFileResult,
} from '@/stores/slices/types';
import { handleArchiveAndDocsEnvelope } from '@/stores/slices/wsDispatchArchiveAndDocs';
import type { WsEnvelope } from '@/types/musedesk';

export function handleFsAndArchiveEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (handleArchiveAndDocsEnvelope(env, hostId, b, set, get)) return true;

  if (env.type === 'fs.readFile.chunk') {
    const viewer = get().localFileViewer;
    const p = String(b.path || '');
    const isDirectDl = Boolean(p && pendingDirectDownloads.has(p));
    const isViewerMatch = viewer.open && (!p || viewer.path === p);
    if (!isViewerMatch && !isDirectDl) return true;
    const idx = Number(b.chunkIndex ?? -1);
    const total = Number(b.totalChunks ?? 0);
    const b64 = typeof b.dataBase64 === 'string' ? b.dataBase64 : '';
    if (idx < 0 || total <= 0 || !b64) return true;
    const key = p || viewer.path;
    let entry = pendingFileChunks[key];
    if (!entry || entry.total !== total) {
      entry = {
        chunks: new Array<Uint8Array<ArrayBuffer> | null>(total).fill(null),
        received: 0,
        total,
        mimeType: String(b.mimeType || 'application/octet-stream'),
      };
      pendingFileChunks[key] = entry;
    }
    if (entry.chunks[idx] === null) {
      entry.chunks[idx] = base64ToBytes(b64);
      entry.received++;
    }
    if (isViewerMatch) {
      const pct = Math.min(99, Math.round((entry.received / total) * 100));
      set({
        localFileViewer: {
          ...viewer, loading: true, progress: pct, name: String(b.name || viewer.name),
          ext: String(b.ext || viewer.ext), mimeType: entry.mimeType, size: Number(b.size || viewer.size),
        },
      });
    }
    return true;
  }

  if (env.type === 'fs.readFile.result') {
    const viewer = get().localFileViewer;
    const p = String(b.path || '');
    const directDl = p ? pendingDirectDownloads.get(p) : undefined;
    if (directDl) pendingDirectDownloads.delete(p);
    const isViewerMatch = viewer.open && (!p || viewer.path === p);
    if (!isViewerMatch && !directDl) return true;
    if (!b.ok) {
      delete pendingFileChunks[p || viewer.path];
      if (isViewerMatch) {
        set({ localFileViewer: { ...viewer, loading: false, progress: undefined, error: String(b.error || '读取本机文件失败') } });
      } else if (directDl) {
        set({
          localFileViewer: {
            ...emptyLocalFileViewer, open: true, loading: false, path: p,
            name: directDl.fileName, error: String(b.error || '读取本机文件失败'),
          },
        });
      }
      return true;
    }
    const mimeType = String(b.mimeType || 'application/octet-stream');
    let dataUrl = typeof b.dataUrl === 'string' ? b.dataUrl : '';
    let createdBlobUrl = false;
    if (b.chunked) {
      const key = p || viewer.path;
      const entry = pendingFileChunks[key];
      delete pendingFileChunks[key];
      if (!entry || entry.received < entry.total) {
        if (isViewerMatch) {
          set({ localFileViewer: { ...viewer, loading: false, progress: undefined, error: '分片传输未完整，请重试' } });
        }
        return true;
      }
      const parts = entry.chunks.filter((c): c is Uint8Array<ArrayBuffer> => c !== null);
      const blob = new Blob(parts, { type: mimeType });
      if (isViewerMatch && viewer.dataUrl.startsWith('blob:')) URL.revokeObjectURL(viewer.dataUrl);
      dataUrl = URL.createObjectURL(blob);
      createdBlobUrl = true;
    }
    if (directDl && typeof document !== 'undefined') {
      let dlUrl = dataUrl;
      let tempBlobUrl = false;
      if (!dlUrl && typeof b.textContent === 'string') {
        dlUrl = URL.createObjectURL(new Blob([b.textContent], { type: mimeType || 'text/plain;charset=utf-8' }));
        tempBlobUrl = true;
      }
      if (dlUrl) {
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = directDl.fileName || String(b.name || 'file');
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (tempBlobUrl || (createdBlobUrl && !isViewerMatch)) window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
      }
      if (!isViewerMatch) return true;
    }
    set({
      localFileViewer: {
        open: true, loading: false, progress: 100, path: p || viewer.path,
        name: String(b.name || viewer.name), ext: String(b.ext || viewer.ext),
        mimeType, size: Number(b.size || viewer.size || 0),
        modTimeMs: typeof b.modTimeMs === 'number' ? b.modTimeMs : viewer.modTimeMs,
        isText: Boolean(b.isText), textContent: typeof b.textContent === 'string' ? b.textContent : '',
        dataUrl, error: '',
      },
    });
    return true;
  }

  if (env.type === 'fs.uploadFile.ack') {
    const reqId = String(b.requestId || '');
    const sess = pendingUploads.get(reqId);
    if (sess) sess.onAck?.(Number(b.chunkIndex ?? -1), Boolean(b.ok), b.error ? String(b.error) : undefined);
    return true;
  }

  if (env.type === 'fs.uploadFile.result') {
    const reqId = String(b.requestId || '');
    const sess = pendingUploads.get(reqId);
    if (sess) {
      window.clearTimeout(sess.timer);
      pendingUploads.delete(reqId);
      const res: UploadLocalFileResult = {
        ok: Boolean(b.ok),
        dirPath: b.dirPath ? String(b.dirPath) : undefined,
        savedName: b.savedName ? String(b.savedName) : undefined,
        savedPath: b.savedPath ? String(b.savedPath) : undefined,
        renamed: Boolean(b.renamed),
        size: typeof b.size === 'number' ? b.size : undefined,
        modTimeMs: typeof b.modTimeMs === 'number' ? b.modTimeMs : undefined,
        error: b.error ? String(b.error) : undefined,
      };
      if (!res.ok) sess.onAck?.(-1, false, res.error);
      sess.resolveResult(res);
    }
    return true;
  }

  if (env.type === 'fs.list.result') {
    set({
      localFS: {
        loading: false,
        path: String(b.path || get().localFS.path || ''),
        parentPath: String(b.parentPath || ''),
        isGitRepo: typeof b.isGitRepo === 'boolean' ? b.isGitRepo : undefined,
        shortcuts: Array.isArray(b.shortcuts) ? (b.shortcuts as LocalFSShortcut[]) : get().localFS.shortcuts,
        entries: Array.isArray(b.entries) ? (b.entries as LocalFSEntry[]) : [],
        error: b.ok ? '' : String(b.error || '无法读取本机目录'),
      },
    });
    return true;
  }

  if (env.type === 'fs.readImage.result') {
    const p = String(b.path || '');
    if (!p) return true;
    const nextLoading = { ...get().localImageLoading };
    delete nextLoading[p];
    const viewer = get().localImageViewer;
    if (b.ok && typeof b.dataUrl === 'string' && b.dataUrl) {
      const prevEntries = Object.entries(get().localImageCache);
      const trimmed = prevEntries.length >= 24 ? prevEntries.slice(prevEntries.length - 23) : prevEntries;
      const nextCache: Record<string, LocalImageCacheItem> = Object.fromEntries(trimmed);
      nextCache[p] = {
        dataUrl: b.dataUrl, name: String(b.name || p.split('/').pop() || 'Image'),
        size: Number(b.size || 0), mimeType: String(b.mimeType || 'image/png'), modTimeMs: Number(b.modTimeMs || 0),
      };
      set({
        localImageLoading: nextLoading,
        localImageCache: nextCache,
        localImageViewer: viewer.open && viewer.path === p ? { ...viewer, error: '' } : viewer,
      });
    } else {
      set({
        localImageLoading: nextLoading,
        localImageViewer: viewer.open && viewer.path === p ? { ...viewer, error: String(b.error || '读取本机图片失败') } : viewer,
      });
    }
    return true;
  }

  return false;
}
