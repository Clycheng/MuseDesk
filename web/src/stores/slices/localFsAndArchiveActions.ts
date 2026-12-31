import { hostWS } from '@/lib/ws';
import { createArchiveAndDocsActions } from '@/stores/slices/archiveAndDocsActions';
import { uploadLocalFileAction } from '@/stores/slices/localFsUploadAction';
import { pendingDirectDownloads, pendingFileChunks } from '@/stores/slices/storeHelpers';
import {
  emptyLocalFileViewer,
  emptyLocalImageViewer,
  type StoreGet,
  type StoreSet,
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
    ...createArchiveAndDocsActions(set, get),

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

    uploadLocalFile: uploadLocalFileAction,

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
