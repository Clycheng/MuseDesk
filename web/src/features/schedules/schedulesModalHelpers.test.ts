import { describe, expect, it } from 'vitest';
import { SCHEDULE_TEMPLATES, type ScheduleItem } from '@/features/schedules/scheduleHelpers';
import {
  canDispatchScheduleRunNow,
  createEditScheduleForm,
  createInitialScheduleForm,
  reconcilePendingRunIds,
  validateAndBuildScheduleUpsert,
} from './schedulesModalHelpers';

const pickZh = (zh: string) => zh;

function makeSchedule(overrides: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id: 'sch_1',
    name: 'Morning Digest',
    threadId: 't_1',
    prompt: 'Summarize progress',
    kind: 'cron',
    cronExpr: '0 9 * * *',
    runAtMs: 0,
    enabled: true,
    fallbackEngine: true,
    notifyChannels: true,
    nextRunMs: 0,
    lastRunMs: 0,
    lastStatus: '',
    lastSummary: '',
    runCount: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe('schedulesModalHelpers', () => {
  it('guards manual runNow dispatch and creates initial/edit form states cleanly', () => {
    const item = makeSchedule({ id: 'sch_run', threadId: 'h1:t_9', kind: 'once', runAtMs: 1_800_000_000_000 });
    expect(canDispatchScheduleRunNow(item, new Set())).toBe(true);
    expect(canDispatchScheduleRunNow(item, new Set(['sch_run']))).toBe(false);
    expect(canDispatchScheduleRunNow({ ...item, lastStatus: 'running' }, new Set())).toBe(false);

    const fromTpl = createInitialScheduleForm({ threadId: 't_1', tpl: SCHEDULE_TEMPLATES[0], pick: pickZh });
    expect(fromTpl.editId).toBe('');
    expect(fromTpl.threadId).toBe('t_1');
    expect(fromTpl.name).toBe(SCHEDULE_TEMPLATES[0].zhName);
    expect(fromTpl.cronExpr).toBe(SCHEDULE_TEMPLATES[0].cronExpr);

    const editForm = createEditScheduleForm(item);
    expect(editForm.editId).toBe('sch_run');
    expect(editForm.threadId).toBe('t_9');
    expect(editForm.kind).toBe('once');
  });

  it('validates required fields, cron min interval when enabled, and once future timestamp', () => {
    const base = createInitialScheduleForm({ threadId: 't_1' });
    expect(validateAndBuildScheduleUpsert(base, pickZh)).toMatchObject({ ok: false });

    const fastCron = { ...base, name: 'Too fast', prompt: 'ping', cronExpr: '* * * * *', enabled: true };
    expect(validateAndBuildScheduleUpsert(fastCron, pickZh)).toMatchObject({ ok: false });

    const disabledFastCron = { ...fastCron, enabled: false };
    expect(validateAndBuildScheduleUpsert(disabledFastCron, pickZh)).toMatchObject({
      ok: true,
      payload: { name: 'Too fast', threadId: 't_1', cronExpr: '* * * * *', enabled: false },
    });

    const now = Date.UTC(2026, 11, 31, 12, 0, 0);
    const pastOnce = { ...base, name: 'Past', prompt: 'run', kind: 'once' as const, runAtStr: '2026-12-31T11:00:00Z' };
    expect(validateAndBuildScheduleUpsert(pastOnce, pickZh, now)).toMatchObject({ ok: false });

    const invalidOnce = { ...pastOnce, runAtStr: 'not-a-date' };
    expect(validateAndBuildScheduleUpsert(invalidOnce, pickZh, now)).toMatchObject({ ok: false });

    const futureIso = '2027-01-01T08:30:00Z';
    const futureOnce = { ...pastOnce, name: 'Future', runAtStr: futureIso };
    expect(validateAndBuildScheduleUpsert(futureOnce, pickZh, now)).toEqual({
      ok: true,
      payload: {
        id: '',
        name: 'Future',
        threadId: 't_1',
        prompt: 'run',
        kind: 'once',
        cronExpr: '',
        runAtMs: Date.parse(futureIso),
        enabled: true,
        fallbackEngine: true,
        notifyChannels: true,
      },
    });
  });

  it('reconciles pendingRunIds by clearing only running/ok/error entries and reporting resolvedIds', () => {
    const prev = new Set(['s1', 's2', 's3', 's4']);
    const list: ScheduleItem[] = [
      makeSchedule({ id: 's1', lastStatus: 'running' }),
      makeSchedule({ id: 's2', lastStatus: 'ok' }),
      makeSchedule({ id: 's3', lastStatus: 'error' }),
      makeSchedule({ id: 's4', lastStatus: '' }),
    ];
    const { next, resolvedIds } = reconcilePendingRunIds(prev, list);
    expect(resolvedIds).toEqual(['s1', 's2', 's3']);
    expect(Array.from(next)).toEqual(['s4']);
  });
});
