import { describe, expect, it } from 'vitest';
import {
  canSubmitSyncPassphrase,
  parseSyncStatusSnapshot,
  reduceMemorySyncEnvelope,
  validateSyncActionPassphrase,
} from './memorySyncModalLogic';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

describe('memorySyncModalLogic (pure Node)', () => {
  it('parses sync status snapshot with fallback hostName and default stats', () => {
    const empty = parseSyncStatusSnapshot({}, 'Fallback Mac');
    expect(empty.hostName).toBe('Fallback Mac');
    expect(empty.hasPassphrase).toBe(false);
    expect(empty.local).toEqual({ agents: 0, threads: 0, messages: 0, docs: 0, schedules: 0, memoryItems: 0 });
    expect(empty.cloud).toEqual({ exists: false });

    const populated = parseSyncStatusSnapshot(
      { hostName: 'Studio', hasPassphrase: true, autoSync: true, inSync: true, lastPushAt: 100, lastPullAt: 200, lastSha256: 'abc' },
      'Fallback',
    );
    expect(populated.hostName).toBe('Studio');
    expect(populated.hasPassphrase).toBe(true);
    expect(populated.autoSync).toBe(true);
    expect(populated.lastSha256).toBe('abc');
  });

  it('reduces all 5 sync WS envelopes and ignores unknown or malformed events', () => {
    expect(reduceMemorySyncEnvelope(null, 'Mac', zh)).toBeNull();
    expect(reduceMemorySyncEnvelope({ type: 'other.event', body: {} }, 'Mac', zh)).toBeNull();

    const statusEff = reduceMemorySyncEnvelope({ type: 'sync.status.result', body: { inSync: true } }, 'Mini', zh);
    expect(statusEff?.loading).toBe(false);
    expect(statusEff?.status?.hostName).toBe('Mini');

    const pushOk = reduceMemorySyncEnvelope({ type: 'sync.push.result', body: { ok: true, sizeBytes: 4096 } }, 'Mini', en);
    expect(pushOk?.busyAction).toBeNull();
    expect(pushOk?.clearPassphrase).toBe(true);
    expect(pushOk?.notice?.kind).toBe('ok');
    expect(pushOk?.notice?.text).toContain('4 KB');

    const pushErr = reduceMemorySyncEnvelope({ type: 'sync.push.result', body: { ok: false } }, 'Mini', zh);
    expect(pushErr?.notice).toEqual({ kind: 'err', text: '加密备份失败' });

    const pullOkEn = reduceMemorySyncEnvelope(
      {
        type: 'sync.pull.result',
        body: { ok: true, sourceHost: 'Old Mac', report: { agentsMerged: 1, threadsMerged: 2, messagesAdded: 3, docsMerged: 4, memoryItemsMerged: 5, workspacesRemapped: 2 } },
      },
      'Mini',
      en,
    );
    expect(pullOkEn?.clearPassphrase).toBe(true);
    expect(pullOkEn?.notice?.text).toContain('Restored from Old Mac');
    expect(pullOkEn?.notice?.text).toContain('2 repo paths auto-remapped');

    const pullErr = reduceMemorySyncEnvelope({ type: 'sync.pull.result', body: { ok: false } }, 'Mini', en);
    expect(pullErr?.notice?.text).toContain('check your passphrase');

    expect(reduceMemorySyncEnvelope({ type: 'sync.setAuto.result', body: { ok: true } }, 'Mini', zh)).toEqual({});
    expect(reduceMemorySyncEnvelope({ type: 'sync.setAuto.result', body: { ok: false, error: 'denied' } }, 'Mini', zh)).toEqual({
      notice: { kind: 'err', text: 'denied' },
    });

    const delOk = reduceMemorySyncEnvelope({ type: 'sync.deleteCloud.result', body: { ok: true } }, 'Mini', en);
    expect(delOk?.busyAction).toBeNull();
    expect(delOk?.notice?.kind).toBe('ok');
    const delErr = reduceMemorySyncEnvelope({ type: 'sync.deleteCloud.result', body: { ok: false } }, 'Mini', zh);
    expect(delErr?.notice).toEqual({ kind: 'err', text: '删除失败' });
  });

  it('validates passphrase prerequisites for push, pull, and auto-sync', () => {
    const saved = parseSyncStatusSnapshot({ hasPassphrase: true }, 'Mini');
    const unsaved = parseSyncStatusSnapshot({ hasPassphrase: false }, 'Mini');

    expect(canSubmitSyncPassphrase('   ', unsaved)).toBe(false);
    expect(canSubmitSyncPassphrase('secret', unsaved)).toBe(true);
    expect(canSubmitSyncPassphrase('', saved)).toBe(true);

    expect(validateSyncActionPassphrase('push', '', saved, zh)).toBeNull();
    expect(validateSyncActionPassphrase('push', '', unsaved, zh)?.text).toContain('请先输入一个同步口令');
    expect(validateSyncActionPassphrase('pull', '', unsaved, en)?.text).toContain('previous machine');
    expect(validateSyncActionPassphrase('auto', '', unsaved, zh)?.text).toContain('开启自动加密同步前');
  });
});
