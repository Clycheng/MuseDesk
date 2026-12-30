import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarClock, CheckCircle2, Clock, Loader2, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { resolveEffectiveWorkspace } from '@/components/WorkspaceIsolationBar';
import { ScheduleCard } from '@/features/schedules/ScheduleCard';
import { ScheduleEditorForm } from '@/features/schedules/ScheduleEditorForm';
import {
  filterSchedulesByWorkspace, filterThreadsByWorkspace, normalizeScheduleThreadId,
  resolveScheduleThreadLabel, SCHEDULE_TEMPLATES, type ScheduleItem,
  toLocalDatetimeValue, validateClientCronMinInterval,
} from '@/features/schedules/scheduleHelpers';
import { GENERAL_WORKSPACE_ID } from '@/features/sidebar/workspaceScope';
import { isSharedScopeMemberHost } from '@/features/team/teamApi';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Thread } from '@/types/musedesk';

export type { ScheduleItem };

export function canDispatchScheduleRunNow(item: ScheduleItem, pendingRunIds: ReadonlySet<string>): boolean {
  return item.lastStatus !== 'running' && !pendingRunIds.has(item.id);
}

export function SchedulesModal({
  open, onClose, threads, agents,
}: {
  open: boolean; onClose: () => void; threads: Thread[]; agents: Agent[];
}) {
  const { pick } = useT();
  const pickRef = useRef(pick);
  pickRef.current = pick;

  const activeHostId = useWorkspaceStore((s) => s.activeHostId);
  const hosts = useWorkspaceStore((s) => s.hosts);
  const selectedWorkspaceId = useWorkspaceStore((s) => s.selectedWorkspaceId);
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const activeThreadId = useWorkspaceStore((s) => s.activeThreadId);
  const isMember = useMemo(
    () => isSharedScopeMemberHost(hosts.find((h) => h.id === activeHostId)),
    [hosts, activeHostId],
  );
  const effectiveWorkspace = useMemo(
    () => resolveEffectiveWorkspace(threads.find((t) => t.id === activeThreadId) || null, selectedWorkspaceId, workspaces),
    [threads, activeThreadId, selectedWorkspaceId, workspaces],
  );
  const currentWsId = effectiveWorkspace?.id || GENERAL_WORKSPACE_ID;
  const currentWsName = effectiveWorkspace?.name || pick('通用空间', 'General');
  const currentWsColor = effectiveWorkspace?.accentColor || '#0071e3';
  const scopedThreads = useMemo(() => filterThreadsByWorkspace(threads, currentWsId, workspaces), [threads, currentWsId, workspaces]);

  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ScheduleItem | null>(null);
  const [pendingRunIds, setPendingRunIds] = useState<Set<string>>(() => new Set());
  const [form, setForm] = useState(() => ({
    editId: '', name: '', threadId: '', kind: 'cron' as 'cron' | 'once',
    cronExpr: '0 9 * * *', runAtStr: toLocalDatetimeValue(0), prompt: '',
    enabled: true, fallbackEngine: true, notifyChannels: true,
  }));

  const runTimersRef = useRef<Map<string, number>>(new Map());
  const isMemberRef = useRef(isMember);
  isMemberRef.current = isMember;

  useEffect(() => {
    if (!open || isMemberRef.current) return;
    setLoading(true);
    setFeedback(null);
    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent<{ type?: string; body?: Record<string, unknown> }>).detail;
      if (!env?.type) return;
      if (env.type === 'schedules.state') {
        const list = (env.body?.schedules as ScheduleItem[]) || [];
        setSchedules(list);
        setLoading(false);
        setPendingRunIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(prev);
          for (const it of list) {
            if (next.has(it.id) && (it.lastStatus === 'running' || it.lastStatus === 'ok' || it.lastStatus === 'error')) {
              next.delete(it.id);
              const t = runTimersRef.current.get(it.id);
              if (t) { window.clearTimeout(t); runTimersRef.current.delete(it.id); }
            }
          }
          return next;
        });
      } else if (env.type === 'schedules.action.result') {
        setSaving(false);
        if (env.body?.ok) {
          setEditing(false);
          setFeedback({ kind: 'ok', text: pickRef.current('定时任务已保存并立即生效', 'Schedule saved and activated') });
        } else {
          setFeedback({ kind: 'err', text: String(env.body?.error || pickRef.current('操作失败', 'Action failed')) });
          setPendingRunIds(new Set());
        }
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    hostWS.send('schedules.list', '', '', {});
    const timer = window.setTimeout(() => setLoading(false), 4000);
    return () => {
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      window.clearTimeout(timer);
      for (const t of runTimersRef.current.values()) window.clearTimeout(t);
      runTimersRef.current.clear();
    };
  }, [open]);

  useEffect(() => {
    if (!open || isMember) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (editing) setEditing(false); else onClose(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, isMember, editing, onClose]);

  const scopedSchedules = useMemo(() => filterSchedulesByWorkspace(schedules, currentWsId, threads, workspaces), [schedules, currentWsId, threads, workspaces]);
  if (isMember) return null;

  const firstRawTid = scopedThreads[0] ? (scopedThreads[0].rawId || normalizeScheduleThreadId(scopedThreads[0].id)).trim() : '';
  const startNew = (tpl?: (typeof SCHEDULE_TEMPLATES)[number]) => {
    setForm({
      editId: '', name: tpl ? pick(tpl.zhName, tpl.enName) : '', threadId: firstRawTid, kind: 'cron',
      cronExpr: tpl ? tpl.cronExpr : '0 9 * * *', runAtStr: toLocalDatetimeValue(0),
      prompt: tpl ? pick(tpl.zhPrompt, tpl.enPrompt) : '', enabled: true, fallbackEngine: true, notifyChannels: true,
    });
    setFeedback(null);
    setEditing(true);
  };
  const startEdit = (item: ScheduleItem) => {
    setForm({
      editId: item.id, name: item.name, threadId: normalizeScheduleThreadId(item.threadId),
      kind: item.kind === 'once' ? 'once' : 'cron', cronExpr: item.cronExpr || '0 9 * * *',
      runAtStr: toLocalDatetimeValue(item.runAtMs), prompt: item.prompt,
      enabled: item.enabled, fallbackEngine: item.fallbackEngine, notifyChannels: item.notifyChannels,
    });
    setFeedback(null);
    setEditing(true);
  };

  const submitForm = () => {
    const cleanTid = normalizeScheduleThreadId(form.threadId);
    if (!form.name.trim() || !cleanTid || !form.prompt.trim()) {
      setFeedback({ kind: 'err', text: pick('请填写任务名称、执行对象与指令内容', 'Please fill in name, target, and prompt') });
      return;
    }
    if (form.kind === 'cron' && form.enabled) {
      const check = validateClientCronMinInterval(form.cronExpr);
      if (!check.ok) { setFeedback({ kind: 'err', text: check.error }); return; }
    }
    let runAtMs = 0;
    if (form.kind === 'once') {
      const parsed = Date.parse(form.runAtStr);
      if (Number.isNaN(parsed) || parsed <= Date.now()) {
        setFeedback({ kind: 'err', text: pick('请选择一个未来的执行时间', 'Please pick a future date & time') });
        return;
      }
      runAtMs = parsed;
    }
    setSaving(true);
    setFeedback(null);
    hostWS.send('schedules.upsert', '', '', {
      id: form.editId, name: form.name.trim(), threadId: cleanTid, prompt: form.prompt.trim(), kind: form.kind,
      cronExpr: form.kind === 'cron' ? form.cronExpr.trim() : '', runAtMs,
      enabled: form.enabled, fallbackEngine: form.fallbackEngine, notifyChannels: form.notifyChannels,
    });
  };

  const handleRunNow = (item: ScheduleItem) => {
    if (!canDispatchScheduleRunNow(item, pendingRunIds)) return;
    setPendingRunIds((prev) => new Set(prev).add(item.id));
    hostWS.send('schedules.runNow', '', '', { id: item.id });
    const prevTimer = runTimersRef.current.get(item.id);
    if (prevTimer) window.clearTimeout(prevTimer);
    runTimersRef.current.set(item.id, window.setTimeout(() => {
      runTimersRef.current.delete(item.id);
      setPendingRunIds((prev) => { const next = new Set(prev); next.delete(item.id); return next; });
    }, 5000));
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-[72] flex items-center justify-center bg-black/40 p-3 backdrop-blur-md">
          <motion.div data-testid="schedules-modal" initial={{ opacity: 0, y: 18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96 }} transition={APPLE_SPRING} className="flex max-h-[88vh] w-full max-w-[700px] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.42)] ring-1 ring-black/8 dark:ring-white/10">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400"><CalendarClock size={20} /></span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-bold tracking-tight">{pick('定时任务 (Cron)', 'Scheduled Tasks')}</h2>
                    <span data-testid="schedules-workspace-badge" className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: currentWsColor }} />{currentWsName}
                    </span>
                    <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">{scopedSchedules.filter((s) => s.enabled).length} {pick('个运行中', 'active')}</span>
                  </div>
                  <p className="text-xs text-[var(--ink-2)]">{pick('仅管理当前空间定时任务，跨空间严格隔离；最小触发间隔 >= 5 分钟', 'Scoped strictly to this workspace; minimum cron interval >= 5 minutes')}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {!editing && (
                  <>
                    <button type="button" onClick={() => { setLoading(true); hostWS.send('schedules.list', '', '', {}); }} title={pick('刷新', 'Refresh')} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"><RefreshCw size={13} className={loading ? 'animate-spin text-[var(--accent)]' : ''} /></button>
                    <button type="button" disabled={scopedThreads.length === 0} onClick={() => startNew()} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40"><Plus size={14} /><span>{pick('新建任务', 'New Schedule')}</span></button>
                  </>
                )}
                <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"><X size={15} /></button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {feedback && (
                <div className={`mb-3 flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${feedback.kind === 'ok' ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>
                  <CheckCircle2 size={14} className="shrink-0" /><span>{feedback.text}</span>
                </div>
              )}
              {editing ? (
                <ScheduleEditorForm
                  {...form} saving={saving} scopedThreads={scopedThreads} agents={agents}
                  onNameChange={(v) => setForm((f) => ({ ...f, name: v }))} onThreadIdChange={(v) => setForm((f) => ({ ...f, threadId: v }))}
                  onKindChange={(v) => setForm((f) => ({ ...f, kind: v }))} onCronExprChange={(v) => setForm((f) => ({ ...f, cronExpr: v }))}
                  onRunAtStrChange={(v) => setForm((f) => ({ ...f, runAtStr: v }))} onPromptChange={(v) => setForm((f) => ({ ...f, prompt: v }))}
                  onFallbackEngineChange={(v) => setForm((f) => ({ ...f, fallbackEngine: v }))} onNotifyChannelsChange={(v) => setForm((f) => ({ ...f, notifyChannels: v }))}
                  onApplyTemplate={(tpl) => setForm((f) => ({ ...f, name: pick(tpl.zhName, tpl.enName), kind: 'cron', cronExpr: tpl.cronExpr, prompt: pick(tpl.zhPrompt, tpl.enPrompt) }))}
                  onCancel={() => setEditing(false)} onSubmit={submitForm}
                />
              ) : loading && scopedSchedules.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-14 text-xs text-[var(--ink-2)]"><Loader2 size={22} className="animate-spin text-[var(--accent)]" /><span>{pick('正在读取当前空间定时任务…', 'Loading workspace schedules…')}</span></div>
              ) : scopedSchedules.length === 0 ? (
                <div className="space-y-4 py-6 text-center">
                  <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-3xl bg-indigo-500/12 text-indigo-500"><Clock size={26} /></div>
                  <div>
                    <div className="text-sm font-bold">{pick(`「${currentWsName}」还没有定时任务`, `No scheduled tasks in ${currentWsName}`)}</div>
                    <p className="mx-auto mt-1 max-w-[420px] text-xs leading-relaxed text-[var(--ink-2)]">{pick('让当前空间的 AI 团队按时巡检、汇总日报或自动复盘，结果可直推微信与飞书。', 'Schedule recurring checks or reports for this workspace and push results to WeChat or Feishu.')}</p>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
                    {SCHEDULE_TEMPLATES.map((tpl) => (
                      <button key={tpl.enName} type="button" disabled={scopedThreads.length === 0} onClick={() => startNew(tpl)} className="group rounded-2xl bg-[var(--fill-2)] p-3.5 ring-1 ring-black/5 transition hover:bg-[var(--fill)] hover:ring-[var(--accent)]/40 disabled:opacity-40 dark:ring-white/8">
                        <div className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--accent)]">{pick(tpl.zhName, tpl.enName)}</div>
                        <div className="mt-1 font-mono text-[11px] text-[var(--accent)]">{tpl.cronExpr}</div>
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--ink-2)]">{pick(tpl.zhPrompt, tpl.enPrompt)}</p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {scopedSchedules.map((item) => (
                    <ScheduleCard
                      key={item.id} item={item} targetLabel={resolveScheduleThreadLabel(item.threadId, scopedThreads, agents)}
                      isPendingRun={pendingRunIds.has(item.id)} onRunNow={handleRunNow} onEdit={startEdit}
                      onToggle={(it) => hostWS.send('schedules.toggle', '', '', { id: it.id, enabled: !it.enabled })} onDelete={setConfirmDeleteItem}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="text-emerald-500" />
              {pick('定时规则按空间隔离存储于本机 node.db，关掉网页也会准点运行', 'Workspace-isolated schedules stored locally in node.db')}
            </div>
          </motion.div>

          <ConfirmDialog
            open={Boolean(confirmDeleteItem)} tone="danger"
            title={pick(`确认删除定时任务「${confirmDeleteItem?.name || ''}」？`, `Delete schedule "${confirmDeleteItem?.name || ''}"?`)}
            description={pick('删除后将停止后续自动触发，历史消息保留在原对话中。', 'Stops future triggers; past messages remain in the thread.')}
            confirmLabel={pick('确认删除', 'Delete')} onCancel={() => setConfirmDeleteItem(null)}
            onConfirm={() => { if (confirmDeleteItem) hostWS.send('schedules.delete', '', '', { id: confirmDeleteItem.id }); setConfirmDeleteItem(null); }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
