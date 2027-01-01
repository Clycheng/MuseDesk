import { describe, expect, it } from 'vitest';
import {
  formatCooldownRemaining,
  formatDurationSec,
  formatPercent,
  isScoreboardForWorkspace,
  parseEvolutionScoreboardPayload,
  resolveEngineHealthBadge,
  sortAgentsForScoreboard,
  sortEnginesForScoreboard,
  summarizeScoreboardOverview,
} from './evolutionScoreboardLogic';

describe('evolutionScoreboardLogic (pure Node)', () => {
  it('parses valid evolution.scoreboard.state payloads and rejects malformed inputs', () => {
    expect(parseEvolutionScoreboardPayload(null)).toBeNull();
    expect(parseEvolutionScoreboardPayload({ workspaceId: '   ' })).toBeNull();

    const parsed = parseEvolutionScoreboardPayload({
      workspaceId: 'ws_alpha',
      windowDays: 300,
      generatedAt: 1700000000000,
      engines: [
        { engine: 'codex', displayName: 'Codex', totalTurns: 10, okTurns: 6, errorTurns: 1, rateLimitTurns: 2, timeoutTurns: 1, avgDurationMs: 2450, recentErrorRate: 0.5, coolingDown: true, cooldownUntil: 1700000600000, cooldownReason: '429 spike', status: 'cooling_down' },
        { engine: 'claude', displayName: 'Claude', totalTurns: 20, okTurns: 19, errorTurns: 1, rateLimitTurns: 0, timeoutTurns: 0, avgDurationMs: 1200, recentErrorRate: 0.05, coolingDown: false, cooldownUntil: 0, cooldownReason: '', status: 'healthy' },
      ],
      agents: [
        { agentId: 'a1', name: '前端', role: 'Web', engine: 'antigravity', totalSteps: 5, firstPassSteps: 5, firstPassRate: 1, reworkCount: 0, lastActiveAt: 1700000000000, idleDays: 0 },
        { agentId: 'a2', name: '文案', role: 'Copy', engine: 'codex', totalSteps: 4, firstPassSteps: 1, firstPassRate: 0.25, reworkCount: 3, lastActiveAt: 1698000000000, idleDays: 18 },
      ],
      skills: [{ skillId: 'prd-spec-writer', displayName: 'prd-spec-writer', readCount: 4, lastUsedAt: 1700000000000 }],
      recommendations: [{ id: 'rec_1', category: 'engine_fallback', severity: 'warn', subjectId: 'codex', title: 'Codex 波动', detail: '建议切换', suggestedAlternative: 'claude' }],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.windowDays).toBe(90);
    expect(parsed?.engines).toHaveLength(2);
    expect(parsed?.agents).toHaveLength(2);
    expect(parsed?.skills[0].readCount).toBe(4);
    expect(parsed?.recommendations[0].suggestedAlternative).toBe('claude');
  });

  it('strictly filters scoreboard frames by active workspaceId to prevent cross-workspace bleed', () => {
    const state = parseEvolutionScoreboardPayload({ workspaceId: 'ws_alpha', windowDays: 7, engines: [], agents: [], skills: [], recommendations: [] });
    expect(isScoreboardForWorkspace(state, 'ws_alpha')).toBe(true);
    expect(isScoreboardForWorkspace(state, 'ws_beta')).toBe(false);
    expect(isScoreboardForWorkspace(null, 'ws_alpha')).toBe(false);

    const general = parseEvolutionScoreboardPayload({ workspaceId: 'ws_general', windowDays: 7, engines: [], agents: [], skills: [], recommendations: [] });
    expect(isScoreboardForWorkspace(general, '')).toBe(true);
  });

  it('formats percentages, durations, cooldown countdowns, and 3-state engine health badges', () => {
    expect(formatPercent(0.846)).toBe('85%');
    expect(formatPercent(-0.2)).toBe('0%');
    expect(formatPercent(1.5)).toBe('100%');

    expect(formatDurationSec(0)).toBe('-');
    expect(formatDurationSec(420)).toBe('420ms');
    expect(formatDurationSec(2450)).toBe('2.5s');

    expect(formatCooldownRemaining(1000, 1000)).toBe('即将恢复');
    expect(formatCooldownRemaining(1000 + 5 * 60000, 1000)).toBe('5 分钟后恢复');

    expect(resolveEngineHealthBadge('cooling_down').label).toBe('冷却降权');
    expect(resolveEngineHealthBadge('degraded').label).toBe('波动预警');
    expect(resolveEngineHealthBadge('healthy').label).toBe('健康');
  });

  it('sorts engines and agents immutably and summarizes overview metrics accurately', () => {
    const state = parseEvolutionScoreboardPayload({
      workspaceId: 'ws_alpha',
      windowDays: 7,
      engines: [
        { engine: 'claude', displayName: 'Claude', totalTurns: 12, status: 'healthy', coolingDown: false },
        { engine: 'antigravity', displayName: 'Antigravity', totalTurns: 8, status: 'degraded', coolingDown: false },
        { engine: 'codex', displayName: 'Codex', totalTurns: 5, status: 'cooling_down', coolingDown: true },
      ],
      agents: [
        { agentId: 'a1', name: 'Stable', totalSteps: 6, reworkCount: 0, idleDays: 1 },
        { agentId: 'a2', name: 'Rework', totalSteps: 4, reworkCount: 3, idleDays: 2 },
        { agentId: 'a3', name: 'Idle', totalSteps: 0, reworkCount: 0, idleDays: 20 },
      ],
      skills: [{ skillId: 's1', readCount: 3 }, { skillId: 's2', readCount: 5 }],
      recommendations: [{ id: 'r1', category: 'agent_prompt_tune', severity: 'warn', subjectId: 'a2', title: 'T', detail: 'D' }],
    });

    expect(sortEnginesForScoreboard(state!.engines).map((e) => e.engine)).toEqual(['codex', 'antigravity', 'claude']);
    expect(state!.engines[0].engine).toBe('claude');
    expect(sortAgentsForScoreboard(state!.agents).map((a) => a.agentId)).toEqual(['a2', 'a1', 'a3']);
    expect(summarizeScoreboardOverview(state)).toEqual({
      totalTurns: 25, coolingEngineCount: 1, agentCount: 3, recommendationCount: 1, totalSkillReads: 8,
    });
    expect(summarizeScoreboardOverview(null).totalTurns).toBe(0);
  });
});
