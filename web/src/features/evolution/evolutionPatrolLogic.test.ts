import { describe, expect, it } from 'vitest';
import {
  canStartSelfHeal,
  type EvolutionDefectItem,
  formatPatrolTime,
  isPatrolStateForWorkspace,
  parseEvolutionPatrolActionResult,
  parseEvolutionPatrolState,
  resolveSelfHealStageMeta,
  resolveSignalLabel,
} from './evolutionPatrolLogic';

const sampleDefect: EvolutionDefectItem = {
  id: 'def_0123456789abcdef',
  workspaceId: 'ws_alpha',
  signalType: 'nproc_high',
  severity: 'critical',
  fingerprint: 'nproc:high',
  title: '本机进程水位偏高 (84%)',
  evidence: 'current=840/1000',
  hitCount: 2,
  status: 'open',
  firstSeenAt: 1000,
  lastSeenAt: 2000,
};

describe('evolutionPatrolLogic (pure Node)', () => {
  it('parses patrol state & action results safely and rejects malformed inputs', () => {
    expect(parseEvolutionPatrolState(null)).toBeNull();
    expect(parseEvolutionPatrolState({ workspaceId: '  ' })).toBeNull();
    expect(parseEvolutionPatrolActionResult({ ok: true, workspaceId: 'ws_a' })).toBeNull();

    const parsed = parseEvolutionPatrolState({
      workspaceId: 'ws_alpha',
      selfHealEnabled: true,
      cloudSandboxBlocked: false,
      dailyLimit: 1,
      runsLast24h: 0,
      remainingToday: 1,
      lastPatrolAt: 1735756800000,
      defects: [sampleDefect],
      latestRun: {
        id: 'shr_1', workspaceId: 'ws_alpha', defectId: sampleDefect.id,
        branchName: 'selfheal/def_0123456789abcdef', worktreePath: '/ws/.musedesk/selfheal/def_0123456789abcdef',
        stage: 'awaiting_owner_merge', redEvidence: 'red', greenEvidence: 'green', diffStat: '1 file changed',
        errorMsg: '', startedAt: 100, finishedAt: 200, cleanedAt: 0,
      },
    });
    expect(parsed?.defects).toHaveLength(1);
    expect(parsed?.latestRun?.stage).toBe('awaiting_owner_merge');
    expect(parsed?.remainingToday).toBe(1);

    const actionRes = parseEvolutionPatrolActionResult({
      ok: true, action: 'patrol', workspaceId: 'ws_alpha', newCount: 1, updatedCount: 2,
    });
    expect(actionRes).toMatchObject({ ok: true, action: 'patrol', newCount: 1, updatedCount: 2 });
  });

  it('strictly filters patrol frames by active workspaceId', () => {
    const state = parseEvolutionPatrolState({ workspaceId: 'ws_alpha', defects: [] });
    expect(isPatrolStateForWorkspace(state, 'ws_alpha')).toBe(true);
    expect(isPatrolStateForWorkspace(state, 'ws_beta')).toBe(false);
    expect(isPatrolStateForWorkspace(null, 'ws_alpha')).toBe(false);

    const general = parseEvolutionPatrolState({ workspaceId: 'ws_general', defects: [] });
    expect(isPatrolStateForWorkspace(general, '')).toBe(true);
  });

  it('enforces all L3 self-heal gates (sandbox, toggle, daily quota, defect status, in-flight run)', () => {
    expect(canStartSelfHeal(null, sampleDefect).allowed).toBe(false);

    const base = parseEvolutionPatrolState({
      workspaceId: 'ws_alpha', selfHealEnabled: true, cloudSandboxBlocked: false,
      dailyLimit: 1, runsLast24h: 0, remainingToday: 1, defects: [sampleDefect],
    })!;
    expect(canStartSelfHeal(base, sampleDefect)).toEqual({ allowed: true, reason: '' });
    expect(canStartSelfHeal({ ...base, cloudSandboxBlocked: true }, sampleDefect).allowed).toBe(false);
    expect(canStartSelfHeal({ ...base, selfHealEnabled: false }, sampleDefect).allowed).toBe(false);
    expect(canStartSelfHeal({ ...base, remainingToday: 0 }, sampleDefect).allowed).toBe(false);
    expect(canStartSelfHeal(base, { ...sampleDefect, status: 'dismissed' }).allowed).toBe(false);
    expect(
      canStartSelfHeal(
        {
          ...base,
          latestRun: {
            id: 'shr_busy', workspaceId: 'ws_alpha', defectId: sampleDefect.id,
            branchName: 'selfheal/def_0123456789abcdef', worktreePath: '/wt', stage: 'red_test_recorded',
            redEvidence: '', greenEvidence: '', diffStat: '', errorMsg: '', startedAt: 1, finishedAt: 0, cleanedAt: 0,
          },
        },
        sampleDefect,
      ).allowed,
    ).toBe(false);
  });

  it('maps 4-gate self-heal stages, signal labels, and patrol timestamps', () => {
    expect(resolveSelfHealStageMeta('worktree_ready').step).toBe(1);
    expect(resolveSelfHealStageMeta('red_test_recorded').step).toBe(2);
    expect(resolveSelfHealStageMeta('green_verified').step).toBe(3);
    expect(resolveSelfHealStageMeta('awaiting_owner_merge').step).toBe(4);
    expect(resolveSelfHealStageMeta('cleaned_up').label).toContain('清理');
    expect(resolveSelfHealStageMeta('failed').step).toBe(0);

    expect(resolveSignalLabel('nproc_high')).toBe('进程水位');
    expect(resolveSignalLabel('engine_degraded')).toBe('引擎波动');
    expect(resolveSignalLabel('task_stalled')).toBe('任务停滞');
    expect(resolveSignalLabel('disk_wal_warn')).toBe('磁盘/WAL');
    expect(formatPatrolTime(0)).toBe('尚未巡检');
    expect(formatPatrolTime(1735756800000)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
