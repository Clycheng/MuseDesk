import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { hostWS } from '@/lib/ws';
import { APPLE_SPRING } from '@/lib/constants';
import { AppleSelect } from '@/components/AppleSelect';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

export interface ScheduleItem {
  id: string;
  name: string;
  threadId: string;
  prompt: string;
  kind: 'cron' | 'once';
  cronExpr: string;
  runAtMs: number;
  enabled: boolean;
  fallbackEngine: boolean;
  notifyChannels: boolean;
  nextRunMs: number;
  lastRunMs: number;
  lastStatus: '' | 'running' | 'ok' | 'error';
  lastSummary: string;
  runCount: number;
  createdAt: number;
  updatedAt: number;
}

const CRON_PRESETS = [
  { zh: '每 15 分钟', en: 'Every 15m', expr: '*/15 * * * *' },
  { zh: '每小时整点', en: 'Hourly', expr: '0 * * * *' },
  { zh: '每天 09:00', en: 'Daily 09:00', expr: '0 9 * * *' },
  { zh: '工作日 09:00', en: 'Weekdays 09:00', expr: '0 9 * * 1-5' },
  { zh: '每周五 18:00', en: 'Fridays 18:00', expr: '0 18 * * 5' },
];

const TEMPLATES = [
  {
    zhName: '每日早报与 Git 汇总',
    enName: 'Daily Morning Git Digest',
    cronExpr: '0 9 * * *',
    zhPrompt: '汇总昨天所有代码提交、未解决的 TODO 和当前分支状态，生成一份简洁的今日开发早报。',
    enPrompt: 'Summarize yesterday’s git commits, open TODOs, and current branch status into a concise morning digest.',
  },
  {
    zhName: '每 30 分钟服务巡检',
    enName: '30-Min Service Patrol',
    cronExpr: '*/30 * * * *',
    zhPrompt: '检查线上健康接口、容器运行状态与最近错误日志；一切正常则简短汇报，如发现异常请定位根因并给出修复建议。',
    enPrompt: 'Check service health endpoints, container status, and recent error logs. Report briefly if healthy, or diagnose any anomalies.',
  },
  {
    zhName: '每周五项目周报',
    enName: 'Friday Weekly Report',
    cronExpr: '0 18 * * 5',
    zhPrompt: '整理本周完成的功能交付、修复的 Bug、关键架构改动和下周优先级建议，输出结构化 Markdown 周报。',
    enPrompt: 'Compile a structured Markdown weekly report covering shipped features, bug fixes, key architectural changes, and next week’s priorities.',
  },
];

function formatTime(ms: number): string {
  if (!ms || ms <= 0) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toLocalDatetimeValue(ms: number): string {
  const d = ms > 0 ? new Date(ms) : new Date(Date.now() + 30 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function SchedulesModal({
  open,
  onClose,
  threads,
  agents,
}: {
  open: boolean;
  onClose: () => void;
  threads: Thread[];
  agents: Agent[];
}) {
  const { pick } = useT();
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ScheduleItem | null>(null);

  // Form fields
  const [editId, setEditId] = useState('');
  const [name, setName] = useState('');
  const [threadId, setThreadId] = useState('');
  const [kind, setKind] = useState<'cron' | 'once'>('cron');
  const [cronExpr, setCronExpr] = useState('0 9 * * *');
  const [runAtStr, setRunAtStr] = useState(() => toLocalDatetimeValue(0));
  const [prompt, setPrompt] = useState('');
  const [fallbackEngine, setFallbackEngine] = useState(true);
  const [notifyChannels, setNotifyChannels] = useState(true);

  const threadLabel = (tid: string) => {
    const th = threads.find((t) => t.id === tid);
    if (!th) return tid;
    if (th.type === 'group') return `👥 ${th.name}`;
    const ag = agents.find((a) => a.id === th.agentId);
    return ag ? `${ag.name} (${ag.engine})` : th.name;
  };

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setFeedback(null);
    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent<{ type?: string; body?: Record<string, unknown> }>).detail;
      if (!env || !env.type) return;
      if (env.type === 'schedules.state') {
        const list = (env.body?.schedules as ScheduleItem[]) || [];
        setSchedules(list);
        setLoading(false);
      } else if (env.type === 'schedules.action.result') {
        setSaving(false);
        const ok = Boolean(env.body?.ok);
        if (ok) {
          setEditing(false);
          setFeedback({ kind: 'ok', text: pick('定时任务已保存并立即生效', 'Schedule saved and activated') });
        } else {
          setFeedback({ kind: 'err', text: String(env.body?.error || pick('保存失败', 'Failed to save')) });
        }
      }
    };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    hostWS.send('schedules.list', '', '', {});
    const timer = window.setTimeout(() => setLoading(false), 4000);
    return () => {
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      window.clearTimeout(timer);
    };
  }, [open, pick]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editing) setEditing(false);
        else onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, editing, onClose]);

  const startNew = (tpl?: (typeof TEMPLATES)[number]) => {
    setEditId('');
    setName(tpl ? pick(tpl.zhName, tpl.enName) : '');
    setThreadId(threads[0]?.id || '');
    setKind('cron');
    setCronExpr(tpl ? tpl.cronExpr : '0 9 * * *');
    setRunAtStr(toLocalDatetimeValue(0));
    setPrompt(tpl ? pick(tpl.zhPrompt, tpl.enPrompt) : '');
    setFallbackEngine(true);
    setNotifyChannels(true);
    setFeedback(null);
    setEditing(true);
  };

  const startEdit = (item: ScheduleItem) => {
    setEditId(item.id);
    setName(item.name);
    setThreadId(item.threadId);
    setKind(item.kind === 'once' ? 'once' : 'cron');
    setCronExpr(item.cronExpr || '0 9 * * *');
    setRunAtStr(toLocalDatetimeValue(item.runAtMs));
    setPrompt(item.prompt);
    setFallbackEngine(item.fallbackEngine);
    setNotifyChannels(item.notifyChannels);
    setFeedback(null);
    setEditing(true);
  };

  const submitForm = () => {
    if (!name.trim() || !threadId || !prompt.trim()) {
      setFeedback({ kind: 'err', text: pick('请填写任务名称、执行对象与指令内容', 'Please fill in name, target agent, and prompt') });
      return;
    }
    let runAtMs = 0;
    if (kind === 'once') {
      const parsed = Date.parse(runAtStr);
      if (Number.isNaN(parsed) || parsed <= Date.now()) {
        setFeedback({ kind: 'err', text: pick('请选择一个未来的执行时间', 'Please pick a future date & time') });
        return;
      }
      runAtMs = parsed;
    }
    setSaving(true);
    setFeedback(null);
    hostWS.send('schedules.upsert', '', '', {
      id: editId,
      name: name.trim(),
      threadId,
      prompt: prompt.trim(),
      kind,
      cronExpr: kind === 'cron' ? cronExpr.trim() : '',
      runAtMs,
      enabled: true,
      fallbackEngine,
      notifyChannels,
    });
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
          className="fixed inset-0 z-[72] flex items-center justify-center bg-black/40 p-3 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="flex max-h-[88vh] w-full max-w-[700px] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.42)] ring-1 ring-black/8 dark:ring-white/10"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400">
                  <CalendarClock size={20} />
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[16px] font-bold tracking-tight">{pick('定时任务 (Cron)', 'Scheduled Tasks')}</h2>
                    <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                      {schedules.filter((s) => s.enabled).length} {pick('个运行中', 'active')}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-2)]">
                    {pick('由本机守护节点 7×24 准点触发，支持断额自动切引擎与微信/飞书推送', 'Runs 24/7 on your local host with quota fallback & WeChat/Feishu push')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {!editing && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setLoading(true);
                        hostWS.send('schedules.list', '', '', {});
                      }}
                      title={pick('刷新', 'Refresh')}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                    >
                      <RefreshCw size={13} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
                    </button>
                    <button
                      type="button"
                      disabled={threads.length === 0}
                      onClick={() => startNew()}
                      className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
                    >
                      <Plus size={14} />
                      <span>{pick('新建任务', 'New Schedule')}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {feedback && (
                <div
                  className={`mb-3 flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${
                    feedback.kind === 'ok'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>{feedback.text}</span>
                </div>
              )}

              {editing ? (
                <div className="space-y-4">
                  {/* Quick templates when creating */}
                  {!editId && (
                    <div>
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-[var(--ink-2)]">
                        <Sparkles size={12} className="text-[var(--accent)]" />
                        {pick('一键场景模板', 'Quick Templates')}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.cronExpr + tpl.enName}
                            type="button"
                            onClick={() => {
                              setName(pick(tpl.zhName, tpl.enName));
                              setKind('cron');
                              setCronExpr(tpl.cronExpr);
                              setPrompt(pick(tpl.zhPrompt, tpl.enPrompt));
                            }}
                            className="rounded-2xl bg-[var(--fill-2)] p-2.5 text-left ring-1 ring-black/5 transition hover:bg-[var(--fill)] dark:ring-white/8"
                          >
                            <div className="text-xs font-bold text-[var(--ink)]">{pick(tpl.zhName, tpl.enName)}</div>
                            <div className="mt-1 font-mono text-[10.5px] text-[var(--accent)]">{tpl.cronExpr}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('任务名称', 'Task Name')}</label>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={pick('例如：每日早 9 点代码与服务巡检', 'e.g. Daily 9am Repo & Service Check')}
                        className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm font-medium outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('执行 Agent / 群聊', 'Target Agent / Group')}</label>
                      <AppleSelect
                        value={threadId}
                        onChange={setThreadId}
                        options={threads.map((t) => ({ value: t.id, label: threadLabel(t.id) }))}
                      />
                    </div>
                  </div>

                  {/* Schedule Type */}
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('触发方式', 'Trigger Mode')}</label>
                    <div className="mb-2.5 grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
                      <button
                        type="button"
                        onClick={() => setKind('cron')}
                        className={`h-8 rounded-lg text-xs font-semibold transition ${
                          kind === 'cron' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                        }`}
                      >
                        {pick('周期定时 (Cron)', 'Recurring (Cron)')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setKind('once')}
                        className={`h-8 rounded-lg text-xs font-semibold transition ${
                          kind === 'once' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                        }`}
                      >
                        {pick('一次性定时', 'One-Shot Timer')}
                      </button>
                    </div>

                    {kind === 'cron' ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {CRON_PRESETS.map((p) => (
                            <button
                              key={p.expr}
                              type="button"
                              onClick={() => setCronExpr(p.expr)}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                cronExpr.trim() === p.expr
                                  ? 'bg-[var(--accent)] text-white'
                                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                              }`}
                            >
                              {pick(p.zh, p.en)}
                            </button>
                          ))}
                        </div>
                        <input
                          value={cronExpr}
                          onChange={(e) => setCronExpr(e.target.value)}
                          placeholder="0 9 * * *"
                          className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
                        />
                        <p className="text-[11px] text-[var(--ink-3)]">
                          {pick('标准 5 位 Cron（分 时 日 月 星期，按主机本地时区触发），如 0 9 * * 1-5 表示工作日早 9 点。', 'Standard 5-field cron (min hour day month weekday, host local timezone), e.g. 0 9 * * 1-5.')}
                        </p>
                      </div>
                    ) : (
                      <input
                        type="datetime-local"
                        value={runAtStr}
                        onChange={(e) => setRunAtStr(e.target.value)}
                        className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
                      />
                    )}
                  </div>

                  {/* Prompt */}
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('到点执行的指令', 'Task Prompt')}</label>
                    <textarea
                      rows={4}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder={pick('写清楚希望 Agent 到点后帮你检查或完成什么任务…', 'Describe what the Agent should inspect, build, or report when triggered…')}
                      className="w-full rounded-2xl bg-[var(--fill-2)] p-3 text-sm leading-relaxed outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/8"
                    />
                  </div>

                  {/* Smart Options */}
                  <div className="space-y-2 rounded-2xl bg-[var(--fill-2)] p-3.5">
                    <label className="flex cursor-pointer items-center justify-between gap-3">
                      <span className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                        <Zap size={14} className="text-amber-500" />
                        {pick('额度耗尽时自动切备用引擎执行', 'Auto-fallback to another engine when quota hits 0%')}
                      </span>
                      <input
                        type="checkbox"
                        checked={fallbackEngine}
                        onChange={(e) => setFallbackEngine(e.target.checked)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between gap-3">
                      <span className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                        <Bell size={14} className="text-emerald-500" />
                        {pick('执行完成后自动推送结果到微信 / 飞书', 'Push completed report to WeChat / Feishu')}
                      </span>
                      <input
                        type="checkbox"
                        checked={notifyChannels}
                        onChange={(e) => setNotifyChannels(e.target.checked)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </label>
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="h-9 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                    >
                      {pick('取消', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={submitForm}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                    >
                      {saving && <Loader2 size={13} className="animate-spin" />}
                      <span>{editId ? pick('保存修改', 'Save Changes') : pick('创建并启用', 'Create & Enable')}</span>
                    </button>
                  </div>
                </div>
              ) : loading && schedules.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-14 text-xs text-[var(--ink-2)]">
                  <Loader2 size={22} className="animate-spin text-[var(--accent)]" />
                  <span>{pick('正在读取本机定时任务…', 'Loading local schedules…')}</span>
                </div>
              ) : schedules.length === 0 ? (
                <div className="space-y-4 py-6 text-center">
                  <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-3xl bg-indigo-500/12 text-indigo-500">
                    <Clock size={26} />
                  </div>
                  <div>
                    <div className="text-sm font-bold">{pick('还没有定时任务', 'No scheduled tasks yet')}</div>
                    <p className="mx-auto mt-1 max-w-[420px] text-xs leading-relaxed text-[var(--ink-2)]">
                      {pick('让电脑上的 AI 团队按时巡检服务、汇总 Git 日报或自动跑回归测试，结果直接推到你的微信和飞书。', 'Let your local AI team patrol services, compile daily git digests, or run nightly tests—and push reports straight to your phone.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
                    {TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.enName}
                        type="button"
                        disabled={threads.length === 0}
                        onClick={() => startNew(tpl)}
                        className="group rounded-2xl bg-[var(--fill-2)] p-3.5 ring-1 ring-black/5 transition hover:bg-[var(--fill)] hover:ring-[var(--accent)]/40 disabled:opacity-40 dark:ring-white/8"
                      >
                        <div className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--accent)]">
                          {pick(tpl.zhName, tpl.enName)}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-[var(--accent)]">{tpl.cronExpr}</div>
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--ink-2)]">
                          {pick(tpl.zhPrompt, tpl.enPrompt)}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {schedules.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-2xl border p-3.5 transition ${
                        item.enabled
                          ? 'border-[var(--sep)] bg-[var(--fill-2)]/65'
                          : 'border-transparent bg-[var(--fill-2)]/35 opacity-65'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[var(--ink)]">{item.name}</span>
                            <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent)] ring-1 ring-black/5 dark:ring-white/8">
                              {item.kind === 'once' ? `${pick('单次', 'Once')} ${formatTime(item.runAtMs)}` : item.cronExpr}
                            </span>
                            {item.lastStatus === 'running' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-sky-600 dark:text-sky-300">
                                <Loader2 size={10} className="animate-spin" />
                                {pick('执行中…', 'Running…')}
                              </span>
                            ) : item.lastStatus === 'ok' ? (
                              <span className="rounded-full bg-emerald-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                                {pick(`已运行 ${item.runCount} 次`, `${item.runCount} runs`)}
                              </span>
                            ) : item.lastStatus === 'error' ? (
                              <span className="rounded-full bg-red-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-red-600 dark:text-red-300">
                                {pick('上次异常', 'Last failed')}
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--ink-2)]">
                            <span>{threadLabel(item.threadId)}</span>
                            {item.enabled && item.nextRunMs > 0 && (
                              <span>
                                {pick('下次执行：', 'Next: ')}
                                <b className="font-mono text-[var(--ink)]">{formatTime(item.nextRunMs)}</b>
                              </span>
                            )}
                            {item.fallbackEngine && (
                              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                                <Zap size={10} /> {pick('断额切引擎', 'Fallback')}
                              </span>
                            )}
                            {item.notifyChannels && (
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                <Bell size={10} /> {pick('推手机', 'IM Push')}
                              </span>
                            )}
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-xs text-[var(--ink-2)]">{item.prompt}</p>
                          {item.lastSummary && (
                            <div className="mt-1.5 rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-1.5 text-[11px] text-[var(--ink-2)]">
                              <span className="font-semibold text-[var(--ink)]">{pick('上次结果：', 'Last output: ')}</span>
                              {item.lastSummary}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={item.lastStatus === 'running'}
                            onClick={() => hostWS.send('schedules.runNow', '', '', { id: item.id })}
                            title={pick('立即试跑一次', 'Run now')}
                            className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 text-[11px] font-semibold text-[var(--accent)] transition hover:brightness-95 disabled:opacity-40"
                          >
                            <Play size={11} />
                            <span className="hidden sm:inline">{pick('试跑', 'Run')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(item)}
                            title={pick('编辑', 'Edit')}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => hostWS.send('schedules.toggle', '', '', { id: item.id, enabled: !item.enabled })}
                            title={item.enabled ? pick('暂停', 'Pause') : pick('启用', 'Enable')}
                            className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition ${
                              item.enabled ? 'bg-emerald-500' : 'bg-[var(--fill-strong)]'
                            }`}
                          >
                            <span
                              className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                                item.enabled ? 'translate-x-[19px]' : 'translate-x-[3px]'
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItem(item)}
                            title={pick('删除', 'Delete')}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-3)] hover:bg-red-500/12 hover:text-red-500"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="text-emerald-500" />
              {pick('所有定时规则与执行记录 100% 存储在你的本机 SQLite (node.db)，网页关闭也照常准点运行', 'All schedules persist locally in SQLite (node.db) and run even when your browser is closed')}
            </div>
          </motion.div>

          <ConfirmDialog
            open={Boolean(confirmDeleteItem)}
            tone="danger"
            title={pick(`确认删除定时任务「${confirmDeleteItem?.name || ''}」？`, `Delete schedule "${confirmDeleteItem?.name || ''}"?`)}
            description={pick('删除后将停止后续自动触发，历史已发送的消息记录会保留在原对话中。', 'Stops future automatic triggers; past messages remain in the conversation.')}
            confirmLabel={pick('确认删除', 'Delete')}
            onCancel={() => setConfirmDeleteItem(null)}
            onConfirm={() => {
              if (confirmDeleteItem) {
                hostWS.send('schedules.delete', '', '', { id: confirmDeleteItem.id });
              }
              setConfirmDeleteItem(null);
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
