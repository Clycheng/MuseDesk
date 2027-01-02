import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { MemorySyncActionsPanel } from './MemorySyncActionsPanel';
import { MemorySyncModalFooter, MemorySyncModalHeader } from './MemorySyncModalChrome';
import { MemorySyncVaultCards } from './MemorySyncVaultCards';
import { reduceMemorySyncEnvelope, validateSyncActionPassphrase } from './memorySyncModalLogic';
import type { SyncBusyAction, SyncNotice, SyncStatusSnapshot } from './memorySyncTypes';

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
      const effect = reduceMemorySyncEnvelope((ev as CustomEvent).detail, hostName, pick);
      if (!effect) return;
      if (effect.loading !== undefined) setLoading(effect.loading);
      if (effect.status) setStatus(effect.status);
      if (effect.busyAction !== undefined) setBusyAction(effect.busyAction);
      if (effect.clearPassphrase) setPassphrase('');
      if (effect.notice) setNotice(effect.notice);
    };

    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => window.removeEventListener('musedesk:ws-envelope', onEnv);
  }, [open, hostName, isZh]);

  const handlePush = () => {
    const err = validateSyncActionPassphrase('push', passphrase, status, pick);
    if (err) return setNotice(err);
    setNotice(null);
    setBusyAction('push');
    hostWS.send('sync.push', '', '', { passphrase: passphrase.trim(), savePassphrase: savePass });
  };

  const handlePull = () => {
    const err = validateSyncActionPassphrase('pull', passphrase, status, pick);
    if (err) return setNotice(err);
    setNotice(null);
    setBusyAction('pull');
    hostWS.send('sync.pull', '', '', { passphrase: passphrase.trim(), savePassphrase: savePass });
  };

  const handleToggleAuto = () => {
    const next = !status?.autoSync;
    const err = next ? validateSyncActionPassphrase('auto', passphrase, status, pick) : null;
    if (err) return setNotice(err);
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
            <MemorySyncModalHeader loading={loading} busy={Boolean(busyAction)} pick={pick} onRefresh={requestStatus} onClose={onClose} />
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
            {MemorySyncModalFooter({
              cloudExists: Boolean(status?.cloud?.exists),
              busy: Boolean(busyAction),
              pick,
              onRequestDelete: () => setConfirmDelete(true),
            })}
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
