import { toBackendEngineId } from '@/lib/constants';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type ArchiveAndDocsActionsSlice = Pick<
  WorkspaceStore,
  | 'scanArchive' | 'listArchive' | 'previewSession' | 'adoptSession'
  | 'listDocs' | 'readDoc' | 'clearDocReader' | 'pinDoc' | 'saveDoc'
>;

export function createArchiveAndDocsActions(set: StoreSet, get: StoreGet): ArchiveAndDocsActionsSlice {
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
      globalThis.setTimeout(() => {
        if (get().adoptingSessionId === sessionId) set({ adoptingSessionId: null });
      }, 10_000);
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
  };
}
