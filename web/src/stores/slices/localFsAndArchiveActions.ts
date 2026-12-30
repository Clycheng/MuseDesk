import { toBackendEngineId } from '@/lib/constants';
import { MAX_UPLOAD_FILE_BYTES, UPLOAD_CHUNK_BYTES, UPLOAD_SINGLE_FRAME_MAX } from '@/lib/workspaceFiles';
import { hostWS } from '@/lib/ws';
import {
  arrayBufferToBase64,
  pendingDirectDownloads,
  pendingFileChunks,
  pendingUploads,
  type PendingUploadSession,
} from '@/stores/slices/storeHelpers';
import {
  emptyLocalFileViewer,
  emptyLocalImageViewer,
  type StoreGet,
  type StoreSet,
  type UploadLocalFileResult,
  type WorkspaceStore,
} from '@/stores/slices/types';

export type LocalFsAndArchiveActionsSlice = Pick<
  WorkspaceStore,
  | 'scanArchive' | 'listArchive' | 'previewSession' | 'adoptSession'
  | 'listDocs' | 'readDoc' | 'clearDocReader' | 'pinDoc' | 'saveDoc'
  | 'requestAttachmentPreview' | 'listLocalDir' | 'uploadLocalFile'
  | 'prefetchLocalImage' | 'openLocalImage' | 'closeLocalImage'
  | 'openLocalFile' | 'downloadLocalFile' | 'openInlineFilePreview'
  | 'closeLocalFile' | 'clearLocalImageCache'
>;

export function createLocalFsAndArchiveActionsSlice(set: StoreSet, get: StoreGet): LocalFsAndArchiveActionsSlice {
  return {
    scanArchive: () => {
      set({ archiveLoading: true });
      const ok = hostWS.send('archive.scan', '', '', {});
      if (!ok) {
        set({ archiveLoading: false });
        get().flash('主机当前未在线，无法扫描');
        return;
      }
      get().flash('正在扫描本机三端会话与共享文档…');
    },

    listArchive: (workspaceId = 'all', engine = 'all', query = '') => {
      set({ archiveLoading: true });
      const ok = hostWS.send('archive.list', '', '', { workspaceId, engine, query });
      if (!ok) set({ archiveLoading: false });
    },

    previewSession: (sessionId) => {
      set({ archivePreview: { loading: true, sessionId, session: null, messages: [] } });
      hostWS.send('archive.preview', '', '', { sessionId });
    },

    adoptSession: (sessionId, targetEngine, mode) => {
      const ok = hostWS.send('archive.adopt', '', '', {
        sessionId,
        targetEngine: toBackendEngineId(targetEngine) || 'antigravity',
        mode,
      });
      if (!ok) {
        get().flash('主机当前未在线，无法接管会话');
        return false;
      }
      set({ adoptingSessionId: sessionId });
      window.setTimeout(() => {
        if (get().adoptingSessionId === sessionId) set({ adoptingSessionId: null });
      }, 10000);
      get().flash('正在导入历史记录并接管会话…');
      return true;
    },

    listDocs: (workspaceId = 'all', query = '') => {
      hostWS.send('doc.list', '', '', { workspaceId, query });
    },

    readDoc: (docId) => {
      set({ docReader: { loading: true, docId, doc: null, content: '' } });
      hostWS.send('doc.read', '', '', { docId });
    },

    clearDocReader: () => {
      set({ docReader: { loading: false, docId: '', doc: null, content: '' } });
    },

    pinDoc: (docId, pinned) => {
      set({
        sharedDocs: get().sharedDocs.map((d) => (d.id === docId ? { ...d, pinned } : d)),
        docReader:
          get().docReader.docId === docId && get().docReader.doc
            ? { ...get().docReader, doc: { ...get().docReader.doc!, pinned } }
            : get().docReader,
      });
      hostWS.send('doc.pin', '', '', { docId, pinned });
      get().flash(pinned ? '已钉选为三引擎共享上下文' : '已取消钉选');
    },

    saveDoc: (workspaceId, title, content, pinned) => {
      const ok = hostWS.send('doc.save', '', '', { workspaceId, title, content, pinned });
      if (!ok) {
        get().flash('主机当前未在线，无法保存文档');
        return false;
      }
      return true;
    },

    requestAttachmentPreview: (attachmentId) => {
      if (!attachmentId) return;
      const { attachmentCache, attachmentLoading } = get();
      if (attachmentCache[attachmentId] || attachmentLoading[attachmentId]) return;
      const sent = hostWS.send('attachment.read', '', '', { attachmentId });
      if (sent) set({ attachmentLoading: { ...get().attachmentLoading, [attachmentId]: true } });
    },

    listLocalDir: (dirPath = '', workspacePath = '', showHidden = false) => {
      const sent = hostWS.send('fs.list', '', '', { path: dirPath, workspacePath, showHidden });
      if (!sent) {
        set({ localFS: { ...get().localFS, loading: false, error: '主机当前未在线，无法读取本机目录' } });
        return;
      }
      set({ localFS: { ...get().localFS, loading: true, error: '' } });
    },

    uploadLocalFile: async (dirPath, file, opts) => {
      const cleanDir = (dirPath || '').trim();
      if (!cleanDir) return { ok: false, error: '当前目录无效，请刷新后重试' };
      if (!file || file.size <= 0) return { ok: false, error: `「${file?.name || '文件'}」是空文件（0 B），已跳过` };
      if (file.size > MAX_UPLOAD_FILE_BYTES) return { ok: false, error: `「${file.name}」超过 25 MiB 上限，无法直传` };

      const reqId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const workspacePath = opts?.workspacePath || '';
      const onProgress = opts?.onProgress;

      const armTimer = (sess: PendingUploadSession) => {
        window.clearTimeout(sess.timer);
        sess.timer = window.setTimeout(() => {
          if (pendingUploads.has(reqId)) {
            pendingUploads.delete(reqId);
            sess.onAck?.(-1, false, '上传超时，请检查主机连接后重试');
            sess.resolveResult({ ok: false, error: '上传超时，请检查主机连接后重试' });
          }
        }, 60_000);
      };

      if (file.size <= UPLOAD_SINGLE_FRAME_MAX) {
        onProgress?.(10, false);
        let b64 = '';
        try {
          b64 = arrayBufferToBase64(await file.arrayBuffer());
        } catch {
          return { ok: false, error: '读取本地文件失败' };
        }
        onProgress?.(45, false);
        return new Promise<UploadLocalFileResult>((resolve) => {
          const sess: PendingUploadSession = {
            resolveResult: (res) => {
              if (res.ok) onProgress?.(100, false);
              resolve(res);
            },
            timer: 0,
          };
          armTimer(sess);
          pendingUploads.set(reqId, sess);
          const sent = hostWS.send('fs.uploadFile', '', '', {
            requestId: reqId,
            dirPath: cleanDir,
            workspacePath,
            fileName: file.name,
            size: file.size,
            dataBase64: b64,
          });
          if (!sent) {
            window.clearTimeout(sess.timer);
            pendingUploads.delete(reqId);
            resolve({ ok: false, error: '主机当前未在线，无法上传文件' });
          }
        });
      }

      const totalChunks = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
      onProgress?.(1, true);
      let resolveFinal!: (res: UploadLocalFileResult) => void;
      const finalPromise = new Promise<UploadLocalFileResult>((resolve) => {
        resolveFinal = resolve;
      });

      const sess: PendingUploadSession = {
        resolveResult: (res) => {
          if (res.ok) onProgress?.(100, true);
          resolveFinal(res);
        },
        timer: 0,
      };
      armTimer(sess);
      pendingUploads.set(reqId, sess);

      for (let idx = 0; idx < totalChunks; idx++) {
        if (!pendingUploads.has(reqId)) return finalPromise;
        const start = idx * UPLOAD_CHUNK_BYTES;
        const end = Math.min(file.size, start + UPLOAD_CHUNK_BYTES);
        let b64 = '';
        try {
          b64 = arrayBufferToBase64(await file.slice(start, end).arrayBuffer());
        } catch {
          window.clearTimeout(sess.timer);
          pendingUploads.delete(reqId);
          return { ok: false, error: '读取文件分片失败' };
        }
        const ackPromise = new Promise<{ ok: boolean; error?: string }>((resolveAck) => {
          sess.onAck = (ackedIdx, ok, error) => {
            if (ackedIdx === idx || !ok) {
              sess.onAck = undefined;
              resolveAck({ ok, error });
            }
          };
        });
        armTimer(sess);
        const sent = hostWS.send('fs.uploadFile.chunk', '', '', {
          requestId: reqId,
          dirPath: cleanDir,
          workspacePath,
          fileName: file.name,
          totalSize: file.size,
          chunkIndex: idx,
          totalChunks,
          dataBase64: b64,
        });
        if (!sent) {
          window.clearTimeout(sess.timer);
          pendingUploads.delete(reqId);
          return { ok: false, error: '主机当前未在线，上传中断' };
        }
        const ack = await ackPromise;
        if (!ack.ok) {
          window.clearTimeout(sess.timer);
          pendingUploads.delete(reqId);
          return { ok: false, error: ack.error || '上传分片被主机拒绝' };
        }
        onProgress?.(Math.min(99, Math.round(((idx + 1) / totalChunks) * 100)), true);
      }
      return finalPromise;
    },

    prefetchLocalImage: (imgPath) => {
      if (!imgPath) return;
      const { localImageCache, localImageLoading } = get();
      if (localImageCache[imgPath] || localImageLoading[imgPath]) return;
      const sent = hostWS.send('fs.readImage', '', '', { path: imgPath });
      if (sent) set({ localImageLoading: { ...get().localImageLoading, [imgPath]: true } });
    },

    openLocalImage: (imgPath, gallery) => {
      const clean = imgPath.trim().replace(/^file:\/\//, '').split('#')[0];
      if (!clean) return;
      const list = gallery && gallery.length > 0 ? gallery : [{ path: clean, name: clean.split('/').pop() || 'Image' }];
      set({ localImageViewer: { open: true, path: clean, list, error: '' } });
      const { localImageCache, localImageLoading } = get();
      if (!localImageCache[clean] && !localImageLoading[clean]) {
        const sent = hostWS.send('fs.readImage', '', '', { path: clean });
        if (sent) {
          set({ localImageLoading: { ...get().localImageLoading, [clean]: true } });
        } else {
          set({ localImageViewer: { open: true, path: clean, list, error: '主机未在线，无法直读本机图片' } });
        }
      }
    },

    closeLocalImage: () => set({ localImageViewer: emptyLocalImageViewer }),

    openLocalFile: (filePath, meta) => {
      const clean = filePath.trim().replace(/^file:\/\//, '').split('#')[0];
      if (!clean) return;
      const name = clean.split('/').pop() || 'File';
      const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
      const base = {
        ...emptyLocalFileViewer,
        open: true,
        path: clean,
        name,
        ext,
        mimeType: meta?.mimeType || '',
        size: meta?.size || 0,
        modTimeMs: meta?.modTimeMs,
      };
      set({ localFileViewer: { ...base, loading: true } });
      const sent = hostWS.send('fs.readFile', '', '', { path: clean });
      if (!sent) set({ localFileViewer: { ...base, loading: false, error: '主机未在线，无法直读本机文件' } });
    },

    downloadLocalFile: (filePath, fileName) => {
      const clean = filePath.trim().replace(/^file:\/\//, '').split('#')[0];
      if (!clean) return;
      const fallbackName = fileName?.trim() || clean.split('/').pop() || 'file';
      pendingDirectDownloads.set(clean, { fileName: fallbackName });
      const sent = hostWS.send('fs.readFile', '', '', { path: clean });
      if (!sent) {
        pendingDirectDownloads.delete(clean);
        get().openLocalFile(clean);
      }
    },

    openInlineFilePreview: (file) => {
      const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
      set({
        localFileViewer: {
          open: true,
          loading: false,
          path: file.name,
          name: file.name,
          ext,
          mimeType: file.mimeType || 'application/octet-stream',
          size: file.size || 0,
          isText: Boolean(file.textContent),
          textContent: file.textContent || '',
          dataUrl: file.dataUrl,
          error: '',
        },
      });
    },

    closeLocalFile: () => {
      const cur = get().localFileViewer;
      if (cur.dataUrl.startsWith('blob:')) URL.revokeObjectURL(cur.dataUrl);
      if (cur.path) delete pendingFileChunks[cur.path];
      set({ localFileViewer: emptyLocalFileViewer });
    },

    clearLocalImageCache: () => set({ localImageCache: {}, localImageLoading: {} }),
  };
}
