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
  type WorkspaceStore,
} from '@/stores/slices/types';
import type {
  ArchivedSession,
  ArchivePreviewMessage,
  ArchiveStats,
  SharedDoc,
  WorkspaceInfo,
  WsEnvelope,
} from '@/types/musedesk';

export function handleFsAndArchiveEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'archive.state') {
    const patch: Partial<WorkspaceStore> = { archiveLoading: false };
    if (Array.isArray(b.workspaces)) patch.workspaces = b.workspaces as WorkspaceInfo[];
    if (b.stats && typeof b.stats === 'object') patch.archiveStats = b.stats as ArchiveStats;
    if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
    set(patch);
    return true;
  }

  if (env.type === 'archive.list.result') {
    set({
      archiveLoading: false,
      workspaces: Array.isArray(b.workspaces) ? (b.workspaces as WorkspaceInfo[]) : get().workspaces,
      archiveSessions: Array.isArray(b.sessions) ? (b.sessions as ArchivedSession[]) : [],
      sharedDocs: Array.isArray(b.docs) ? (b.docs as SharedDoc[]) : get().sharedDocs,
      archiveStats: b.stats && typeof b.stats === 'object' ? (b.stats as ArchiveStats) : get().archiveStats,
    });
    return true;
  }

  if (env.type === 'archive.preview.result') {
    const sid = String(b.sessionId || '');
    if (get().archivePreview.sessionId && get().archivePreview.sessionId !== sid) return true;
    set({
      archivePreview: {
        loading: false,
        sessionId: sid,
        session: (b.session as ArchivedSession) || null,
        messages: Array.isArray(b.messages) ? (b.messages as ArchivePreviewMessage[]) : [],
        error: b.ok === false ? String(b.error || '读取预览失败') : undefined,
      },
    });
    return true;
  }

  if (env.type === 'archive.adopt.result') {
    set({ adoptingSessionId: null });
    if (!b.ok) {
      get().flash(`接管失败：${String(b.error || '未知错误')}`);
      return true;
    }
    const rawThread = b.thread as Record<string, unknown> | undefined;
    if (rawThread?.id) {
      set({ activeThreadId: `${hostId}:${String(rawThread.id)}` });
    }
    const sid = String(b.sessionId || '');
    if (sid && rawThread?.id) {
      set({
        archiveSessions: get().archiveSessions.map((s) =>
          s.id === sid ? { ...s, adoptedThreadId: String(rawThread.id) } : s,
        ),
      });
    }
    get().flash('已接管历史会话，现在可以直接继续对话');
    return true;
  }

  if (env.type === 'doc.list.result') {
    if (Array.isArray(b.docs)) set({ sharedDocs: b.docs as SharedDoc[] });
    return true;
  }

  if (env.type === 'doc.read.result') {
    set({
      docReader: {
        loading: false,
        docId: String(b.docId || ''),
        doc: (b.doc as SharedDoc) || null,
        content: String(b.content || ''),
        error: b.ok === false ? String(b.error || '无法读取文档') : undefined,
      },
    });
    return true;
  }

  if (env.type === 'doc.save.result') {
    if (!b.ok) {
      get().flash(`保存失败：${String(b.error || '')}`);
      return true;
    }
    const patch: Partial<WorkspaceStore> = {};
    if (Array.isArray(b.docs)) patch.sharedDocs = b.docs as SharedDoc[];
    if (b.stats && typeof b.stats === 'object') patch.archiveStats = b.stats as ArchiveStats;
    set(patch);
    get().flash('共享文档已保存，三引擎均可读取');
    return true;
  }

  if (env.type === 'attachment.read.result') {
    const attId = String(b.attachmentId || '');
    if (!attId) return true;
    const nextLoading = { ...get().attachmentLoading };
    delete nextLoading[attId];
    if (b.ok && typeof b.dataUrl === 'string' && b.dataUrl) {
      const nextText =
        b.isText && typeof b.textContent === 'string'
          ? { ...get().attachmentTextCache, [attId]: b.textContent }
          : get().attachmentTextCache;
      set({
        attachmentLoading: nextLoading,
        attachmentCache: { ...get().attachmentCache, [attId]: b.dataUrl },
        attachmentTextCache: nextText,
      });
    } else {
      set({ attachmentLoading: nextLoading });
    }
    return true;
  }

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
          ...viewer,
          loading: true,
          progress: pct,
          name: String(b.name || viewer.name),
          ext: String(b.ext || viewer.ext),
          mimeType: entry.mimeType,
          size: Number(b.size || viewer.size),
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
        set({
          localFileViewer: { ...viewer, loading: false, progress: undefined, error: String(b.error || '读取本机文件失败') },
        });
      } else if (directDl) {
        set({
          localFileViewer: {
            ...emptyLocalFileViewer,
            open: true,
            loading: false,
            path: p,
            name: directDl.fileName,
            error: String(b.error || '读取本机文件失败'),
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
          set({
            localFileViewer: { ...viewer, loading: false, progress: undefined, error: '分片传输未完整，请重试' },
          });
        }
        return true;
      }
      const parts = entry.chunks.filter((c): c is Uint8Array<ArrayBuffer> => c !== null);
      const blob = new Blob(parts, { type: mimeType });
      if (isViewerMatch && viewer.dataUrl.startsWith('blob:')) {
        URL.revokeObjectURL(viewer.dataUrl);
      }
      dataUrl = URL.createObjectURL(blob);
      createdBlobUrl = true;
    }
    if (directDl && typeof document !== 'undefined') {
      let dlUrl = dataUrl;
      let tempBlobUrl = false;
      if (!dlUrl && typeof b.textContent === 'string') {
        const blob = new Blob([b.textContent], { type: mimeType || 'text/plain;charset=utf-8' });
        dlUrl = URL.createObjectURL(blob);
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
        if (tempBlobUrl || (createdBlobUrl && !isViewerMatch)) {
          window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
        }
      }
      if (!isViewerMatch) return true;
    }
    set({
      localFileViewer: {
        open: true,
        loading: false,
        progress: 100,
        path: p || viewer.path,
        name: String(b.name || viewer.name),
        ext: String(b.ext || viewer.ext),
        mimeType,
        size: Number(b.size || viewer.size || 0),
        modTimeMs: typeof b.modTimeMs === 'number' ? b.modTimeMs : viewer.modTimeMs,
        isText: Boolean(b.isText),
        textContent: typeof b.textContent === 'string' ? b.textContent : '',
        dataUrl,
        error: '',
      },
    });
    return true;
  }

  if (env.type === 'fs.uploadFile.ack') {
    const reqId = String(b.requestId || '');
    const sess = pendingUploads.get(reqId);
    if (sess) {
      sess.onAck?.(Number(b.chunkIndex ?? -1), Boolean(b.ok), b.error ? String(b.error) : undefined);
    }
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
    if (b.ok && typeof b.dataUrl === 'string' && b.dataUrl) {
      const prevEntries = Object.entries(get().localImageCache);
      const trimmed = prevEntries.length >= 24 ? prevEntries.slice(prevEntries.length - 23) : prevEntries;
      const nextCache: Record<string, LocalImageCacheItem> = Object.fromEntries(trimmed);
      nextCache[p] = {
        dataUrl: b.dataUrl,
        name: String(b.name || p.split('/').pop() || 'Image'),
        size: Number(b.size || 0),
        mimeType: String(b.mimeType || 'image/png'),
        modTimeMs: Number(b.modTimeMs || 0),
      };
      const viewer = get().localImageViewer;
      set({
        localImageLoading: nextLoading,
        localImageCache: nextCache,
        localImageViewer: viewer.open && viewer.path === p ? { ...viewer, error: '' } : viewer,
      });
    } else {
      const viewer = get().localImageViewer;
      set({
        localImageLoading: nextLoading,
        localImageViewer:
          viewer.open && viewer.path === p
            ? { ...viewer, error: String(b.error || '读取本机图片失败') }
            : viewer,
      });
    }
    return true;
  }

  return false;
}
