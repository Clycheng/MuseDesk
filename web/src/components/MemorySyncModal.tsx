import { AnimatePresence, motion } from 'framer-motion';
import { Cloud, Lock, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { MemorySyncActionsPanel } from './MemorySyncActionsPanel';
import { MemorySyncVaultCards } from './MemorySyncVaultCards';
import {
  formatBytes,
  type SyncBusyAction,
  type SyncImportReport,
  type SyncNotice,
  type SyncStatusSnapshot,
} from './memorySyncTypes';

export function MemorySyncModal({ open, onClose, hostName }: { open: boolean; onClose: () => void; hostName?: string }) {
  const { locale } = useT();
  const isZh = locale === 'zh-CN';
  const pick = (zh: string, en: string) => (isZh ? zh : en);

  const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<SyncBusyAction>(null);
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [savePass, setSavePass] = useState(true);
  const [notice, setNotice] = useState<SyncNotice | null>(null);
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
              `Encrypted backup uploaded (${formatBytes(b.sizeBytes)} AES-256-GCM ciphertext). Open this panel on your new computer and click Pull & Restore.`,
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
              `Restored from ${b.sourceHost || 'cloud'}: ${rep.agentsMerged || 0} agents · ${rep.threadsMerged || 0} threads · +${rep.messagesAdded || 0} messages · ${rep.docsMerged || 0} docs · ${rep.memoryItemsMerged || 0} memory items${rep.workspacesRemapped ? ` (${rep.workspacesRemapped} repo paths auto-remapped)` : ''}`,
            ),
          });
        } else {
          setNotice({ kind: 'err', text: b.error || pick('拉取解密失败，请核对同步口令', 'Pull/decrypt failed — check your passphrase') });
        }
      } else if (env.type === 'sync.setAuto.result') {
        if (!b.ok && b.error) setNotice({ kind: 'err', text: b.error });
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
    hostWS.send('sync.push', '', '', { passphrase: passphrase.trim(), savePassphrase: savePass });
  };

  const handlePull = () => {
    if (!canUsePass) {
      setNotice({ kind: 'err', text: pick('请输入你在旧电脑设置的同步口令以在本地解密', 'Enter the passphrase set on your previous machine to decrypt locally') });
      return;
    }
    setNotice(null);
    setBusyAction('pull');
    hostWS.send('sync.pull', '', '', { passphrase: passphrase.trim(), savePassphrase: savePass });
  };

  const handleToggleAuto = () => {
    const next = !status?.autoSync;
    if (next && !canUsePass) {
      setNotice({ kind: 'err', text: pick('开启自动加密同步前，请先输入一次同步口令', 'Enter a passphrase before enabling auto-sync') });
      return;
    }
    setNotice(null);
    hostWS.send('sync.setAuto', '', '', { autoSync: next, passphrase: passphrase.trim() });
  };

  const handleDeleteCloud = () => {
    setConfirmDelete(false);
    setNotice(null);
    setBusyAction('delete');
    hostWS.send('sync.deleteCloud', '', '', {});
  };

  const modalContent = (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[76] flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !busyAction) onClose(); }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, y: 12 }}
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
                <button type="button" onClick={requestStatus} disabled={loading || !!busyAction} title={pick('刷新状态', 'Refresh')} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--fill)] disabled:opacity-40">
                  <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
                </button>
                <button type="button" onClick={onClose} disabled={!!busyAction} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--fill)] disabled:opacity-40">
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <MemorySyncVaultCards status={status} hostName={hostName} pick={pick} />
              <MemorySyncActionsPanel
                status={status}
                passphrase={passphrase}
                showPass={showPass}
                savePass={savePass}
                busyAction={busyAction}
                notice={notice}
                pick={pick}
                onChangePassphrase={setPassphrase}
                onToggleShowPass={() => setShowPass((v) => !v)}
                onChangeSavePass={setSavePass}
                onToggleAuto={handleToggleAuto}
                onPush={handlePush}
                onPull={handlePull}
              />
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-[var(--line)] bg-[var(--surface)] px-6 py-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                <ShieldCheck size={13} className="text-emerald-500" />
                {pick('零知识架构 · 忘记口令服务端也无法代为解密', 'Zero-Knowledge · Server cannot decrypt without your passphrase')}
              </div>
              {status?.cloud?.exists && (
                <button type="button" onClick={() => setConfirmDelete(true)} disabled={!!busyAction} className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-400">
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
              'This removes only the encrypted ciphertext snapshot on the server. Local conversations and docs on your computers remain untouched.',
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
