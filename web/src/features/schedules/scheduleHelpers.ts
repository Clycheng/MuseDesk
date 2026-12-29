import { GENERAL_WORKSPACE_ID, matchesSelectedWorkspace } from '@/features/sidebar/workspaceScope';
import type { Agent, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface ScheduleItem {
  id: string; name: string; threadId: string; workspaceId?: string; prompt: string;
  kind: 'cron' | 'once'; cronExpr: string; runAtMs: number; enabled: boolean;
  fallbackEngine: boolean; notifyChannels: boolean; nextRunMs: number; lastRunMs: number;
  lastStatus: '' | 'running' | 'ok' | 'error'; lastSummary: string; runCount: number;
  createdAt: number; updatedAt: number;
}

export const CRON_PRESETS = [
  { zh: '每 15 分钟', en: 'Every 15m', expr: '*/15 * * * *' },
  { zh: '每小时整点', en: 'Hourly', expr: '0 * * * *' },
  { zh: '每天 09:00', en: 'Daily 09:00', expr: '0 9 * * *' },
  { zh: '工作日 09:00', en: 'Weekdays 09:00', expr: '0 9 * * 1-5' },
  { zh: '每周五 18:00', en: 'Fridays 18:00', expr: '0 18 * * 5' },
];

export const SCHEDULE_TEMPLATES = [
  {
    zhName: '每日早报与 Git 汇总', enName: 'Daily Morning Git Digest', cronExpr: '0 9 * * *',
    zhPrompt: '汇总昨天所有代码提交、未解决的 TODO 和当前分支状态，生成一份简洁的今日开发早报。',
    enPrompt: 'Summarize yesterday’s git commits, open TODOs, and current branch status into a concise morning digest.',
  },
  {
    zhName: '每 30 分钟服务巡检', enName: '30-Min Service Patrol', cronExpr: '*/30 * * * *',
    zhPrompt: '检查线上健康接口、容器运行状态与最近错误日志；一切正常则简短汇报，如发现异常请定位根因并给出修复建议。',
    enPrompt: 'Check service health endpoints, container status, and recent error logs. Report briefly if healthy, or diagnose any anomalies.',
  },
  {
    zhName: '每周五项目周报', enName: 'Friday Weekly Report', cronExpr: '0 18 * * 5',
    zhPrompt: '整理本周完成的功能交付、修复的 Bug、关键架构改动和下周优先级建议，输出结构化 Markdown 周报。',
    enPrompt: 'Compile a structured Markdown weekly report covering shipped features, bug fixes, and next week’s priorities.',
  },
];

export function formatScheduleTime(ms: number): string {
  if (!ms || ms <= 0) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatScheduleCountdown(nextRunMs: number, nowMs = Date.now(), isZh = true): string {
  if (!nextRunMs || nextRunMs <= 0) return '';
  const diffMs = nextRunMs - nowMs;
  const clock = formatScheduleTime(nextRunMs);
  if (diffMs <= 60_000) return isZh ? `即将触发 · ${clock}` : `Soon · ${clock}`;
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return isZh ? `${mins} 分钟后 · ${clock}` : `in ${mins}m · ${clock}`;
  const hours = Math.floor(mins / 60), rem = mins % 60;
  if (hours < 24) return isZh ? `${hours} 小时${rem > 0 ? ` ${rem} 分钟` : ''}后 · ${clock}` : `in ${hours}h${rem > 0 ? ` ${rem}m` : ''} · ${clock}`;
  return isZh ? `${Math.floor(hours / 24)} 天后 · ${clock}` : `in ${Math.floor(hours / 24)}d · ${clock}`;
}

export function toLocalDatetimeValue(ms: number): string {
  const d = ms > 0 ? new Date(ms) : new Date(Date.now() + 30 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function normalizeScheduleThreadId(idOrScoped: string): string {
  const clean = String(idOrScoped || '').trim();
  const idx = clean.indexOf(':');
  return idx > 0 ? clean.slice(idx + 1) : clean;
}

export function filterThreadsByWorkspace(threads: Thread[], activeWorkspaceId: string, workspaces: WorkspaceInfo[]): Thread[] {
  const targetWs = activeWorkspaceId && activeWorkspaceId !== 'all' ? activeWorkspaceId : GENERAL_WORKSPACE_ID;
  return threads.filter((t) => matchesSelectedWorkspace(targetWs, workspaces, t.workspace, t.workspaceId));
}

export function filterSchedulesByWorkspace(
  schedules: ScheduleItem[], activeWorkspaceId: string, threads: Thread[], workspaces: WorkspaceInfo[],
): ScheduleItem[] {
  const targetWs = activeWorkspaceId && activeWorkspaceId !== 'all' ? activeWorkspaceId : GENERAL_WORKSPACE_ID;
  const threadByRaw = new Map<string, Thread>();
  for (const t of threads) {
    const raw = (t.rawId || normalizeScheduleThreadId(t.id)).trim();
    if (raw) threadByRaw.set(raw, t);
    threadByRaw.set(t.id, t);
  }
  return schedules.filter((item) => {
    const itemWs = (item.workspaceId || '').trim();
    if (itemWs) return matchesSelectedWorkspace(targetWs, workspaces, undefined, itemWs);
    const th = threadByRaw.get(item.threadId) || threadByRaw.get(normalizeScheduleThreadId(item.threadId));
    return Boolean(th && matchesSelectedWorkspace(targetWs, workspaces, th.workspace, th.workspaceId));
  });
}

export function resolveScheduleThreadLabel(tid: string, threads: Thread[], agents: Agent[]): string {
  const raw = normalizeScheduleThreadId(tid);
  const th = threads.find((t) => t.id === tid || t.rawId === raw || normalizeScheduleThreadId(t.id) === raw);
  if (!th) return raw || tid;
  if (th.type === 'group') return `👥 ${th.name}`;
  const ag = agents.find((a) => a.id === th.agentId || a.rawId === th.agentId);
  return ag ? `${ag.name} (${ag.engine})` : th.name;
}

function parseCronField(field: string, min: number, max: number, isDow = false): Set<number> | null {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const seg = part.trim();
    if (!seg) return null;
    const [rangePart, stepPart, extra] = seg.split('/');
    if (extra !== undefined) return null;
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;
    let start = min, end = max;
    if (rangePart !== '*') {
      const [aStr, bStr, extraR] = rangePart.split('-');
      if (extraR !== undefined) return null;
      start = Number(aStr);
      end = bStr !== undefined ? Number(bStr) : stepPart !== undefined ? max : start;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) return null;
    }
    for (let v = start; v <= end; v += step) out.add(isDow && v === 7 ? 0 : v);
  }
  return out.size > 0 ? out : null;
}

export function validateClientCronMinInterval(expr: string, minGapMinutes = 5): { ok: true } | { ok: false; error: string } {
  const fields = String(expr || '').trim().split(/\s+/).filter(Boolean);
  if (fields.length !== 5) return { ok: false, error: 'Cron 表达式格式有误（需标准 5 位：分 时 日 月 星期）' };
  const mins = parseCronField(fields[0], 0, 59), hours = parseCronField(fields[1], 0, 23);
  const doms = parseCronField(fields[2], 1, 31), months = parseCronField(fields[3], 1, 12), dows = parseCronField(fields[4], 0, 7, true);
  if (!mins || !hours || !doms || !months || !dows) return { ok: false, error: 'Cron 字段取值超出合法范围，请检查分/时/日/月/星期' };
  const domWild = fields[2] === '*', dowWild = fields[4] === '*';
  const cur = new Date(Date.UTC(2026, 0, 1, 0, 0, 0)), limitMs = cur.getTime() + 4 * 366 * 86_400_000;
  let prevMs = -1, found = 0;
  while (found < 12 && cur.getTime() <= limitMs) {
    if (!months.has(cur.getUTCMonth() + 1)) { cur.setUTCMonth(cur.getUTCMonth() + 1, 1); cur.setUTCHours(0, 0, 0, 0); continue; }
    const domMatch = doms.has(cur.getUTCDate()), dowMatch = dows.has(cur.getUTCDay());
    const dayOk = domWild && dowWild ? true : domWild ? dowMatch : dowWild ? domMatch : domMatch || dowMatch;
    if (!dayOk) { cur.setUTCDate(cur.getUTCDate() + 1); cur.setUTCHours(0, 0, 0, 0); continue; }
    if (!hours.has(cur.getUTCHours())) { cur.setUTCHours(cur.getUTCHours() + 1, 0, 0, 0); continue; }
    if (!mins.has(cur.getUTCMinutes())) { cur.setUTCMinutes(cur.getUTCMinutes() + 1, 0, 0); continue; }
    const hitMs = cur.getTime();
    if (prevMs >= 0 && hitMs - prevMs < minGapMinutes * 60_000) {
      return { ok: false, error: `定时规则触发过密（最小间隔需 >= ${minGapMinutes} 分钟），请调整 cron 表达式` };
    }
    prevMs = hitMs; found += 1; cur.setUTCMinutes(cur.getUTCMinutes() + 1, 0, 0);
  }
  return found > 0 ? { ok: true } : { ok: false, error: 'Cron 表达式在未来 4 年内无触发时间，请检查日期组合' };
}
