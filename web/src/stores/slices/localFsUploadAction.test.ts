import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_FILE_BYTES, UPLOAD_SINGLE_FRAME_MAX } from '@/lib/workspaceFiles';
import { hostWS } from '@/lib/ws';
import { createArchiveAndDocsActions } from './archiveAndDocsActions';
import { uploadLocalFileAction, validateLocalUploadInput } from './localFsUploadAction';
import { pendingUploads } from './storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from './types';

function makeFakeFile(name: string, size: number): File {
  const buf = new ArrayBuffer(Math.min(size, 64));
  return {
    name,
    size,
    arrayBuffer: async () => buf,
    slice: () => ({ arrayBuffer: async () => buf }),
  } as unknown as File;
}

describe('localFsUploadAction & archiveAndDocsActions (pure Node)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    pendingUploads.clear();
  });

  it('validateLocalUploadInput rejects empty dir, 0B file, and oversized >25MiB file', () => {
    expect(validateLocalUploadInput('   ', makeFakeFile('a.txt', 10)).ok).toBe(false);
    expect(validateLocalUploadInput('/ws', makeFakeFile('empty.txt', 0))).toEqual({
      ok: false,
      error: '「empty.txt」是空文件（0 B），已跳过',
    });
    expect(validateLocalUploadInput('/ws', makeFakeFile('big.bin', MAX_UPLOAD_FILE_BYTES + 1))).toEqual({
      ok: false,
      error: '「big.bin」超过 25 MiB 上限，无法直传',
    });
    expect(validateLocalUploadInput(' /ws/docs ', makeFakeFile('ok.txt', 128))).toEqual({
      ok: true,
      cleanDir: '/ws/docs',
    });
  });

  it('cleans pendingUploads and timer on single-frame offline send failure', async () => {
    vi.spyOn(hostWS, 'send').mockReturnValue(false);
    const res = await uploadLocalFileAction('/ws', makeFakeFile('note.txt', 16));
    expect(res).toEqual({ ok: false, error: '主机当前未在线，无法上传文件' });
    expect(pendingUploads.size).toBe(0);
  });

  it('cleans pendingUploads on chunked offline send failure and chunk rejection', async () => {
    const chunkedSize = UPLOAD_SINGLE_FRAME_MAX + 1024;
    vi.spyOn(hostWS, 'send').mockReturnValue(false);
    const offlineRes = await uploadLocalFileAction('/ws', makeFakeFile('big.zip', chunkedSize));
    expect(offlineRes).toEqual({ ok: false, error: '主机当前未在线，上传中断' });
    expect(pendingUploads.size).toBe(0);

    vi.spyOn(hostWS, 'send').mockImplementation((_type, _tid, _aid, payload) => {
      const reqId = String((payload as Record<string, unknown>)?.requestId || '');
      const sess = pendingUploads.get(reqId);
      queueMicrotask(() => sess?.onAck?.(0, false, '磁盘空间不足'));
      return true;
    });
    const rejectRes = await uploadLocalFileAction('/ws', makeFakeFile('big.zip', chunkedSize));
    expect(rejectRes).toEqual({ ok: false, error: '磁盘空间不足' });
    expect(pendingUploads.size).toBe(0);
  });

  it('archiveAndDocsActions resets loading and flashes when offline on scanArchive / adoptSession', () => {
    const flash = vi.fn();
    let state = { archiveLoading: false, adoptingSessionId: null as string | null, sharedDocs: [], docReader: { loading: false, docId: '', doc: null, content: '' }, flash } as unknown as WorkspaceStore;
    const set = ((patch: Partial<WorkspaceStore>) => { state = { ...state, ...patch }; }) as StoreSet;
    const get = (() => state) as StoreGet;
    const actions = createArchiveAndDocsActions(set, get);

    vi.spyOn(hostWS, 'send').mockReturnValue(false);
    actions.scanArchive();
    expect(state.archiveLoading).toBe(false);
    expect(flash).toHaveBeenCalledWith('主机当前未在线，无法扫描');

    expect(actions.adoptSession('s1', 'Antigravity', 'handoff')).toBe(false);
    expect(flash).toHaveBeenCalledWith('主机当前未在线，无法接管会话');

    vi.spyOn(hostWS, 'send').mockReturnValue(true);
    expect(actions.adoptSession('s2', 'Claude', 'native')).toBe(true);
    expect(state.adoptingSessionId).toBe('s2');
  });
});
