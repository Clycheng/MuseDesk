import { Check, Copy, Loader2, RefreshCw, Terminal, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { AccountPoolItem } from './AccountsModal';

export interface AccountPoolCardProps {
  acct: AccountPoolItem;
  engineFullName: string;
  probing: boolean;
  copiedId: string;
  onSetActive: (accountId: string) => void;
  onProbe: (accountId: string) => void;
  onCopy: (id: string, text: string) => void;
  onRequestDelete: (acct: AccountPoolItem) => void;
}

export function AccountPoolCard({
  acct,
  engineFullName,
  probing,
  copiedId,
  onSetActive,
  onProbe,
  onCopy,
  onRequestDelete,
}: AccountPoolCardProps) {
  const { pick } = useT();
  const rem = acct.hasQuota ? Math.max(0, Math.min(100, Math.round(100 - acct.usedPercent))) : null;
  const depleted = rem !== null && rem <= 5;

  return (
    <div
      className={`rounded-2xl border p-4 transition ${
        acct.active
          ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)]/30 shadow-xs'
          : 'border-[var(--sep)] bg-[var(--fill-2)]/55'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                !acct.loggedIn ? 'bg-amber-400' : depleted ? 'bg-red-500' : 'bg-emerald-500'
              }`}
            />
            <span className="text-sm font-bold text-[var(--ink)]">
              {acct.isDefault ? pick('默认账号（本机原生）', 'Default (Native Login)') : acct.name}
            </span>
            {acct.active && (
              <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-semibold text-white">
                {pick('当前使用中', 'Active')}
              </span>
            )}
            {!acct.loggedIn && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                {pick('待登录', 'Needs Login')}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[var(--ink-2)]">
            <span>
              {acct.accountLabel ||
                (acct.loggedIn
                  ? pick(`${engineFullName} 已授权`, `${engineFullName} Signed In`)
                  : pick('尚未在目标电脑完成该槽位登录', 'Not signed in yet'))}
            </span>
            {acct.planLabel && (
              <span className="rounded-md bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] font-semibold">
                {acct.planLabel}
              </span>
            )}
          </div>

          {/* Live remaining quota bar */}
          {acct.loggedIn && rem !== null && (
            <div className="mt-2.5 max-w-[320px]">
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold">
                <span className={depleted ? 'text-red-500' : 'text-[var(--ink-2)]'}>
                  {depleted
                    ? pick('额度已耗尽 (0% 剩余)', 'Quota depleted (0% left)')
                    : pick(`剩余可用额度 ${rem}%`, `${rem}% remaining`)}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
                <div
                  className={`h-full rounded-full transition-all ${
                    rem <= 10 ? 'bg-red-500' : rem <= 25 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.max(3, rem)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex shrink-0 items-center gap-1.5">
          {!acct.active && acct.loggedIn && (
            <button
              type="button"
              onClick={() => onSetActive(acct.id)}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110"
            >
              {pick('切换使用', 'Use This')}
            </button>
          )}
          {!acct.isDefault && (
            <button
              type="button"
              onClick={() => onRequestDelete(acct)}
              title={pick('移除账号槽位', 'Remove account')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-3)] transition hover:bg-red-500/12 hover:text-red-500"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Guided isolated login helper when not logged in yet */}
      {!acct.loggedIn && (
        <div className="mt-3 space-y-2 rounded-xl bg-[var(--surface-solid)] p-3 ring-1 ring-black/6 dark:ring-white/8">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--ink)]">
            <Terminal size={12} className="text-[var(--accent)]" />
            <span>
              {pick(
                '在你的电脑终端粘贴执行下方命令完成登录（独立目录隔离，绝不覆盖默认账号）：',
                'Run this command on your host terminal to sign in (strictly isolated from your default login):',
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#12141c] px-3 py-2 text-[11.5px] text-zinc-100">
            <code className="min-w-0 flex-1 overflow-x-auto font-mono whitespace-nowrap">{acct.loginCmd}</code>
            <button
              type="button"
              onClick={() => onCopy(acct.id, acct.loginCmd)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/20"
            >
              {copiedId === acct.id ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
              {copiedId === acct.id ? pick('已复制', 'Copied') : pick('复制', 'Copy')}
            </button>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={probing}
              onClick={() => onProbe(acct.id)}
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-[11.5px] font-semibold text-[var(--accent)] hover:brightness-95"
            >
              {probing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
              {pick('我已登录，立即检测', 'I’ve logged in — Verify')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
