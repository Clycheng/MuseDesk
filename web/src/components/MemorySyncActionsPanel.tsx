import {
  AlertCircle,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { SyncBusyAction, SyncNotice, SyncStatusSnapshot } from './memorySyncTypes';

export interface MemorySyncActionsPanelProps {
  status: SyncStatusSnapshot | null;
  passphrase: string;
  showPass: boolean;
  savePass: boolean;
  busyAction: SyncBusyAction;
  notice: SyncNotice | null;
  pick: (zh: string, en: string) => string;
  onChangePassphrase: (value: string) => void;
  onToggleShowPass: () => void;
  onChangeSavePass: (checked: boolean) => void;
  onToggleAuto: () => void;
  onPush: () => void;
  onPull: () => void;
}

export function MemorySyncActionsPanel({
  status,
  passphrase,
  showPass,
  savePass,
  busyAction,
  notice,
  pick,
  onChangePassphrase,
  onToggleShowPass,
  onChangeSavePass,
  onToggleAuto,
  onPush,
  onPull,
}: MemorySyncActionsPanelProps) {
  return (
    <>
      {/* Passphrase + Auto-Sync Box */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
            <KeyRound size={14} className="text-sky-500" />
            {pick('端到端同步口令（Sync Passphrase）', 'End-to-End Sync Passphrase')}
          </label>
          {status?.hasPassphrase && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <ShieldCheck size={11} />
              {pick('本机已记住口令（留空直接复用）', 'Saved locally (leave blank to reuse)')}
            </span>
          )}
        </div>
        <div className="relative mt-2">
          <input
            type={showPass ? 'text' : 'password'}
            value={passphrase}
            onChange={(e) => onChangePassphrase(e.target.value)}
            placeholder={
              status?.hasPassphrase
                ? pick('已记住本机口令，可直接点下方同步；或输入新口令覆盖', 'Passphrase remembered — click sync below, or enter a new one')
                : pick('输入自定义口令（如：MyMacSync2026），两台电脑保持一致即可', 'Enter a passphrase (use the same one on both computers)')
            }
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface-solid)] py-2.5 pl-3.5 pr-10 text-sm text-[var(--ink)] outline-none transition focus:border-sky-500"
          />
          <button
            type="button"
            onClick={onToggleShowPass}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[var(--ink-3)] hover:text-[var(--ink)]"
            aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
          >
            {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-2)]">
            <input
              type="checkbox"
              checked={savePass}
              onChange={(e) => onChangeSavePass(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-sky-600"
            />
            {pick('仅在本机安全记住口令（~/.musedesk/data/sync.json，权限 0600）', 'Remember passphrase locally only (mode 0600)')}
          </label>

          <button
            type="button"
            onClick={onToggleAuto}
            disabled={!!busyAction}
            className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]"
          >
            <span>{pick('对话后自动加密备份', 'Auto-sync after chats')}</span>
            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${status?.autoSync ? 'bg-sky-500' : 'bg-[var(--fill)]'}`}>
              <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition ${status?.autoSync ? 'translate-x-4.5' : 'translate-x-1'}`} />
            </span>
          </button>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={onPush}
          disabled={!!busyAction}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 text-sm font-semibold text-white shadow-sm transition hover:opacity-92 disabled:opacity-50"
        >
          {busyAction === 'push' ? <Loader2 size={16} className="animate-spin" /> : <CloudUpload size={16} />}
          {pick('加密备份到云端', 'Encrypt & Backup to Cloud')}
        </button>
        <button
          type="button"
          onClick={onPull}
          disabled={!!busyAction || !status?.cloud?.exists}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--fill-2)] px-4 text-sm font-semibold text-[var(--ink)] transition hover:bg-[var(--fill)] disabled:opacity-45"
        >
          {busyAction === 'pull' ? <Loader2 size={16} className="animate-spin" /> : <CloudDownload size={16} />}
          {pick('从云端解密恢复到本机', 'Pull & Restore to This Host')}
        </button>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`flex items-start gap-2.5 rounded-2xl px-4 py-3 text-xs leading-relaxed ${
            notice.kind === 'ok'
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {notice.kind === 'ok' ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <AlertCircle size={15} className="mt-0.5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* How it works tips */}
      <div className="rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-[11px] leading-relaxed text-[var(--ink-2)]">
        <div className="font-semibold text-[var(--ink)]">{pick('换电脑无缝接力流程：', 'Zero-loss computer migration:')}</div>
        <ol className="mt-1 list-decimal space-y-0.5 pl-4">
          <li>
            {pick(
              '在当前 Mac mini 输入口令并点击「加密备份到云端」（全程在本地通过 PBKDF2 + AES-256-GCM 加密，服务器只存密文）。',
              'On your current computer, enter a passphrase and click Encrypt & Backup (PBKDF2 + AES-256-GCM locally; server stores ciphertext only).',
            )}
          </li>
          <li>
            {pick(
              '在新电脑配对同一个 MuseDesk 账号，打开本面板输入相同口令点击「解密恢复」。',
              'Pair your new computer to the same MuseDesk account, open this panel, enter the same passphrase, and click Pull & Restore.',
            )}
          </li>
          <li>
            {pick(
              'MuseDesk 会自动按 Git Remote 重映射本地代码目录，且首次对话自动触发 4 层上下文接力，Claude / Codex / Antigravity 直接接着干！',
              'MuseDesk auto-remaps workspace paths via Git remote URLs and bootstraps 4-layer context on the first turn across all engines.',
            )}
          </li>
        </ol>
      </div>
    </>
  );
}
