import {
  formatBytes,
  type CloudVaultMeta,
  type SyncBusyAction,
  type SyncImportReport,
  type SyncNotice,
  type SyncStatusSnapshot,
  type VaultStats,
} from './memorySyncTypes';

export type SyncPickFn = (zh: string, en: string) => string;
export type SyncPassphraseAction = 'push' | 'pull' | 'auto';

export interface SyncEnvelopeEffect {
  loading?: boolean;
  status?: SyncStatusSnapshot;
  busyAction?: SyncBusyAction;
  clearPassphrase?: boolean;
  notice?: SyncNotice;
}

const EMPTY_LOCAL_STATS: VaultStats = { agents: 0, threads: 0, messages: 0, docs: 0, schedules: 0, memoryItems: 0 };

export function parseSyncStatusSnapshot(body: Record<string, unknown>, fallbackHostName?: string): SyncStatusSnapshot {
  return {
    hostName: (typeof body.hostName === 'string' && body.hostName) || fallbackHostName || '',
    hasPassphrase: Boolean(body.hasPassphrase),
    autoSync: Boolean(body.autoSync),
    lastPushAt: typeof body.lastPushAt === 'number' ? body.lastPushAt : undefined,
    lastPullAt: typeof body.lastPullAt === 'number' ? body.lastPullAt : undefined,
    lastSha256: typeof body.lastSha256 === 'string' ? body.lastSha256 : undefined,
    inSync: Boolean(body.inSync),
    local: (body.local as VaultStats | undefined) || EMPTY_LOCAL_STATS,
    cloud: (body.cloud as CloudVaultMeta | undefined) || { exists: false },
  };
}

export function reduceMemorySyncEnvelope(env: unknown, fallbackHostName: string | undefined, pick: SyncPickFn): SyncEnvelopeEffect | null {
  if (!env || typeof env !== 'object') return null;
  const record = env as { type?: unknown; body?: Record<string, unknown> };
  const b = record.body || {};
  const errStr = typeof b.error === 'string' && b.error ? b.error : '';

  if (record.type === 'sync.status.result') {
    return { loading: false, status: parseSyncStatusSnapshot(b, fallbackHostName) };
  }
  if (record.type === 'sync.push.result') {
    if (!b.ok) return { busyAction: null, notice: { kind: 'err', text: errStr || pick('加密备份失败', 'Encrypted push failed') } };
    const sizeText = formatBytes(typeof b.sizeBytes === 'number' ? b.sizeBytes : undefined);
    return {
      busyAction: null,
      clearPassphrase: true,
      notice: {
        kind: 'ok',
        text: pick(
          `已加密备份到云端（${sizeText} AES-256-GCM 密文）。现在可以在新电脑打开此面板点击「拉取并恢复」无缝接力！`,
          `Encrypted backup uploaded (${sizeText} AES-256-GCM ciphertext). Open this panel on your new computer and click Pull & Restore.`,
        ),
      },
    };
  }
  if (record.type === 'sync.pull.result') {
    if (!b.ok) return { busyAction: null, notice: { kind: 'err', text: errStr || pick('拉取解密失败，请核对同步口令', 'Pull/decrypt failed — check your passphrase') } };
    const rep = (b.report || {}) as SyncImportReport;
    const srcZh = (typeof b.sourceHost === 'string' && b.sourceHost) || '云端';
    const srcEn = (typeof b.sourceHost === 'string' && b.sourceHost) || 'cloud';
    return {
      busyAction: null,
      clearPassphrase: true,
      notice: {
        kind: 'ok',
        text: pick(
          `已从 ${srcZh} 解密恢复：${rep.agentsMerged || 0} 个 Agent · ${rep.threadsMerged || 0} 个会话 · 新增 ${rep.messagesAdded || 0} 条消息 · ${rep.docsMerged || 0} 份共享文档 · ${rep.memoryItemsMerged || 0} 条核心记忆${rep.workspacesRemapped ? `（自动重映射 ${rep.workspacesRemapped} 个仓库路径）` : ''}`,
          `Restored from ${srcEn}: ${rep.agentsMerged || 0} agents · ${rep.threadsMerged || 0} threads · +${rep.messagesAdded || 0} messages · ${rep.docsMerged || 0} docs · ${rep.memoryItemsMerged || 0} memory items${rep.workspacesRemapped ? ` (${rep.workspacesRemapped} repo paths auto-remapped)` : ''}`,
        ),
      },
    };
  }
  if (record.type === 'sync.setAuto.result') return !b.ok && errStr ? { notice: { kind: 'err', text: errStr } } : {};
  if (record.type === 'sync.deleteCloud.result') {
    return {
      busyAction: null,
      notice: b.ok
        ? { kind: 'ok', text: pick('云端加密密文已彻底删除（本机数据不受影响）。', 'Encrypted cloud vault deleted (local data untouched).') }
        : { kind: 'err', text: errStr || pick('删除失败', 'Delete failed') },
    };
  }
  return null;
}

export function canSubmitSyncPassphrase(passphrase: string, status: SyncStatusSnapshot | null): boolean {
  return passphrase.trim().length > 0 || Boolean(status?.hasPassphrase);
}

export function validateSyncActionPassphrase(
  action: SyncPassphraseAction,
  passphrase: string,
  status: SyncStatusSnapshot | null,
  pick: SyncPickFn,
): SyncNotice | null {
  if (canSubmitSyncPassphrase(passphrase, status)) return null;
  if (action === 'push') return { kind: 'err', text: pick('请先输入一个同步口令（用于本机 AES-256-GCM 加密）', 'Please enter a sync passphrase first') };
  if (action === 'pull') return { kind: 'err', text: pick('请输入你在旧电脑设置的同步口令以在本地解密', 'Enter the passphrase set on your previous machine to decrypt locally') };
  return { kind: 'err', text: pick('开启自动加密同步前，请先输入一次同步口令', 'Enter a passphrase before enabling auto-sync') };
}
