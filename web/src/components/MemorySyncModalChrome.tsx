import { Cloud, Lock, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import type { SyncPickFn } from './memorySyncModalLogic';

export interface MemorySyncModalHeaderProps {
  loading: boolean;
  busy: boolean;
  pick: SyncPickFn;
  onRefresh: () => void;
  onClose: () => void;
}

export function MemorySyncModalHeader({ loading, busy, pick, onRefresh, onClose }: MemorySyncModalHeaderProps) {
  return (
    <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
          <Cloud size={20} />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-[var(--ink)]">{pick('跨电脑工作记忆同步', 'Cross-Host Memory Sync')}</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <Lock size={10} />
              AES-256-GCM
            </span>
          </div>
          <p className="text-xs text-[var(--ink-3)]">
            {pick('端到端加密换机与多机接力 · 服务端仅暂存密文，绝不触碰明文与口令', 'End-to-end encrypted migration & multi-machine sync · Zero plaintext on server')}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || busy}
          title={pick('刷新状态', 'Refresh')}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--fill)] disabled:opacity-40"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--fill)] disabled:opacity-40"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

export interface MemorySyncModalFooterProps {
  cloudExists: boolean;
  busy: boolean;
  pick: SyncPickFn;
  onRequestDelete: () => void;
}

export function MemorySyncModalFooter({ cloudExists, busy, pick, onRequestDelete }: MemorySyncModalFooterProps) {
  return (
    <div className="flex items-center justify-between border-t border-[var(--line)] bg-[var(--surface)] px-6 py-3">
      <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
        <ShieldCheck size={13} className="text-emerald-500" />
        {pick('零知识架构 · 忘记口令服务端也无法代为解密', 'Zero-Knowledge · Server cannot decrypt without your passphrase')}
      </div>
      {cloudExists && (
        <button
          type="button"
          onClick={onRequestDelete}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-400"
        >
          <Trash2 size={13} />
          {pick('清除云端密文', 'Delete Cloud Ciphertext')}
        </button>
      )}
    </div>
  );
}
