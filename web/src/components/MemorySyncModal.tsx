import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { hostWS } from '@/lib/ws';
import { APPLE_SPRING } from '@/lib/constants';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useT } from '@/lib/i18n';

interface VaultStats {
  agents: number;
  threads: number;
  messages: number;
  docs: number;
  schedules: number;
  memoryItems: number;
}

interface CloudVaultMeta {
  exists: boolean;
  sha256?: string;
  sourceHost?: string;
  sizeBytes?: number;
  updatedAt?: number;
  stats?: VaultStats;
  error?: string;
}

interface SyncStatusSnapshot {
  hostName: string;
  hasPassphrase: boolean;
  autoSync: boolean;
  lastPushAt?: number;
  lastPullAt?: number;
  lastSha256?: string;
  inSync: boolean;
  local: VaultStats;
  cloud: CloudVaultMeta;
}

interface SyncImportReport {
  agentsMerged: number;
  threadsMerged: number;
  messagesAdded: number;
  docsMerged: number;
  schedulesMerged: number;
  memoryItemsMerged: number;
  workspacesRemapped: number;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ms?: number): string {
  if (!ms || ms <= 0) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MemorySyncModal({
  open,
  onClose,
  hostName,
}: {
  open: boolean;
  onClose: () => void;
  hostName?: string;
}) {
  const { locale } = useT();
  const isZh = locale === 'zh-CN';
  const pick = (zh: string, en: string) => (isZh ? zh : en);

  const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'push' | 'pull' | 'delete' | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [savePass, setSavePass] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const requestStatus = () => {
    setLoading(true);
    hostWS.send('sync.status', '', '', {});
  };

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    requestStatus();

    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent).detail;
      if (!env || typeof env !== 'object') return;
      const b = env.body || {};

      if (env.type === 'sync.status.result') {
        setLoading(false);
        setStatus({
          hostName: b.hostName || hostName || '',
          hasPassphrase: Boolean(b.hasPassphrase),
          autoSync: Boolean(b.autoSync),
          lastPushAt: b.lastPushAt,
          lastPullAt: b.lastPullAt,
          lastSha256: b.lastSha256,
          inSync: Boolean(b.inSync),
          local: b.local || { agents: 0, threads: 0, messages: 0, docs: 0, schedules: 0, memoryItems: 0 },
          cloud: b.cloud || { exists: false },
        });
      } else if (env.type === 'sync.push.result') {
        setBusyAction(null);
        if (b.ok) {
          setPassphrase('');
          setNotice({
            kind: 'ok',
            text: pick(
              `已加密备份到云端（${formatBytes(b.sizeBytes)} AES-256-GCM 密文）。现在可以在新电脑打开此面板点击「拉取并恢复」无缝接力！`,
              `Encrypted backup uploaded (${formatBytes(b.sizeBytes)} AES-256-GCM ciphertext). Open this panel on your new computer and click Pull & Restore.`
            ),
          });
        } else {
          setNotice({ kind: 'err', text: b.error || pick('加密备份失败', 'Encrypted push failed') });
        }
      } else if (env.type === 'sync.pull.result') {
        setBusyAction(null);
        if (b.ok) {
          setPassphrase('');
          const rep = (b.report || {}) as SyncImportReport;
          setNotice({
            kind: 'ok',
            text: pick(
              `已从 ${b.sourceHost || '云端'} 解密恢复：${rep.agentsMerged || 0} 个 Agent · ${rep.threadsMerged || 0} 个会话 · 新增 ${rep.messagesAdded || 0} 条消息 · ${rep.docsMerged || 0} 份共享文档 · ${rep.memoryItemsMerged || 0} 条核心记忆${rep.workspacesRemapped ? `（自动重映射 ${rep.workspacesRemapped} 个仓库路径）` : ''}`,
              `Restored from ${b.sourceHost || 'cloud'}: ${rep.agentsMerged || 0} agents · ${rep.threadsMerged || 0} threads · +${rep.messagesAdded || 0} messages · ${rep.docsMerged || 0} docs · ${rep.memoryItemsMerged || 0} memory items${rep.workspacesRemapped ? ` (${rep.workspacesRemapped} repo paths auto-remapped)` : ''}`
            ),
          });
        } else {
          setNotice({ kind: 'err', text: b.error || pick('拉取解密失败，请核对同步口令', 'Pull/decrypt failed — check your passphrase') });
        }
      } else if (env.type === 'sync.setAuto.result') {
        if (!b.ok && b.error) {
          setNotice({ kind: 'err', text: b.error });
        }
      } else if (env.type === 'sync.deleteCloud.result') {
        setBusyAction(null);
        if (b.ok) {
          setNotice({ kind: 'ok', text: pick('云端加密密文已彻底删除（本机数据不受影响）。', 'Encrypted cloud vault deleted (local data untouched).') });
        } else {
          setNotice({ kind: 'err', text: b.error || pick('删除失败', 'Delete failed') });
        }
      }
    };

    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, hostName, isZh]);

  const canUsePass = passphrase.trim().length > 0 || Boolean(status?.hasPassphrase);

  const handlePush = () => {
    if (!canUsePass) {
      setNotice({ kind: 'err', text: pick('请先输入一个同步口令（用于本机 AES-256-GCM 加密）', 'Please enter a sync passphrase first') });
      return;
    }
    setNotice(null);
    setBusyAction('push');
    hostWS.send('sync.push', '', '', {
      passphrase: passphrase.trim(),
      savePassphrase: savePass,
    });
  };

  const handlePull = () => {
    if (!canUsePass) {
      setNotice({ kind: 'err', text: pick('请输入你在旧电脑设置的同步口令以在本地解密', 'Enter the passphrase set on your previous machine to decrypt locally') });
      return;
    }
    setNotice(null);
    setBusyAction('pull');
    hostWS.send('sync.pull', '', '', {
      passphrase: passphrase.trim(),
      savePassphrase: savePass,
    });
  };

  const handleToggleAuto = () => {
    const next = !status?.autoSync;
    if (next && !canUsePass) {
      setNotice({ kind: 'err', text: pick('开启自动加密同步前，请先输入一次同步口令', 'Enter a passphrase before enabling auto-sync') });
      return;
    }
    setNotice(null);
    hostWS.send('sync.setAuto', '', '', {
      autoSync: next,
      passphrase: passphrase.trim(),
    });
  };

  const handleDeleteCloud = () => {
    setConfirmDelete(false);
    setNotice(null);
    setBusyAction('delete');
    hostWS.send('sync.deleteCloud', '', '', {});
  };

  const renderStatChips = (s?: VaultStats) => {
    if (!s) return null;
    const items = [
      { label: 'Agents', val: s.agents },
      { label: pick('会话', 'Threads'), val: s.threads },
      { label: pick('消息', 'Messages'), val: s.messages },
      { label: pick('文档', 'Docs'), val: s.docs },
      { label: pick('核心记忆', 'Memory'), val: s.memoryItems },
    ];
    return (
      <div className="mt-3 grid grid-cols-5 gap-1.5">
        {items.map((it) => (
          <div
            key={it.label}
            className="rounded-xl bg-[var(--fill-2)] px-2 py-1.5 text-center"
          >
            <div className="text-sm font-semibold tabular-nums text-[var(--ink)]">{it.val ?? 0}</div>
            <div className="text-[10px] text-[var(--ink-3)]">{it.label}</div>
          </div>
        ))}
      </div>
    );
  };

  const modalContent = (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[76] flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busyAction) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={APPLE_SPRING}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[var(--line)] bg-[var(--surface-solid)] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
                  <Cloud size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-[var(--ink)]">
                      {pick('跨电脑工作记忆同步', 'Cross-Host Memory Sync')}
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <Lock size={10} />
                      AES-256-GCM
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-3)]">
                    {pick(
                      '端到端加密换机与多机接力 · 服务端仅暂存密文，绝不触碰明文与口令',
                      'End-to-end encrypted migration & multi-machine sync · Zero plaintext on server'
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={requestStatus}
                  disabled={loading || !!busyAction}
                  title={pick('刷新状态', 'Refresh')}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--fill)] disabled:opacity-40"
                >
                  <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={!!busyAction}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--fill)] disabled:opacity-40"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {/* Two Status Cards */}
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
                  {renderStatChips(status?.local)}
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
                          `From: ${status.cloud.sourceHost || 'Unknown'} · ${formatTime(status.cloud.updatedAt)}`
                        )}
                      </div>
                      {renderStatChips(status.cloud.stats)}
                    </>
                  ) : (
                    <p className="mt-3 text-xs leading-relaxed text-[var(--ink-3)]">
                      {pick(
                        '在旧电脑输入同步口令并点击「加密备份到云端」，即可将全部 Agent、对话历史、核心记忆和共享文档打包为 <1 MB 密文，换电脑后一键还原。',
                        'Set a passphrase on your current machine and click Encrypt & Backup. All agents, chats, memory items, and docs are sealed into a tiny ciphertext blob.'
                      )}
                    </p>
                  )}
                </div>
              </div>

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
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={
                      status?.hasPassphrase
                        ? pick('已记住本机口令，可直接点下方同步；或输入新口令覆盖', 'Passphrase remembered — click sync below, or enter a new one')
                        : pick('输入自定义口令（如：MyMacSync2026），两台电脑保持一致即可', 'Enter a passphrase (use the same one on both computers)')
                    }
                    className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface-solid)] py-2.5 pl-3.5 pr-10 text-sm text-[var(--ink)] outline-none transition focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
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
                      onChange={(e) => setSavePass(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-sky-600"
                    />
                    {pick('仅在本机安全记住口令（~/.musedesk/data/sync.json，权限 0600）', 'Remember passphrase locally only (mode 0600)')}
                  </label>

                  <button
                    type="button"
                    onClick={handleToggleAuto}
                    disabled={!!busyAction}
                    className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]"
                  >
                    <span>{pick('对话后自动加密备份', 'Auto-sync after chats')}</span>
                    <span
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                        status?.autoSync ? 'bg-sky-500' : 'bg-[var(--fill)]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition ${
                          status?.autoSync ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handlePush}
                  disabled={!!busyAction}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 text-sm font-semibold text-white shadow-sm transition hover:opacity-92 disabled:opacity-50"
                >
                  {busyAction === 'push' ? <Loader2 size={16} className="animate-spin" /> : <CloudUpload size={16} />}
                  {pick('加密备份到云端', 'Encrypt & Backup to Cloud')}
                </button>
                <button
                  type="button"
                  onClick={handlePull}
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
                  {notice.kind === 'ok' ? (
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                  ) : (
                    <AlertCircle size={15} className="mt-0.5 shrink-0" />
                  )}
                  <span>{notice.text}</span>
                </div>
              )}

              {/* How it works tips */}
              <div className="rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-[11px] leading-relaxed text-[var(--ink-2)]">
                <div className="font-semibold text-[var(--ink)]">
                  {pick('换电脑无缝接力流程：', 'Zero-loss computer migration:')}
                </div>
                <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                  <li>
                    {pick(
                      '在当前 Mac mini 输入口令并点击「加密备份到云端」（全程在本地通过 PBKDF2 + AES-256-GCM 加密，服务器只存密文）。',
                      'On your current computer, enter a passphrase and click Encrypt & Backup (PBKDF2 + AES-256-GCM locally; server stores ciphertext only).'
                    )}
                  </li>
                  <li>
                    {pick(
                      '在新电脑配对同一个 MuseDesk 账号，打开本面板输入相同口令点击「解密恢复」。',
                      'Pair your new computer to the same MuseDesk account, open this panel, enter the same passphrase, and click Pull & Restore.'
                    )}
                  </li>
                  <li>
                    {pick(
                      'MuseDesk 会自动按 Git Remote 重映射本地代码目录，且首次对话自动触发 4 层上下文接力，Claude / Codex / Antigravity 直接接着干！',
                      'MuseDesk auto-remaps workspace paths via Git remote URLs and bootstraps 4-layer context on the first turn across all engines.'
                    )}
                  </li>
                </ol>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-[var(--line)] bg-[var(--surface)] px-6 py-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                <ShieldCheck size={13} className="text-emerald-500" />
                {pick('零知识架构 · 忘记口令服务端也无法代为解密', 'Zero-Knowledge · Server cannot decrypt without your passphrase')}
              </div>
              {status?.cloud?.exists && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  disabled={!!busyAction}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-400"
                >
                  <Trash2 size={13} />
                  {pick('清除云端密文', 'Delete Cloud Ciphertext')}
                </button>
              )}
            </div>
          </motion.div>

          <ConfirmDialog
            open={confirmDelete}
            tone="danger"
            title={pick('清除云端加密备份？', 'Delete Encrypted Cloud Vault?')}
            description={pick(
              '仅删除云端暂存的密文快照，不会删除你本机或其它电脑已恢复的对话与文档。随时可以重新加密备份。',
              'This removes only the encrypted ciphertext snapshot on the server. Local conversations and docs on your computers remain untouched.'
            )}
            confirmLabel={pick('确认清除', 'Delete')}
            cancelLabel={pick('取消', 'Cancel')}
            onConfirm={handleDeleteCloud}
            onCancel={() => setConfirmDelete(false)}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}
