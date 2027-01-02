import type { AutopilotConstitutionDoc, AutopilotConstitutionErrorCode } from '@/types/musedesk';

export const MAX_AUTOPILOT_CONSTITUTION_BYTES = 32 * 1024;
export const AUTOPILOT_CONSTITUTION_TIMEOUT_MS = 6000;

const UTF8_ENCODER = new TextEncoder();
const VALID_ERROR_CODES = new Set<AutopilotConstitutionErrorCode>([
  'conflict', 'truncated', 'too_large', 'invalid_path', 'invalid_utf8', 'not_found',
]);

const ERROR_MESSAGES: Record<AutopilotConstitutionErrorCode, [string, string]> = {
  conflict: [
    '磁盘文件已被其他端修改，未覆盖写入；请点击「一键重载最新版」后再保存。',
    'File changed on disk and was not overwritten. Click Reload Latest before saving.',
  ],
  truncated: [
    '文件超过 32 KiB 上限，已切换只读预览，请在本地编辑器修改。',
    'File exceeds the 32 KiB limit; read-only preview only. Edit it locally.',
  ],
  too_large: [
    '正文超过 32 KiB（32,768 B）上限，请精简后再保存。',
    'Content exceeds the 32 KiB (32,768 B) limit. Shorten it before saving.',
  ],
  invalid_path: [
    '宪法路径不合法或越出工作区沙箱，已拒绝读写。',
    'Constitution path is invalid or outside the workspace sandbox.',
  ],
  invalid_utf8: [
    '文件或正文包含非法 UTF-8 内容，无法读取或保存。',
    'File or content is not valid UTF-8.',
  ],
  not_found: [
    '未找到对应的自由群或目标宪法文件。',
    'Free group or target constitution file was not found.',
  ],
};

export function measureUtf8Bytes(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

export function formatAutopilotConstitutionBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
  return `${safe.toLocaleString('en-US')} / ${MAX_AUTOPILOT_CONSTITUTION_BYTES.toLocaleString('en-US')} B`;
}

export function parseAutopilotConstitutionDoc(
  raw: unknown,
  scopedThreadId: string,
  nowMs = Date.now(),
): AutopilotConstitutionDoc | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const tid = scopedThreadId.trim();
  const obj = raw as Record<string, unknown>;
  const action = obj.action === 'read' || obj.action === 'save' ? obj.action : null;
  if (!tid || !action) return null;

  const rawCode = typeof obj.errorCode === 'string' ? (obj.errorCode.trim() as AutopilotConstitutionErrorCode) : undefined;
  const errorCode = rawCode && VALID_ERROR_CODES.has(rawCode) ? rawCode : undefined;
  const error = typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : undefined;
  return {
    threadId: tid,
    constitutionPath: typeof obj.constitutionPath === 'string' ? obj.constitutionPath.trim() : '',
    found: Boolean(obj.found),
    content: typeof obj.content === 'string' ? obj.content : '',
    sha256: typeof obj.sha256 === 'string' ? obj.sha256.trim() : '',
    sizeBytes: typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes) && obj.sizeBytes >= 0 ? Math.floor(obj.sizeBytes) : 0,
    truncated: Boolean(obj.truncated),
    action,
    saved: Boolean(obj.saved),
    ...(errorCode ? { errorCode } : {}),
    ...(error ? { error } : {}),
    updatedAtMs: Number.isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs) : Date.now(),
  };
}

export function matchesConstitutionDocPath(
  doc: AutopilotConstitutionDoc | null | undefined,
  targetPath: string,
): doc is AutopilotConstitutionDoc {
  return Boolean(doc && (!doc.constitutionPath || doc.constitutionPath === targetPath));
}

export function formatAutopilotConstitutionError(
  errorCode: AutopilotConstitutionErrorCode | undefined,
  fallbackError: string | undefined,
  isZh: boolean,
): string {
  if (errorCode && ERROR_MESSAGES[errorCode]) {
    return ERROR_MESSAGES[errorCode][isZh ? 0 : 1];
  }
  const trimmed = fallbackError?.trim();
  if (trimmed) return trimmed;
  return isZh ? '操作失败，请稍后重试。' : 'Operation failed. Please try again.';
}
