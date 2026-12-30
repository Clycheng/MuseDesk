import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, RefreshCw, ShieldCheck, Users, X, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { APPLE_SPRING, ENGINE_FULL, ENGINES, UI_TO_ENG } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { EngineKey } from '@/types/musedesk';
import { AccountAddInlineForm } from './AccountAddInlineForm';
import { AccountPoolCard } from './AccountPoolCard';

export interface AccountPoolItem {
  id: string;
  engine: 'claude' | 'codex' | 'antigravity';
  name: string;
  configDir?: string;
  isDefault: boolean;
  active: boolean;
  loggedIn: boolean;
  accountLabel?: string;
  planLabel?: string;
  usedPercent: number;
  hasQuota: boolean;
  resetsAt?: string;
  loginCmd: string;
  probedAt?: number;
  createdAt?: number;
}

export interface AccountPoolSnapshot {
  autoRotate: boolean;
  activeByEngine: Record<string, string>;
  accounts: AccountPoolItem[];
}

export function AccountsModal({ open, initialEngine = 'Codex', snapshot, onClose }: { open: boolean; initialEngine?: EngineKey; snapshot: AccountPoolSnapshot | null; onClose: () => void }) {
  const { pick } = useT();
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [tab, setTab] = useState<EngineKey>(initialEngine);
  const [probing, setProbing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteAcct, setConfirmDeleteAcct] = useState<AccountPoolItem | null>(null);
  const probeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const clearTimer = (ref: { current: number | null }) => {
    if (ref.current !== null) {
      window.clearTimeout(ref.current);
      ref.current = null;
    }
  };
  const clearAllTimers = () => {
    clearTimer(probeTimerRef);
    clearTimer(copyTimerRef);
  };

  useEffect(() => () => clearAllTimers(), []);

  useEffect(() => {
    if (open) {
      setTab(initialEngine);
      setAdding(false);
      setNewName('');
      setFeedback(null);
      setConfirmDeleteAcct(null);
      hostWS.send('accounts.list', '', '', {});
    } else {
      clearAllTimers();
      setProbing(false);
      setCopiedId('');
    }
  }, [open, initialEngine]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent<{ type?: string; body?: Record<string, unknown> }>).detail;
      if (!env?.type) return;
      const p = pickRef.current;
      if (env.type === 'accounts.state') {
        clearTimer(probeTimerRef);
        setProbing(false);
      } else if (env.type === 'accounts.action.result') {
        if (!env.body?.ok) {
          setFeedback({ kind: 'err', text: String(env.body?.error || p('操作失败', 'Action failed')) });
        } else {
          setAdding(false);
          setNewName('');
          setConfirmDeleteAcct(null);
          setFeedback({
            kind: 'ok',
            text: env.body?.loginCmd
              ? p('已创建独立账号槽位！请复制下方命令在目标电脑终端完成一次官方登录。', 'Isolated account slot created! Run the login command below on your host machine once.')
              : p('账号设置已更新，下条消息起自动生效', 'Account updated — active on your next message'),
          });
        }
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const rawEngine = UI_TO_ENG[tab];
  const engineAccounts = useMemo(
    () => (snapshot?.accounts || []).filter((a) => a.engine === rawEngine),
    [snapshot, rawEngine],
  );
  const countFor = (e: EngineKey) => (snapshot?.accounts || []).filter((a) => a.engine === UI_TO_ENG[e]).length;

  const triggerProbe = (accountId = '') => {
    setProbing(true);
    setFeedback(null);
    clearTimer(probeTimerRef);
    hostWS.send('accounts.probe', '', '', { engine: rawEngine, accountId });
    probeTimerRef.current = window.setTimeout(() => { probeTimerRef.current = null; setProbing(false); }, 12000);
  };

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) {
      setFeedback({ kind: 'err', text: pick('请先给新账号起个好认的别名（例如：备用号、公司号）', 'Please enter a short nickname (e.g. Work, Backup)') });
      return;
    }
    setFeedback(null);
    hostWS.send('accounts.add', '', '', { engine: rawEngine, name: trimmed });
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    clearTimer(copyTimerRef);
    copyTimerRef.current = window.setTimeout(() => { copyTimerRef.current = null; setCopiedId(''); }, 1600);
  };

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
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Users size={19} /></span>
                <div>
                  <h2 className="text-[16px] font-bold tracking-tight">{pick('AI 多账号池', 'AI Account Pool')}</h2>
                  <p className="text-xs text-[var(--ink-2)]">{pick('同一引擎可挂多个独立账号，互不覆盖登录态；切号自动继承全部上下文', 'Attach multiple isolated logins per CLI — switch accounts without losing context')}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={probing} onClick={() => triggerProbe('')} title={pick('实时检测本引擎全部账号的登录与剩余额度', 'Probe login status & remaining quota')} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:opacity-50">
                  <RefreshCw size={12} className={probing ? 'animate-spin text-[var(--accent)]' : ''} />
                  <span className="hidden sm:inline">{probing ? pick('检测中…', 'Probing…') : pick('刷新额度', 'Refresh')}</span>
                </button>
                <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"><X size={15} /></button>
              </div>
            </div>

            {/* Engine Tabs + Auto-Rotate Banner */}
            <div className="space-y-3 border-b border-[var(--sep)] bg-[var(--fill-2)]/55 px-5 py-3.5">
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[var(--fill)] p-1">
                {ENGINES.map((e) => {
                  const active = tab === e;
                  return (
                    <button key={e} type="button" onClick={() => { setTab(e); setAdding(false); setFeedback(null); }} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${active ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                      <span>{e}</span>
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-black/5 text-[var(--ink-3)] dark:bg-white/10'}`}>{countFor(e) || 1}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-solid)] px-3.5 py-2.5 ring-1 ring-black/5 dark:ring-white/8">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500"><Zap size={14} /></span>
                  <div>
                    <div className="text-xs font-bold text-[var(--ink)]">{pick('额度归零自动轮换同引擎备用号', 'Auto-rotate when quota hits 0%')}</div>
                    <div className="text-[11px] text-[var(--ink-2)]">{pick('当前账号用满时，自动无缝切换至同引擎余量最充足的账号继续执行', 'Automatically switches to your healthiest alternate login of the same CLI')}</div>
                  </div>
                </div>
                <button type="button" onClick={() => hostWS.send('accounts.setAutoRotate', '', '', { enabled: !(snapshot?.autoRotate ?? true) })} className={`relative inline-flex h-6 w-10.5 shrink-0 items-center rounded-full transition ${(snapshot?.autoRotate ?? true) ? 'bg-emerald-500' : 'bg-[var(--fill-strong)]'}`}>
                  <span className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${(snapshot?.autoRotate ?? true) ? 'translate-x-[21px]' : 'translate-x-[3px]'}`} />
                </button>
              </div>
            </div>

            {/* Body: Account Cards */}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {feedback && (
                <div className={`flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${feedback.kind === 'ok' ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>{feedback.text}</span>
                </div>
              )}

              {engineAccounts.map((acct) => (
                <AccountPoolCard
                  key={acct.id} acct={acct} engineFullName={ENGINE_FULL[tab]} probing={probing} copiedId={copiedId}
                  onSetActive={(accountId) => hostWS.send('accounts.setActive', '', '', { engine: rawEngine, accountId })}
                  onProbe={(accountId) => triggerProbe(accountId)} onCopy={copyText} onRequestDelete={setConfirmDeleteAcct}
                />
              ))}

              <AccountAddInlineForm
                engineFullName={ENGINE_FULL[tab]} adding={adding} newName={newName}
                onStartAdd={() => { setAdding(true); setFeedback(null); }} onChangeName={setNewName}
                onCancel={() => setAdding(false)} onCreate={handleCreate}
              />
            </div>

            {/* Footer */}
            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="text-emerald-500" />
              {pick('所有账号凭证仅保存在你本机 ~/.musedesk/profiles/，绝不上传云端，共享 ~/.agents/skills', 'All tokens stay strictly in local ~/.musedesk/profiles/ — never uploaded, shared skills included')}
            </div>
          </motion.div>

          <ConfirmDialog
            open={Boolean(confirmDeleteAcct)}
            tone="danger"
            title={pick(`确认移除账号「${confirmDeleteAcct?.name || ''}」？`, `Remove account "${confirmDeleteAcct?.name || ''}"?`)}
            description={pick('将删除该账号槽位及其本机隔离配置目录，默认账号和历史对话不受影响。', 'Deletes this isolated account slot and profile folder; your default login and chat history remain intact.')}
            confirmLabel={pick('确认移除', 'Remove')}
            onCancel={() => setConfirmDeleteAcct(null)}
            onConfirm={() => {
              if (confirmDeleteAcct) hostWS.send('accounts.delete', '', '', { accountId: confirmDeleteAcct.id });
              setConfirmDeleteAcct(null);
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
