import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { hostWS } from '@/lib/ws';
import { APPLE_SPRING, ENGINE_FULL, ENGINES, UI_TO_ENG } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { EngineKey } from '@/types/musedesk';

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

const NAME_PRESETS = [
  { zh: '备用号', en: 'Backup' },
  { zh: '公司号', en: 'Work' },
  { zh: '个人号', en: 'Personal' },
];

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
  const [tab, setTab] = useState<EngineKey>(initialEngine);
  const [probing, setProbing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteAcct, setConfirmDeleteAcct] = useState<AccountPoolItem | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialEngine);
      setAdding(false);
      setNewName('');
      setFeedback(null);
      setConfirmDeleteAcct(null);
      hostWS.send('accounts.list', '', '', {});
    }
  }, [open, initialEngine]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent<{ type?: string; body?: Record<string, unknown> }>).detail;
      if (!env || !env.type) return;
      if (env.type === 'accounts.state') {
        setProbing(false);
      } else if (env.type === 'accounts.action.result') {
        const ok = Boolean(env.body?.ok);
        if (!ok) {
          setFeedback({ kind: 'err', text: String(env.body?.error || pick('操作失败', 'Action failed')) });
        } else {
          setAdding(false);
          setNewName('');
          setConfirmDeleteAcct(null);
          if (env.body?.loginCmd) {
            setFeedback({
              kind: 'ok',
              text: pick(
                '已创建独立账号槽位！请复制下方命令在目标电脑终端完成一次官方登录。',
                'Isolated account slot created! Run the login command below on your host machine once.',
              ),
            });
          } else {
            setFeedback({ kind: 'ok', text: pick('账号设置已更新，下条消息起自动生效', 'Account updated — active on your next message') });
          }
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
  }, [open, onClose, pick]);

  const rawEngine = UI_TO_ENG[tab];
  const engineAccounts = useMemo(() => {
    const list = snapshot?.accounts || [];
    return list.filter((a) => a.engine === rawEngine);
  }, [snapshot, rawEngine]);

  const countFor = (e: EngineKey) => (snapshot?.accounts || []).filter((a) => a.engine === UI_TO_ENG[e]).length;

  const triggerProbe = (accountId = '') => {
    setProbing(true);
    setFeedback(null);
    hostWS.send('accounts.probe', '', '', { engine: rawEngine, accountId });
    window.setTimeout(() => setProbing(false), 12000);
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
    window.setTimeout(() => setCopiedId(''), 1600);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[74] flex items-center justify-center bg-black/45 p-3 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="flex max-h-[88vh] w-full max-w-[660px] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 dark:ring-white/10"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Users size={19} />
                </span>
                <div>
                  <h2 className="text-[16px] font-bold tracking-tight">{pick('AI 多账号池', 'AI Account Pool')}</h2>
                  <p className="text-xs text-[var(--ink-2)]">
                    {pick('同一引擎可挂多个独立账号，互不覆盖登录态；切号自动继承全部上下文', 'Attach multiple isolated logins per CLI — switch accounts without losing context')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={probing}
                  onClick={() => triggerProbe('')}
                  title={pick('实时检测本引擎全部账号的登录与剩余额度', 'Probe login status & remaining quota')}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:opacity-50"
                >
                  <RefreshCw size={12} className={probing ? 'animate-spin text-[var(--accent)]' : ''} />
                  <span className="hidden sm:inline">{probing ? pick('检测中…', 'Probing…') : pick('刷新额度', 'Refresh')}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Engine Tabs + Auto-Rotate Banner */}
            <div className="space-y-3 border-b border-[var(--sep)] bg-[var(--fill-2)]/55 px-5 py-3.5">
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[var(--fill)] p-1">
                {ENGINES.map((e) => {
                  const active = tab === e;
                  const cnt = countFor(e);
                  return (
                    <button
                      key={e}
                      type="button"
                      onClick={() => {
                        setTab(e);
                        setAdding(false);
                        setFeedback(null);
                      }}
                      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                        active
                          ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <span>{e}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-black/5 text-[var(--ink-3)] dark:bg-white/10'
                        }`}
                      >
                        {cnt || 1}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-solid)] px-3.5 py-2.5 ring-1 ring-black/5 dark:ring-white/8">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                    <Zap size={14} />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-[var(--ink)]">
                      {pick('额度归零自动轮换同引擎备用号', 'Auto-rotate when quota hits 0%')}
                    </div>
                    <div className="text-[11px] text-[var(--ink-2)]">
                      {pick('当前账号用满时，自动无缝切换至同引擎余量最充足的账号继续执行', 'Automatically switches to your healthiest alternate login of the same CLI')}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    hostWS.send('accounts.setAutoRotate', '', '', {
                      enabled: !(snapshot?.autoRotate ?? true),
                    })
                  }
                  className={`relative inline-flex h-6 w-10.5 shrink-0 items-center rounded-full transition ${
                    (snapshot?.autoRotate ?? true) ? 'bg-emerald-500' : 'bg-[var(--fill-strong)]'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                      (snapshot?.autoRotate ?? true) ? 'translate-x-[21px]' : 'translate-x-[3px]'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Body: Account Cards */}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {feedback && (
                <div
                  className={`flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${
                    feedback.kind === 'ok'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>{feedback.text}</span>
                </div>
              )}

              {engineAccounts.map((acct) => {
                const rem = acct.hasQuota ? Math.max(0, Math.min(100, Math.round(100 - acct.usedPercent))) : null;
                const depleted = rem !== null && rem <= 5;
                return (
                  <div
                    key={acct.id}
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
                              !acct.loggedIn
                                ? 'bg-amber-400'
                                : depleted
                                  ? 'bg-red-500'
                                  : 'bg-emerald-500'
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
                                ? pick(`${ENGINE_FULL[tab]} 已授权`, `${ENGINE_FULL[tab]} Signed In`)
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
                            onClick={() =>
                              hostWS.send('accounts.setActive', '', '', {
                                engine: rawEngine,
                                accountId: acct.id,
                              })
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110"
                          >
                            {pick('切换使用', 'Use This')}
                          </button>
                        )}
                        {!acct.isDefault && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAcct(acct)}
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
                            onClick={() => copyText(acct.id, acct.loginCmd)}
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
                            onClick={() => triggerProbe(acct.id)}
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
              })}

              {/* Add Account Inline Form */}
              {adding ? (
                <div className="space-y-3 rounded-2xl border border-[var(--accent)]/35 bg-[var(--fill-2)] p-4">
                  <div className="text-xs font-bold text-[var(--ink)]">
                    {pick(`添加新的 ${ENGINE_FULL[tab]} 独立账号`, `Add another ${ENGINE_FULL[tab]} account`)}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {NAME_PRESETS.map((p) => (
                      <button
                        key={p.en}
                        type="button"
                        onClick={() => setNewName(pick(p.zh, p.en))}
                        className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] ring-1 ring-black/5 hover:text-[var(--ink)] dark:ring-white/8"
                      >
                        {pick(p.zh, p.en)}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      autoFocus
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCreate();
                      }}
                      placeholder={pick('输入账号别名（如：公司 Plus 号、备用号 2）', 'Nickname (e.g. Work Pro, Backup #2)')}
                      className="h-9.5 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 text-sm outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                    />
                    <button
                      type="button"
                      onClick={() => setAdding(false)}
                      className="h-9.5 rounded-xl bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink-2)]"
                    >
                      {pick('取消', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleCreate}
                      className="h-9.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:brightness-110"
                    >
                      {pick('创建槽位', 'Create')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAdding(true);
                    setFeedback(null);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--sep)] py-3 text-xs font-semibold text-[var(--accent)] transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]/30"
                >
                  <Plus size={14} />
                  <span>{pick(`添加另一个 ${ENGINE_FULL[tab]} 账号`, `Add another ${ENGINE_FULL[tab]} account`)}</span>
                </button>
              )}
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
              if (confirmDeleteAcct) {
                hostWS.send('accounts.delete', '', '', { accountId: confirmDeleteAcct.id });
              }
              setConfirmDeleteAcct(null);
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
