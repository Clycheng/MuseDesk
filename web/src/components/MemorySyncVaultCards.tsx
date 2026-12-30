import { CheckCircle2, Cloud, Laptop } from 'lucide-react';
import { formatBytes, formatTime, type SyncStatusSnapshot, type VaultStats } from './memorySyncTypes';

function StatChips({ stats, pick }: { stats?: VaultStats; pick: (zh: string, en: string) => string }) {
  if (!stats) return null;
  const items = [
    { label: 'Agents', val: stats.agents },
    { label: pick('会话', 'Threads'), val: stats.threads },
    { label: pick('消息', 'Messages'), val: stats.messages },
    { label: pick('文档', 'Docs'), val: stats.docs },
    { label: pick('核心记忆', 'Memory'), val: stats.memoryItems },
  ];
  return (
    <div className="mt-3 grid grid-cols-5 gap-1.5">
      {items.map((it) => (
        <div key={it.label} className="rounded-xl bg-[var(--fill-2)] px-2 py-1.5 text-center">
          <div className="text-sm font-semibold tabular-nums text-[var(--ink)]">{it.val ?? 0}</div>
          <div className="text-[10px] text-[var(--ink-3)]">{it.label}</div>
        </div>
      ))}
    </div>
  );
}

export function MemorySyncVaultCards({
  status,
  hostName,
  pick,
}: {
  status: SyncStatusSnapshot | null;
  hostName?: string;
  pick: (zh: string, en: string) => string;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {/* Local Host Card */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
            <Laptop size={15} className="text-sky-500" />
            {pick('本机工作记忆', 'This Computer')}
          </div>
          <span className="max-w-[120px] truncate rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
            {status?.hostName || hostName || 'Local'}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[var(--ink-3)]">
          {status?.lastPushAt
            ? pick(`上次备份：${formatTime(status.lastPushAt)}`, `Last pushed: ${formatTime(status.lastPushAt)}`)
            : pick('尚未从此主机推送备份', 'Not yet backed up from this host')}
        </div>
        <StatChips stats={status?.local} pick={pick} />
      </div>

      {/* Cloud Ciphertext Vault Card */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
            <Cloud size={15} className="text-indigo-500" />
            {pick('云端加密保险箱', 'Encrypted Vault')}
          </div>
          {status?.cloud?.exists ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 size={11} />
              {formatBytes(status.cloud.sizeBytes)}
            </span>
          ) : (
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] text-[var(--ink-3)]">
              {pick('暂无备份', 'Empty')}
            </span>
          )}
        </div>
        {status?.cloud?.error ? (
          <div className="mt-2 rounded-xl bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-300">
            {status.cloud.error}
          </div>
        ) : status?.cloud?.exists ? (
          <>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">
              {pick(
                `来源：${status.cloud.sourceHost || '未知主机'} · ${formatTime(status.cloud.updatedAt)}`,
                `From: ${status.cloud.sourceHost || 'Unknown'} · ${formatTime(status.cloud.updatedAt)}`,
              )}
            </div>
            <StatChips stats={status.cloud.stats} pick={pick} />
          </>
        ) : (
          <p className="mt-3 text-xs leading-relaxed text-[var(--ink-3)]">
            {pick(
              '在旧电脑输入同步口令并点击「加密备份到云端」，即可将全部 Agent、对话历史、核心记忆和共享文档打包为 <1 MB 密文，换电脑后一键还原。',
              'Set a passphrase on your current machine and click Encrypt & Backup. All agents, chats, memory items, and docs are sealed into a tiny ciphertext blob.',
            )}
          </p>
        )}
      </div>
    </div>
  );
}
