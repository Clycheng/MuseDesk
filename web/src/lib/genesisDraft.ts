export const GENESIS_MAX_FILES = 5;
export const GENESIS_MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const GENESIS_MAX_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MiB
export const GENESIS_CHUNK_BYTES = 512 * 1024; // 512 KiB
export const GENESIS_ALLOWED_EXTENSIONS = ['.md', '.txt', '.csv', '.tsv', '.json', '.docx', '.pdf'] as const;
export const GENESIS_ACCEPT_ATTR = GENESIS_ALLOWED_EXTENSIONS.join(',');
export const GENESIS_DRAFT_STORAGE_KEY = 'musedesk.genesis.draft.v1';

export interface GenesisPendingFile {
  id: string;
  file: File;
  name: string;
  size: number;
  ext: string;
}

export interface GenesisFileValidationError {
  code: 'unsupported_ext' | 'single_too_large' | 'too_many_files' | 'total_too_large';
  fileName?: string;
}

export interface GenesisFileValidationResult {
  accepted: GenesisPendingFile[];
  errors: GenesisFileValidationError[];
}

export function getFileExtension(name: string): string {
  const clean = String(name || '').trim();
  const idx = clean.lastIndexOf('.');
  if (idx < 0 || idx === clean.length - 1) return '';
  return clean.slice(idx).toLowerCase();
}

export function isSupportedGenesisExt(ext: string): boolean {
  return (GENESIS_ALLOWED_EXTENSIONS as readonly string[]).includes(ext.toLowerCase());
}

export function formatGenesisFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 100 * 1024 ? 0 : 1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Validates incoming files against the 5-file / 10 MiB per-file / 25 MiB total / 7-ext whitelist rules.
 * Preserves all already-accepted files and only rejects violating incoming items.
 */
export function validateGenesisFiles(
  existing: Array<{ name: string; size: number }>,
  incoming: Array<{ name: string; size: number; file?: File }>,
): GenesisFileValidationResult {
  const accepted: GenesisPendingFile[] = [];
  const errors: GenesisFileValidationError[] = [];

  let count = existing.length;
  let totalBytes = existing.reduce((sum, f) => sum + (f.size || 0), 0);

  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i];
    const name = String(item.name || '').trim() || `file_${i + 1}`;
    const size = Number(item.size || 0);
    const ext = getFileExtension(name);

    if (!isSupportedGenesisExt(ext)) {
      errors.push({ code: 'unsupported_ext', fileName: name });
      continue;
    }
    if (size <= 0 || size > GENESIS_MAX_SINGLE_FILE_BYTES) {
      errors.push({ code: 'single_too_large', fileName: name });
      continue;
    }
    if (count >= GENESIS_MAX_FILES) {
      errors.push({ code: 'too_many_files', fileName: name });
      continue;
    }
    if (totalBytes + size > GENESIS_MAX_TOTAL_BYTES) {
      errors.push({ code: 'total_too_large', fileName: name });
      continue;
    }

    count += 1;
    totalBytes += size;
    accepted.push({
      id: `gf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}_${i}`,
      file: (item.file as File) ?? (item as unknown as File),
      name,
      size,
      ext,
    });
  }

  return { accepted, errors };
}

export function formatGenesisFileError(err: GenesisFileValidationError, locale: string): string {
  const zh = locale === 'zh-CN';
  const name = err.fileName || '';
  switch (err.code) {
    case 'too_many_files':
      return zh
        ? '最多附加 5 份资料，请先移除不需要的文件。'
        : 'You can attach up to 5 files. Remove one before adding more.';
    case 'single_too_large':
      return zh
        ? `「${name}」超过 10 MB 上限，请拆分后再试。`
        : `"${name}" exceeds the 10 MB per-file limit.`;
    case 'total_too_large':
      return zh
        ? '所选资料总计超过 25 MB 上限，请精简后再试。'
        : 'Total file size exceeds the 25 MB limit.';
    case 'unsupported_ext':
    default:
      return zh
        ? `「${name}」暂不支持，请使用 .md、.txt、.csv、.tsv、.json、.docx 或 .pdf 文件。`
        : `"${name}" isn't supported. Use .md, .txt, .csv, .tsv, .json, .docx, or .pdf.`;
  }
}

export function loadGenesisDraft(hostId: string, scope = 'create'): string {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return '';
    const raw = window.sessionStorage.getItem(GENESIS_DRAFT_STORAGE_KEY);
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, string>;
    return typeof map[`${hostId}:${scope}`] === 'string' ? map[`${hostId}:${scope}`] : '';
  } catch {
    return '';
  }
}

export function saveGenesisDraft(hostId: string, text: string, scope = 'create'): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const raw = window.sessionStorage.getItem(GENESIS_DRAFT_STORAGE_KEY);
    const map: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const key = `${hostId}:${scope}`;
    if (text.trim()) {
      map[key] = text;
    } else {
      delete map[key];
    }
    window.sessionStorage.setItem(GENESIS_DRAFT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage failures
  }
}

export function clearGenesisDraft(hostId: string, scope = 'create'): void {
  saveGenesisDraft(hostId, '', scope);
}

export async function fileToChunkBase64(
  file: File,
  chunkIndex: number,
  chunkSize = GENESIS_CHUNK_BYTES,
): Promise<string> {
  const start = chunkIndex * chunkSize;
  const end = Math.min(file.size, start + chunkSize);
  const blob = file.slice(start, end);
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
