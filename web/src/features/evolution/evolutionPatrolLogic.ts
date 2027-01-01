export type EvolutionSignalType = 'nproc_high' | 'engine_degraded' | 'task_stalled' | 'disk_wal_warn';
export type EvolutionDefectSeverity = 'critical' | 'warn';
export type EvolutionDefectStatus = 'open' | 'dismissed' | 'selfheal_candidate';
export type SelfHealStage = 'worktree_ready' | 'red_test_recorded' | 'green_verified' | 'awaiting_owner_merge' | 'failed' | 'cleaned_up';

export interface EvolutionDefectItem {
  id: string; workspaceId: string; signalType: EvolutionSignalType; severity: EvolutionDefectSeverity;
  fingerprint: string; title: string; evidence: string; hitCount: number;
  status: EvolutionDefectStatus; firstSeenAt: number; lastSeenAt: number;
}

export interface EvolutionSelfHealRun {
  id: string; workspaceId: string; defectId: string; branchName: string; worktreePath: string;
  stage: SelfHealStage; redEvidence: string; greenEvidence: string; diffStat: string;
  errorMsg: string; startedAt: number; finishedAt: number; cleanedAt: number;
}

export interface EvolutionPatrolState {
  workspaceId: string; selfHealEnabled: boolean; cloudSandboxBlocked: boolean;
  dailyLimit: number; runsLast24h: number; remainingToday: number; lastPatrolAt: number;
  defects: EvolutionDefectItem[]; latestRun: EvolutionSelfHealRun | null;
}

export interface EvolutionPatrolActionResult {
  ok: boolean; action: string; workspaceId: string;
  newCount?: number; updatedCount?: number; defectId?: string;
  selfHealEnabled?: boolean; cloudSandboxBlocked?: boolean; run?: EvolutionSelfHealRun; error?: string;
}

const asRec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const asStr = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb);
const asNum = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const asSignal = (v: unknown): EvolutionSignalType =>
  v === 'nproc_high' || v === 'engine_degraded' || v === 'task_stalled' || v === 'disk_wal_warn' ? v : 'engine_degraded';
const asDefectStatus = (v: unknown): EvolutionDefectStatus =>
  v === 'dismissed' || v === 'selfheal_candidate' ? v : 'open';
const asStage = (v: unknown): SelfHealStage =>
  v === 'worktree_ready' || v === 'red_test_recorded' || v === 'green_verified' || v === 'awaiting_owner_merge' || v === 'failed' || v === 'cleaned_up'
    ? v : 'failed';

function parseDefect(raw: unknown): EvolutionDefectItem | null {
  const r = asRec(raw);
  const id = r ? asStr(r.id).trim() : '';
  if (!r || !id) return null;
  return {
    id, workspaceId: asStr(r.workspaceId, 'ws_general'), signalType: asSignal(r.signalType),
    severity: r.severity === 'critical' ? 'critical' : 'warn', fingerprint: asStr(r.fingerprint),
    title: asStr(r.title, id), evidence: asStr(r.evidence), hitCount: asNum(r.hitCount, 1),
    status: asDefectStatus(r.status), firstSeenAt: asNum(r.firstSeenAt), lastSeenAt: asNum(r.lastSeenAt),
  };
}

function parseRun(raw: unknown): EvolutionSelfHealRun | null {
  const r = asRec(raw);
  const id = r ? asStr(r.id).trim() : '';
  if (!r || !id) return null;
  return {
    id, workspaceId: asStr(r.workspaceId, 'ws_general'), defectId: asStr(r.defectId),
    branchName: asStr(r.branchName), worktreePath: asStr(r.worktreePath), stage: asStage(r.stage),
    redEvidence: asStr(r.redEvidence), greenEvidence: asStr(r.greenEvidence), diffStat: asStr(r.diffStat),
    errorMsg: asStr(r.errorMsg), startedAt: asNum(r.startedAt), finishedAt: asNum(r.finishedAt), cleanedAt: asNum(r.cleanedAt),
  };
}

export function parseEvolutionPatrolState(raw: unknown): EvolutionPatrolState | null {
  const b = asRec(raw);
  const workspaceId = b ? asStr(b.workspaceId).trim() : '';
  if (!b || !workspaceId) return null;
  const defects = (Array.isArray(b.defects) ? b.defects : []).map(parseDefect).filter((d): d is EvolutionDefectItem => d !== null);
  return {
    workspaceId, selfHealEnabled: Boolean(b.selfHealEnabled), cloudSandboxBlocked: Boolean(b.cloudSandboxBlocked),
    dailyLimit: Math.max(1, asNum(b.dailyLimit, 1)), runsLast24h: Math.max(0, asNum(b.runsLast24h)),
    remainingToday: Math.max(0, asNum(b.remainingToday)), lastPatrolAt: asNum(b.lastPatrolAt),
    defects, latestRun: parseRun(b.latestRun),
  };
}

export function parseEvolutionPatrolActionResult(raw: unknown): EvolutionPatrolActionResult | null {
  const b = asRec(raw);
  const workspaceId = b ? asStr(b.workspaceId).trim() : '';
  const action = b ? asStr(b.action).trim() : '';
  if (!b || !workspaceId || !action) return null;
  return {
    ok: Boolean(b.ok), action, workspaceId,
    newCount: typeof b.newCount === 'number' ? b.newCount : undefined,
    updatedCount: typeof b.updatedCount === 'number' ? b.updatedCount : undefined,
    defectId: asStr(b.defectId) || undefined,
    selfHealEnabled: typeof b.selfHealEnabled === 'boolean' ? b.selfHealEnabled : undefined,
    cloudSandboxBlocked: typeof b.cloudSandboxBlocked === 'boolean' ? b.cloudSandboxBlocked : undefined,
    run: parseRun(b.run) ?? undefined, error: asStr(b.error) || undefined,
  };
}

export function isPatrolStateForWorkspace(payload: { workspaceId: string } | null, activeWorkspaceId: string): boolean {
  return Boolean(payload && payload.workspaceId.trim() === (activeWorkspaceId.trim() || 'ws_general'));
}

export function resolveSelfHealStageMeta(stage: SelfHealStage): { label: string; step: number; toneClass: string } {
  if (stage === 'worktree_ready') return { label: '1/4 隔离工作树就绪', step: 1, toneClass: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' };
  if (stage === 'red_test_recorded') return { label: '2/4 红灯复现已留痕', step: 2, toneClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' };
  if (stage === 'green_verified') return { label: '3/4 绿灯验证已通过', step: 3, toneClass: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300' };
  if (stage === 'awaiting_owner_merge') return { label: '4/4 待 Owner 手动合并', step: 4, toneClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' };
  if (stage === 'cleaned_up') return { label: '已清理隔离工作树', step: 4, toneClass: 'bg-[var(--fill)] text-[var(--ink-3)]' };
  return { label: '执行失败（已停止）', step: 0, toneClass: 'bg-red-500/12 text-red-600 dark:text-red-300' };
}

export function resolveSignalLabel(signalType: EvolutionSignalType): string {
  if (signalType === 'nproc_high') return '进程水位';
  if (signalType === 'task_stalled') return '任务停滞';
  if (signalType === 'disk_wal_warn') return '磁盘/WAL';
  return '引擎波动';
}

export function canStartSelfHeal(state: EvolutionPatrolState | null, defect: EvolutionDefectItem): { allowed: boolean; reason: string } {
  if (!state) return { allowed: false, reason: '等待巡检状态同步' };
  if (state.cloudSandboxBlocked) return { allowed: false, reason: '云端沙箱环境已硬禁用' };
  if (!state.selfHealEnabled) return { allowed: false, reason: '请先手动开启 Stage 3B 受控自愈开关' };
  if (state.remainingToday <= 0) return { allowed: false, reason: '今日自愈配额已用尽（<=1 次/24h）' };
  if (defect.status !== 'open') return { allowed: false, reason: '仅待处理（open）缺陷支持启动隔离自愈' };
  if (state.latestRun && !['awaiting_owner_merge', 'failed', 'cleaned_up'].includes(state.latestRun.stage)) {
    return { allowed: false, reason: '已有隔离自愈任务正在运行' };
  }
  return { allowed: true, reason: '' };
}

export function formatPatrolTime(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return '尚未巡检';
  const d = new Date(tsMs);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
