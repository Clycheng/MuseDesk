import {
  normalizeScheduleThreadId,
  SCHEDULE_TEMPLATES,
  type ScheduleItem,
  toLocalDatetimeValue,
  validateClientCronMinInterval,
} from '@/features/schedules/scheduleHelpers';

export type ScheduleTemplate = (typeof SCHEDULE_TEMPLATES)[number];

export interface ScheduleFormState {
  editId: string;
  name: string;
  threadId: string;
  kind: 'cron' | 'once';
  cronExpr: string;
  runAtStr: string;
  prompt: string;
  enabled: boolean;
  fallbackEngine: boolean;
  notifyChannels: boolean;
}

export type ValidateScheduleUpsertResult = { ok: false; error: string } | { ok: true; payload: Record<string, unknown> };

export function canDispatchScheduleRunNow(item: ScheduleItem, pendingRunIds: ReadonlySet<string>): boolean {
  return item.lastStatus !== 'running' && !pendingRunIds.has(item.id);
}

export function createInitialScheduleForm(params?: { threadId?: string; tpl?: ScheduleTemplate; pick?: (zh: string, en: string) => string }): ScheduleFormState {
  const tpl = params?.tpl;
  const pick = params?.pick ?? ((zh: string) => zh);
  return {
    editId: '', name: tpl ? pick(tpl.zhName, tpl.enName) : '', threadId: params?.threadId ?? '', kind: 'cron',
    cronExpr: tpl ? tpl.cronExpr : '0 9 * * *', runAtStr: toLocalDatetimeValue(0),
    prompt: tpl ? pick(tpl.zhPrompt, tpl.enPrompt) : '', enabled: true, fallbackEngine: true, notifyChannels: true,
  };
}

export function createEditScheduleForm(item: ScheduleItem): ScheduleFormState {
  return {
    editId: item.id, name: item.name, threadId: normalizeScheduleThreadId(item.threadId),
    kind: item.kind === 'once' ? 'once' : 'cron', cronExpr: item.cronExpr || '0 9 * * *',
    runAtStr: toLocalDatetimeValue(item.runAtMs), prompt: item.prompt,
    enabled: item.enabled, fallbackEngine: item.fallbackEngine, notifyChannels: item.notifyChannels,
  };
}

export function validateAndBuildScheduleUpsert(
  form: ScheduleFormState,
  pick: (zh: string, en: string) => string,
  now = Date.now(),
): ValidateScheduleUpsertResult {
  const cleanTid = normalizeScheduleThreadId(form.threadId);
  if (!form.name.trim() || !cleanTid || !form.prompt.trim()) {
    return { ok: false, error: pick('请填写任务名称、执行对象与指令内容', 'Please fill in name, target, and prompt') };
  }
  if (form.kind === 'cron' && form.enabled) {
    const check = validateClientCronMinInterval(form.cronExpr);
    if (!check.ok) return { ok: false, error: check.error };
  }
  let runAtMs = 0;
  if (form.kind === 'once') {
    const parsed = Date.parse(form.runAtStr);
    if (Number.isNaN(parsed) || parsed <= now) {
      return { ok: false, error: pick('请选择一个未来的执行时间', 'Please pick a future date & time') };
    }
    runAtMs = parsed;
  }
  return {
    ok: true,
    payload: {
      id: form.editId,
      name: form.name.trim(),
      threadId: cleanTid,
      prompt: form.prompt.trim(),
      kind: form.kind,
      cronExpr: form.kind === 'cron' ? form.cronExpr.trim() : '',
      runAtMs,
      enabled: form.enabled,
      fallbackEngine: form.fallbackEngine,
      notifyChannels: form.notifyChannels,
    },
  };
}

export function reconcilePendingRunIds(
  prev: ReadonlySet<string>,
  list: ScheduleItem[],
): { next: Set<string>; resolvedIds: string[] } {
  if (prev.size === 0) return { next: new Set(), resolvedIds: [] };
  const next = new Set(prev);
  const resolvedIds: string[] = [];
  for (const it of list) {
    if (next.has(it.id) && (it.lastStatus === 'running' || it.lastStatus === 'ok' || it.lastStatus === 'error')) {
      next.delete(it.id);
      resolvedIds.push(it.id);
    }
  }
  return { next, resolvedIds };
}
