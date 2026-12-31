import { MAX_UPLOAD_FILE_BYTES, UPLOAD_CHUNK_BYTES, UPLOAD_SINGLE_FRAME_MAX } from '@/lib/workspaceFiles';
import { hostWS } from '@/lib/ws';
import { arrayBufferToBase64, pendingUploads, type PendingUploadSession } from '@/stores/slices/storeHelpers';
import type { UploadLocalFileResult } from '@/stores/slices/types';

export interface UploadLocalFileOptions {
  workspacePath?: string;
  onProgress?: (pct: number, chunked: boolean) => void;
}

export type ValidateLocalUploadResult =
  | { ok: true; cleanDir: string }
  | { ok: false; error: string };

const UPLOAD_TIMEOUT_MS = 60_000;

export function validateLocalUploadInput(dirPath: string, file: File | null | undefined): ValidateLocalUploadResult {
  const cleanDir = (dirPath || '').trim();
  if (!cleanDir) return { ok: false, error: '当前目录无效，请刷新后重试' };
  if (!file || file.size <= 0) return { ok: false, error: `「${file?.name || '文件'}」是空文件（0 B），已跳过` };
  if (file.size > MAX_UPLOAD_FILE_BYTES) return { ok: false, error: `「${file.name}」超过 25 MiB 上限，无法直传` };
  return { ok: true, cleanDir };
}

function clearUploadSession(reqId: string, sess: PendingUploadSession) {
  globalThis.clearTimeout(sess.timer);
  pendingUploads.delete(reqId);
}

export async function uploadLocalFileAction(
  dirPath: string,
  file: File,
  opts?: UploadLocalFileOptions,
): Promise<UploadLocalFileResult> {
  const check = validateLocalUploadInput(dirPath, file);
  if (!check.ok) return check;
  const { cleanDir } = check;

  const reqId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const workspacePath = opts?.workspacePath || '';
  const onProgress = opts?.onProgress;

  const armTimer = (sess: PendingUploadSession) => {
    globalThis.clearTimeout(sess.timer);
    sess.timer = globalThis.setTimeout(() => {
      if (pendingUploads.has(reqId)) {
        pendingUploads.delete(reqId);
        sess.onAck?.(-1, false, '上传超时，请检查主机连接后重试');
        sess.resolveResult({ ok: false, error: '上传超时，请检查主机连接后重试' });
      }
    }, UPLOAD_TIMEOUT_MS) as unknown as number;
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
        requestId: reqId, dirPath: cleanDir, workspacePath, fileName: file.name, size: file.size, dataBase64: b64,
      });
      if (!sent) {
        clearUploadSession(reqId, sess);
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
      clearUploadSession(reqId, sess);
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
      requestId: reqId, dirPath: cleanDir, workspacePath, fileName: file.name,
      totalSize: file.size, chunkIndex: idx, totalChunks, dataBase64: b64,
    });
    if (!sent) {
      clearUploadSession(reqId, sess);
      return { ok: false, error: '主机当前未在线，上传中断' };
    }
    const ack = await ackPromise;
    if (!ack.ok) {
      clearUploadSession(reqId, sess);
      return { ok: false, error: ack.error || '上传分片被主机拒绝' };
    }
    onProgress?.(Math.min(99, Math.round(((idx + 1) / totalChunks) * 100)), true);
  }
  return finalPromise;
}
