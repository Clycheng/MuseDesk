import { describe, expect, it } from 'vitest';
import type { LogEntry } from './api';
import {
  extractErrorMessage,
  formatLogTime,
  formatUptime,
  mergeLogEntry,
  mergeLogSnapshot,
  validateHostName,
  validatePairingCode,
  validateServerUrl,
} from './validation';

describe('validateServerUrl', () => {
  it('accepts https URLs and normalizes origin', () => {
    expect(validateServerUrl(' https://musedesk.cc/app/ ')).toEqual({
      ok: true,
      value: 'https://musedesk.cc',
    });
    expect(validateServerUrl('https://relay.example.com:8443/path')).toEqual({
      ok: true,
      value: 'https://relay.example.com:8443',
    });
  });

  it('accepts loopback http URLs for local dev', () => {
    expect(validateServerUrl('http://127.0.0.1:8080')).toEqual({
      ok: true,
      value: 'http://127.0.0.1:8080',
    });
    expect(validateServerUrl('http://localhost:3000/app')).toEqual({
      ok: true,
      value: 'http://localhost:3000',
    });
    expect(validateServerUrl('http://[::1]:8080')).toEqual({
      ok: true,
      value: 'http://[::1]:8080',
    });
  });

  it('rejects non-loopback http, dangerous schemes, and embedded credentials', () => {
    expect(validateServerUrl('')).toMatchObject({ ok: false });
    expect(validateServerUrl('http://musedesk.cc')).toMatchObject({ ok: false });
    expect(validateServerUrl('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(validateServerUrl('file:///etc/passwd')).toMatchObject({ ok: false });
    expect(validateServerUrl('https://user:pass@musedesk.cc')).toMatchObject({ ok: false });
  });
});

describe('validatePairingCode & validateHostName', () => {
  it('validates pairing code format and blocks CLI flag injection', () => {
    expect(validatePairingCode(' A1B2C3D4 ')).toEqual({ ok: true, value: 'A1B2C3D4' });
    expect(validatePairingCode('ab_12-CD')).toEqual({ ok: true, value: 'ab_12-CD' });
    expect(validatePairingCode('123')).toMatchObject({ ok: false });
    expect(validatePairingCode('--help')).toMatchObject({ ok: false });
    expect(validatePairingCode('ABCD EFGH')).toMatchObject({ ok: false });
  });

  it('validates optional host name safely', () => {
    expect(validateHostName('   ')).toEqual({ ok: true, value: undefined });
    expect(validateHostName(' 办公室 MacBook ')).toEqual({ ok: true, value: '办公室 MacBook' });
    expect(validateHostName('-flag')).toMatchObject({ ok: false });
    expect(validateHostName('a'.repeat(65))).toMatchObject({ ok: false });
    expect(validateHostName('bad\nname')).toMatchObject({ ok: false });
  });
});

describe('formatting & log ring buffer helpers', () => {
  it('formats uptime and log timestamps cleanly', () => {
    expect(formatUptime(12)).toBe('12 秒');
    expect(formatUptime(125)).toBe('2 分 5 秒');
    expect(formatUptime(3660)).toBe('1 小时 1 分');
    expect(formatLogTime(0)).toBe('--:--:--');
    expect(formatLogTime(1735540000000)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('deduplicates and caps log entries', () => {
    const mk = (seq: number): LogEntry => ({ seq, tsMs: 1000 + seq, stream: 'stdout', line: `L${seq}` });
    let list: LogEntry[] = [mk(1), mk(2)];
    list = mergeLogEntry(list, mk(2), 3);
    expect(list.map((x) => x.seq)).toEqual([1, 2]);

    list = mergeLogEntry(list, mk(3), 3);
    list = mergeLogEntry(list, mk(4), 3);
    expect(list.map((x) => x.seq)).toEqual([2, 3, 4]);

    const merged = mergeLogSnapshot([mk(4), mk(5)], [mk(2), mk(3), mk(4)], 3);
    expect(merged.map((x) => x.seq)).toEqual([3, 4, 5]);
  });

  it('extracts error messages from string, Error, or unknown', () => {
    expect(extractErrorMessage('配对码已过期')).toBe('配对码已过期');
    expect(extractErrorMessage(new Error('network down'))).toBe('network down');
    expect(extractErrorMessage(null)).toBe('操作失败，请稍后重试');
  });
});
