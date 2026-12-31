import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WsEnvelope } from '@/types/musedesk';
import { pendingDirectDownloads, pendingFileChunks, pendingUploads } from './storeHelpers';
import { emptyLocalFileViewer, type StoreGet, type StoreSet, type WorkspaceStore } from './types';
import { handleFsAndArchiveEnvelope } from './wsDispatchFs';

function createMockStore(initial: Partial<WorkspaceStore> = {}) {
  const flash = vi.fn();
  let state = {
    workspaces: [],
    archiveSessions: [],
    sharedDocs: [],
    archiveStats: { sessionCount: 0, docCount: 0, workspaceCount: 0, adoptedCount: 0, byEngine: {} },
    archiveLoading: false,
    adoptingSessionId: null,
    activeThreadId: null,
    archivePreview: { loading: false, sessionId: '', session: null, messages: [] },
    docReader: { loading: false, docId: '', doc: null, content: '' },
    attachmentLoading: {},
    attachmentCache: {},
    attachmentTextCache: {},
    localFS: { loading: false, path: '', parentPath: '', shortcuts: [], entries: [], error: '' },
    localFileViewer: { ...emptyLocalFileViewer },
    localImageLoading: {},
    localImageCache: {},
    localImageViewer: { open: false, path: '', name: '', error: '' },
    flash,
    ...initial,
  } as unknown as WorkspaceStore;

  const set: StoreSet = (partial) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    state = { ...state, ...patch };
  };
  const get: StoreGet = () => state;
  return { get, set, flash };
}

function env(type: string): WsEnvelope {
  return { v: 1, type, hostId: 'h1', threadId: '', agentId: '', body: {} };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(pendingFileChunks)) delete pendingFileChunks[k];
  pendingDirectDownloads.clear();
  pendingUploads.clear();
});

describe('Wave 8J: wsDispatchFs & wsDispatchArchiveAndDocs pure-Node regression', () => {
  it('guards archive.preview.result against stale sessionId and updates adoptedThreadId on archive.adopt.result', () => {
    const { get, set, flash } = createMockStore({
      archivePreview: { loading: true, sessionId: 'sess_new', session: null, messages: [] },
      archiveSessions: [
        { id: 'sess_1', engine: 'claude', workspacePath: '/repo', title: 'Old', messageCount: 2, updatedAt: 100 } as never,
      ],
    });

    expect(handleFsAndArchiveEnvelope(env('archive.preview.result'), 'h1', { sessionId: 'sess_old', ok: true, messages: [] }, set, get)).toBe(true);
    expect(get().archivePreview.loading).toBe(true);

    handleFsAndArchiveEnvelope(env('archive.preview.result'), 'h1', { sessionId: 'sess_new', ok: true, messages: [{ from: 'user', text: 'hi' }] }, set, get);
    expect(get().archivePreview.loading).toBe(false);
    expect(get().archivePreview.messages).toHaveLength(1);

    handleFsAndArchiveEnvelope(env('archive.adopt.result'), 'h1', { ok: true, sessionId: 'sess_1', thread: { id: 'grp-9' } }, set, get);
    expect(get().activeThreadId).toBe('h1:grp-9');
    expect(get().archiveSessions[0].adoptedThreadId).toBe('grp-9');
    expect(flash).toHaveBeenCalledWith('已接管历史会话，现在可以直接继续对话');
  });

  it('handles doc.save.result and attachment.read.result cache updates cleanly', () => {
    const { get, set, flash } = createMockStore({ attachmentLoading: { att1: true } });

    handleFsAndArchiveEnvelope(
      env('doc.save.result'),
      'h1',
      { ok: true, docs: [{ id: 'd1', title: 'Spec', path: 'spec.md', workspacePath: '/repo', updatedAt: 1, size: 10 }] },
      set,
      get,
    );
    expect(get().sharedDocs).toHaveLength(1);
    expect(flash).toHaveBeenCalledWith('共享文档已保存，三引擎均可读取');

    handleFsAndArchiveEnvelope(
      env('attachment.read.result'),
      'h1',
      { attachmentId: 'att1', ok: true, dataUrl: 'data:text/plain;base64,aGk=', isText: true, textContent: 'hi' },
      set,
      get,
    );
    expect(get().attachmentLoading.att1).toBeUndefined();
    expect(get().attachmentCache.att1).toBe('data:text/plain;base64,aGk=');
    expect(get().attachmentTextCache.att1).toBe('hi');
  });

  it('reports incomplete chunked fs.readFile.result and cleans up pendingFileChunks', () => {
    const { get, set } = createMockStore({
      localFileViewer: { ...emptyLocalFileViewer, open: true, loading: true, path: '/repo/a.bin' },
    });

    handleFsAndArchiveEnvelope(
      env('fs.readFile.chunk'),
      'h1',
      { path: '/repo/a.bin', chunkIndex: 0, totalChunks: 2, dataBase64: 'aGVsbG8=' },
      set,
      get,
    );
    expect(pendingFileChunks['/repo/a.bin']?.received).toBe(1);
    expect(get().localFileViewer.progress).toBe(50);

    handleFsAndArchiveEnvelope(
      env('fs.readFile.result'),
      'h1',
      { path: '/repo/a.bin', ok: true, chunked: true, mimeType: 'application/octet-stream' },
      set,
      get,
    );
    expect(pendingFileChunks['/repo/a.bin']).toBeUndefined();
    expect(get().localFileViewer.loading).toBe(false);
    expect(get().localFileViewer.error).toBe('分片传输未完整，请重试');
  });

  it('clears upload timer on fs.uploadFile.result failure and enforces 24-item LRU cap on fs.readImage.result', () => {
    const clearTimeoutSpy = vi.fn();
    vi.stubGlobal('window', { clearTimeout: clearTimeoutSpy });

    const onAck = vi.fn();
    const resolveResult = vi.fn();
    pendingUploads.set('req_1', { timer: 42, onAck, resolveResult });

    const seedCache: Record<string, { dataUrl: string; name: string; size: number; mimeType: string; modTimeMs: number }> = {};
    for (let i = 0; i < 24; i += 1) {
      seedCache[`/img/${i}.png`] = { dataUrl: `data:image/png;base64,${i}`, name: `${i}.png`, size: 1, mimeType: 'image/png', modTimeMs: i };
    }
    const { get, set } = createMockStore({ localImageCache: seedCache, localImageLoading: { '/img/24.png': true } });

    handleFsAndArchiveEnvelope(env('fs.uploadFile.ack'), 'h1', { requestId: 'req_1', chunkIndex: 0, ok: true }, set, get);
    expect(onAck).toHaveBeenCalledWith(0, true, undefined);

    handleFsAndArchiveEnvelope(env('fs.uploadFile.result'), 'h1', { requestId: 'req_1', ok: false, error: 'disk full' }, set, get);
    expect(clearTimeoutSpy).toHaveBeenCalledWith(42);
    expect(pendingUploads.has('req_1')).toBe(false);
    expect(onAck).toHaveBeenCalledWith(-1, false, 'disk full');
    expect(resolveResult).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'disk full' }));

    handleFsAndArchiveEnvelope(env('fs.readImage.result'), 'h1', { path: '/img/24.png', ok: true, dataUrl: 'data:image/png;base64,24', size: 10 }, set, get);
    const keys = Object.keys(get().localImageCache);
    expect(keys).toHaveLength(24);
    expect(keys).not.toContain('/img/0.png');
    expect(keys).toContain('/img/24.png');
    expect(get().localImageLoading['/img/24.png']).toBeUndefined();
  });
});
