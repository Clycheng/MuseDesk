import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type {
  ArchivedSession,
  ArchivePreviewMessage,
  ArchiveStats,
  SharedDoc,
  WorkspaceInfo,
  WsEnvelope,
} from '@/types/musedesk';

export function handleArchiveAndDocsEnvelope(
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

  return false;
}
