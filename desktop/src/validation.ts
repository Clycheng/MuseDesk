import type { LogEntry } from './api';

export const DEFAULT_SERVER_URL = 'https://musedesk.cc';
export const MAX_LOG_ENTRIES = 200;

export type ValidationResult<T = string> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const PAIRING_CODE_RE = /^[A-Za-z0-9_-]+$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validates and canonicalizes a MuseDesk server URL, mirroring Rust `config::validate_server_url`.
 */
export function validateServerUrl(raw: string): ValidationResult<string> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: '服务器地址不能为空' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '服务器地址格式无效' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '服务器地址不能包含账号或密码' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { ok: false, error: '服务器地址缺少主机名' };
  }

  if (parsed.protocol === 'https:') {
    return { ok: true, value: parsed.origin };
  }

  if (parsed.protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(host)) {
      return {
        ok: false,
        error: '公网地址必须使用 https://（仅本机联调允许 http://127.0.0.1 或 http://localhost）',
      };
    }
    return { ok: true, value: parsed.origin };
  }

  const scheme = parsed.protocol.replace(/:$/, '');
  return {
    ok: false,
    error: `不支持 "${scheme}://" 协议，请使用 https:// 或本机 http://127.0.0.1`,
  };
}

/**
 * Validates pairing code input before IPC invoke, mirroring Rust `validate_pairing_code`.
 */
export function validatePairingCode(raw: string): ValidationResult<string> {
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 32) {
    return { ok: false, error: '配对码长度应为 4–32 位（通常为 8 位字符）' };
  }
  if (trimmed.startsWith('-')) {
    return { ok: false, error: '配对码不能以 "-" 开头' };
  }
  if (!PAIRING_CODE_RE.test(trimmed)) {
    return { ok: false, error: '配对码仅支持字母、数字、短横线或下划线' };
  }
  return { ok: true, value: trimmed };
}

/**
 * Validates optional host display name before IPC invoke, mirroring Rust `validate_host_name`.
 */
export function validateHostName(raw: string): ValidationResult<string | undefined> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: undefined };
  }
  if (trimmed.startsWith('-')) {
    return { ok: false, error: '设备名称不能以 "-" 开头' };
  }
  if ([...trimmed].length > 64) {
    return { ok: false, error: '设备名称不能超过 64 个字' };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: '设备名称不能包含不可见控制字符' };
  }
  return { ok: true, value: trimmed };
}

export function formatUptime(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  if (safe < 60) {
    return `${safe} 秒`;
  }
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const remSecs = safe % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours} 小时 ${mins} 分` : `${hours} 小时`;
  }
  return remSecs > 0 ? `${mins} 分 ${remSecs} 秒` : `${mins} 分`;
}

export function formatLogTime(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    return '--:--:--';
  }
  const date = new Date(tsMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim();
    }
  }
  return '操作失败，请稍后重试';
}

export function mergeLogEntry(
  prev: LogEntry[],
  incoming: LogEntry,
  maxEntries = MAX_LOG_ENTRIES,
): LogEntry[] {
  if (prev.some((item) => item.seq === incoming.seq)) {
    return prev;
  }
  const next = [...prev, incoming];
  if (next.length <= maxEntries) {
    return next;
  }
  return next.slice(next.length - maxEntries);
}

export function mergeLogSnapshot(
  prev: LogEntry[],
  snapshot: LogEntry[],
  maxEntries = MAX_LOG_ENTRIES,
): LogEntry[] {
  const bySeq = new Map<number, LogEntry>();
  for (const item of snapshot) {
    bySeq.set(item.seq, item);
  }
  for (const item of prev) {
    bySeq.set(item.seq, item);
  }
  const merged = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  if (merged.length <= maxEntries) {
    return merged;
  }
  return merged.slice(merged.length - maxEntries);
}
