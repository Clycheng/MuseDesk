import { describe, expect, it } from 'vitest';
import {
  type AccountPoolItem,
  type AccountPoolSnapshot,
  COPY_FEEDBACK_MS,
  countAccountsForEngine,
  filterAccountsByEngine,
  mapAccountActionResult,
  PROBE_TIMEOUT_MS,
  validateNewAccountName,
} from './accountsModalLogic';

const pickZh = (zh: string, _en: string) => zh;
const pickEn = (_zh: string, en: string) => en;

const sampleAccounts: AccountPoolItem[] = [
  {
    id: 'codex_1', engine: 'codex', name: 'Default', isDefault: true, active: true,
    loggedIn: true, usedPercent: 30, hasQuota: true, loginCmd: 'codex login',
  },
  {
    id: 'codex_2', engine: 'codex', name: 'Backup', isDefault: false, active: false,
    loggedIn: true, usedPercent: 10, hasQuota: true, loginCmd: 'codex login',
  },
  {
    id: 'claude_1', engine: 'claude', name: 'Work', isDefault: false, active: true,
    loggedIn: false, usedPercent: 0, hasQuota: false, loginCmd: 'claude login',
  },
];

const snapshot: AccountPoolSnapshot = {
  autoRotate: true,
  activeByEngine: { codex: 'codex_1', claude: 'claude_1' },
  accounts: sampleAccounts,
};

describe('accountsModalLogic (pure Node)', () => {
  it('filters and counts accounts strictly by engine and handles null snapshots', () => {
    expect(filterAccountsByEngine(null, 'Codex')).toEqual([]);
    expect(countAccountsForEngine(null, 'Claude')).toBe(0);

    expect(filterAccountsByEngine(snapshot, 'Codex').map((a) => a.id)).toEqual(['codex_1', 'codex_2']);
    expect(countAccountsForEngine(snapshot, 'Codex')).toBe(2);
    expect(countAccountsForEngine(snapshot, 'Claude')).toBe(1);
    expect(countAccountsForEngine(snapshot, 'Antigravity')).toBe(0);
  });

  it('validates and trims new account nicknames with localized error feedback', () => {
    const emptyZh = validateNewAccountName('   ', pickZh);
    expect(emptyZh.ok).toBe(false);
    if (!emptyZh.ok) {
      expect(emptyZh.feedback.kind).toBe('err');
      expect(emptyZh.feedback.text).toContain('别名');
    }

    const emptyEn = validateNewAccountName('', pickEn);
    expect(emptyEn.ok).toBe(false);
    if (!emptyEn.ok) expect(emptyEn.feedback.text).toContain('nickname');

    const valid = validateNewAccountName('  公司备用号  ', pickZh);
    expect(valid).toEqual({ ok: true, name: '公司备用号' });
  });

  it('maps accounts.action.result error, created loginCmd, and standard update payloads', () => {
    const errCustom = mapAccountActionResult({ ok: false, error: 'duplicate name' }, pickZh);
    expect(errCustom).toEqual({ ok: false, feedback: { kind: 'err', text: 'duplicate name' } });

    const errFallback = mapAccountActionResult(undefined, pickEn);
    expect(errFallback).toEqual({
      ok: false,
      feedback: { kind: 'err', text: 'Could not update account. Check your host connection and try again.' },
    });

    const created = mapAccountActionResult({ ok: true, loginCmd: 'CODEX_HOME=~/p codex login' }, pickZh);
    expect(created.ok).toBe(true);
    expect(created.feedback.kind).toBe('ok');
    expect(created.feedback.text).toContain('独立账号槽位');

    const updated = mapAccountActionResult({ ok: true }, pickEn);
    expect(updated.ok).toBe(true);
    expect(updated.feedback.kind).toBe('ok');
    expect(updated.feedback.text).toContain('Account updated');

    expect(PROBE_TIMEOUT_MS).toBe(12000);
    expect(COPY_FEEDBACK_MS).toBe(1600);
  });
});
