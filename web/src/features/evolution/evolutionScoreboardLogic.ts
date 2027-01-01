export type EvolutionEngineStatus = 'healthy' | 'degraded' | 'cooling_down';

export interface EvolutionEngineScore {
  engine: string; displayName: string; totalTurns: number; okTurns: number; errorTurns: number;
  rateLimitTurns: number; timeoutTurns: number; avgDurationMs: number; recentErrorRate: number;
  coolingDown: boolean; cooldownUntil: number; cooldownReason: string; status: EvolutionEngineStatus;
}

export interface EvolutionAgentScore {
  agentId: string; name: string; role: string; engine: string; totalSteps: number;
  firstPassSteps: number; firstPassRate: number; reworkCount: number; lastActiveAt: number; idleDays: number;
}

export interface EvolutionSkillScore {
  skillId: string; displayName: string; readCount: number; lastUsedAt: number;
}

export interface EvolutionRecommendation {
  id: string; category: 'engine_fallback' | 'agent_prompt_tune' | 'agent_idle_prune';
  severity: 'warn' | 'info'; subjectId: string; title: string; detail: string; suggestedAlternative?: string;
}

export interface EvolutionScoreboardState {
  workspaceId: string; windowDays: number; generatedAt: number;
  engines: EvolutionEngineScore[]; agents: EvolutionAgentScore[];
  skills: EvolutionSkillScore[]; recommendations: EvolutionRecommendation[];
}

export interface ScoreboardOverview {
  totalTurns: number; coolingEngineCount: number; agentCount: number;
  recommendationCount: number; totalSkillReads: number;
}

const STATUS_RANK: Record<EvolutionEngineStatus, number> = { cooling_down: 0, degraded: 1, healthy: 2 };
const asRec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const asNum = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const asStr = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb);
const asStatus = (v: unknown): EvolutionEngineStatus => (v === 'cooling_down' || v === 'degraded' ? v : 'healthy');
const asCategory = (v: unknown): EvolutionRecommendation['category'] =>
  v === 'engine_fallback' || v === 'agent_idle_prune' ? v : 'agent_prompt_tune';
const mapRecords = <T,>(raw: unknown, key: string, mapFn: (r: Record<string, unknown>) => T): T[] =>
  (Array.isArray(raw) ? raw : []).map(asRec).filter((r): r is Record<string, unknown> => Boolean(r && asStr(r[key]))).map(mapFn);

export function parseEvolutionScoreboardPayload(raw: unknown): EvolutionScoreboardState | null {
  const b = asRec(raw);
  const workspaceId = b ? asStr(b.workspaceId).trim() : '';
  if (!b || !workspaceId) return null;
  const engines = mapRecords(b.engines, 'engine', (r) => ({
    engine: asStr(r.engine), displayName: asStr(r.displayName, asStr(r.engine)),
    totalTurns: asNum(r.totalTurns), okTurns: asNum(r.okTurns), errorTurns: asNum(r.errorTurns),
    rateLimitTurns: asNum(r.rateLimitTurns), timeoutTurns: asNum(r.timeoutTurns),
    avgDurationMs: asNum(r.avgDurationMs), recentErrorRate: asNum(r.recentErrorRate),
    coolingDown: Boolean(r.coolingDown), cooldownUntil: asNum(r.cooldownUntil),
    cooldownReason: asStr(r.cooldownReason), status: asStatus(r.status),
  }));
  const agents = mapRecords(b.agents, 'agentId', (r) => ({
    agentId: asStr(r.agentId), name: asStr(r.name, asStr(r.agentId)), role: asStr(r.role), engine: asStr(r.engine),
    totalSteps: asNum(r.totalSteps), firstPassSteps: asNum(r.firstPassSteps), firstPassRate: asNum(r.firstPassRate, 1),
    reworkCount: asNum(r.reworkCount), lastActiveAt: asNum(r.lastActiveAt), idleDays: asNum(r.idleDays),
  }));
  const skills = mapRecords(b.skills, 'skillId', (r) => ({
    skillId: asStr(r.skillId), displayName: asStr(r.displayName, asStr(r.skillId)),
    readCount: asNum(r.readCount), lastUsedAt: asNum(r.lastUsedAt),
  }));
  const recommendations = mapRecords<EvolutionRecommendation>(b.recommendations, 'id', (r) => ({
    id: asStr(r.id), category: asCategory(r.category), severity: r.severity === 'warn' ? 'warn' : 'info',
    subjectId: asStr(r.subjectId), title: asStr(r.title), detail: asStr(r.detail),
    suggestedAlternative: asStr(r.suggestedAlternative) || undefined,
  }));
  return {
    workspaceId, windowDays: Math.max(1, Math.min(90, asNum(b.windowDays, 7))),
    generatedAt: asNum(b.generatedAt), engines, agents, skills, recommendations,
  };
}

export function isScoreboardForWorkspace(payload: EvolutionScoreboardState | null, activeWorkspaceId: string): boolean {
  return Boolean(payload && payload.workspaceId.trim() === (activeWorkspaceId.trim() || 'ws_general'));
}

export function formatPercent(rate: number): string {
  return `${Math.round(Math.max(0, Math.min(1, Number.isFinite(rate) ? rate : 0)) * 100)}%`;
}

export function formatDurationSec(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '-';
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export function formatCooldownRemaining(cooldownUntil: number, nowMs = Date.now()): string {
  if (!Number.isFinite(cooldownUntil) || cooldownUntil <= nowMs) return '即将恢复';
  return `${Math.max(1, Math.ceil((cooldownUntil - nowMs) / 60000))} 分钟后恢复`;
}

export function resolveEngineHealthBadge(status: EvolutionEngineStatus): { label: string; toneClass: string } {
  if (status === 'cooling_down') return { label: '冷却降权', toneClass: 'bg-red-500/12 text-red-600 dark:text-red-300' };
  if (status === 'degraded') return { label: '波动预警', toneClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' };
  return { label: '健康', toneClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' };
}

export function sortEnginesForScoreboard(engines: readonly EvolutionEngineScore[]): EvolutionEngineScore[] {
  return [...engines].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.totalTurns - a.totalTurns || a.engine.localeCompare(b.engine));
}

export function sortAgentsForScoreboard(agents: readonly EvolutionAgentScore[]): EvolutionAgentScore[] {
  return [...agents].sort((a, b) => b.reworkCount - a.reworkCount || b.totalSteps - a.totalSteps || b.idleDays - a.idleDays || a.name.localeCompare(b.name));
}

export function summarizeScoreboardOverview(state: EvolutionScoreboardState | null): ScoreboardOverview {
  if (!state) return { totalTurns: 0, coolingEngineCount: 0, agentCount: 0, recommendationCount: 0, totalSkillReads: 0 };
  return {
    totalTurns: state.engines.reduce((sum, e) => sum + e.totalTurns, 0),
    coolingEngineCount: state.engines.filter((e) => e.coolingDown || e.status === 'cooling_down').length,
    agentCount: state.agents.length,
    recommendationCount: state.recommendations.length,
    totalSkillReads: state.skills.reduce((sum, s) => sum + s.readCount, 0),
  };
}
