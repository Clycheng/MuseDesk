import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, RefreshCw, ShieldCheck, Users, X, Zap } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { APPLE_SPRING, ENGINE_FULL, ENGINES } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { EngineKey } from '@/types/musedesk';
import { AccountAddInlineForm } from './AccountAddInlineForm';
import { AccountPoolCard } from './AccountPoolCard';
import type { AccountPoolItem, AccountPoolSnapshot } from './accountsModalLogic';
import { useAccountsModalController } from './useAccountsModalController';

export type { AccountPoolItem, AccountPoolSnapshot };

export function AccountsModal({
  open,
  initialEngine = 'Codex',
  snapshot,
  onClose,
}: {
  open: boolean;
  initialEngine?: EngineKey;
  snapshot: AccountPoolSnapshot | null;
  onClose: () => void;
}) {
  const { pick } = useT();
  const ctrl = useAccountsModalController({ open, initialEngine, snapshot, onClose, pick });
  const autoRotate = snapshot?.autoRotate ?? true;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          className="fixed inset-0 z-[74] flex items-center justify-center bg-black/45 p-3 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="flex max-h-[88vh] w-full max-w-[660px] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 dark:ring-white/10"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Users size={19} /></span>
                <div>
                  <h2 className="text-[16px] font-bold tracking-tight">{pick('AI 多账号池', 'AI Account Pool')}</h2>
                  <p className="text-xs text-[var(--ink-2)]">{pick('同一引擎可挂多个独立账号，互不覆盖登录态；切号自动继承全部上下文', 'Attach multiple isolated logins per CLI — switch accounts without losing context')}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={ctrl.probing} onClick={() => ctrl.triggerProbe('')} title={pick('实时检测本引擎全部账号的登录与剩余额度', 'Probe login status & remaining quota')} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:opacity-50">
                  <RefreshCw size={12} className={ctrl.probing ? 'animate-spin text-[var(--accent)]' : ''} />
                  <span className="hidden sm:inline">{ctrl.probing ? pick('检测中…', 'Probing…') : pick('刷新额度', 'Refresh Quota')}</span>
                </button>
                <button type="button" aria-label={pick('关闭', 'Close')} onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"><X size={15} /></button>
              </div>
            </div>

            <div className="space-y-3 border-b border-[var(--sep)] bg-[var(--fill-2)]/55 px-5 py-3.5">
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[var(--fill)] p-1">
                {ENGINES.map((e) => {
                  const active = ctrl.tab === e;
                  return (
                    <button key={e} type="button" onClick={() => ctrl.selectTab(e)} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${active ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                      <span>{e}</span>
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-black/5 text-[var(--ink-3)] dark:bg-white/10'}`}>{ctrl.countFor(e) || 1}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-solid)] px-3.5 py-2.5 ring-1 ring-black/5 dark:ring-white/8">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500"><Zap size={14} /></span>
                  <div>
                    <div className="text-xs font-bold text-[var(--ink)]">{pick('额度归零自动轮换同引擎备用号', 'Auto-rotate when quota hits 0%')}</div>
                    <div className="text-[11px] text-[var(--ink-2)]">{pick('当前账号用满时，自动切到同引擎余量最充足的账号继续执行', 'Automatically switches to your healthiest alternate login of the same CLI')}</div>
                  </div>
                </div>
                <button type="button" onClick={ctrl.toggleAutoRotate} className={`relative inline-flex h-6 w-10.5 shrink-0 items-center rounded-full transition ${autoRotate ? 'bg-emerald-500' : 'bg-[var(--fill-strong)]'}`}>
                  <span className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${autoRotate ? 'translate-x-[21px]' : 'translate-x-[3px]'}`} />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {ctrl.feedback && (
                <div className={`flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${ctrl.feedback.kind === 'ok' ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>{ctrl.feedback.text}</span>
                </div>
              )}

              {ctrl.engineAccounts.map((acct) => (
                <AccountPoolCard
                  key={acct.id} acct={acct} engineFullName={ENGINE_FULL[ctrl.tab]} probing={ctrl.probing} copiedId={ctrl.copiedId}
                  onSetActive={ctrl.setActiveAccount} onProbe={ctrl.triggerProbe} onCopy={ctrl.copyText} onRequestDelete={ctrl.setConfirmDeleteAcct}
                />
              ))}

              <AccountAddInlineForm
                engineFullName={ENGINE_FULL[ctrl.tab]} adding={ctrl.adding} newName={ctrl.newName}
                onStartAdd={ctrl.startAdd} onChangeName={ctrl.setNewName}
                onCancel={ctrl.cancelAdd} onCreate={ctrl.handleCreate}
              />
            </div>

            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="text-emerald-500" />
              {pick('所有账号凭证仅保存在你本机 ~/.musedesk/profiles/，绝不上传云端，共享 ~/.agents/skills', 'All tokens stay strictly in local ~/.musedesk/profiles/ — never uploaded, shared skills included')}
            </div>
          </motion.div>

          <ConfirmDialog
            open={Boolean(ctrl.confirmDeleteAcct)}
            tone="danger"
            title={pick(`确认移除账号「${ctrl.confirmDeleteAcct?.name || ''}」？`, `Remove account "${ctrl.confirmDeleteAcct?.name || ''}"?`)}
            description={pick('将删除该账号槽位及其本机隔离配置目录，默认账号和历史对话不受影响。', 'Deletes this isolated account slot and profile folder; your default login and chat history remain intact.')}
            confirmLabel={pick('确认移除', 'Remove')}
            onCancel={() => ctrl.setConfirmDeleteAcct(null)}
            onConfirm={ctrl.confirmDelete}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
