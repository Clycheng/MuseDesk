import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, GitBranch, Play, Radar, ShieldAlert, Trash2, Wrench } from 'lucide-react';
import {
  canStartSelfHeal,
  type EvolutionPatrolState,
  formatPatrolTime,
  resolveSelfHealStageMeta,
  resolveSignalLabel,
} from './evolutionPatrolLogic';

export interface EvolutionPatrolSectionProps {
  hostOnline: boolean;
  patrolState: EvolutionPatrolState | null;
  feedback: { kind: 'ok' | 'err'; text: string } | null;
  busyAction: string | null;
  onRunPatrol: () => void;
  onDismissDefect: (defectId: string) => void;
  onToggleSelfHeal: (enabled: boolean) => void;
  onStartSelfHeal: (defectId: string) => void;
  onCleanupSelfHeal: (runId: string) => void;
}

export function EvolutionPatrolSection({
  hostOnline, patrolState, feedback, busyAction,
  onRunPatrol, onDismissDefect, onToggleSelfHeal, onStartSelfHeal, onCleanupSelfHeal,
}: EvolutionPatrolSectionProps) {
  const openDefects = useMemo(() => {
    const list = (patrolState?.defects ?? []).filter((d) => d.status !== 'dismissed');
    return [...list].sort((a, b) => (a.severity === b.severity ? b.lastSeenAt - a.lastSeenAt : a.severity === 'critical' ? -1 : 1));
  }, [patrolState]);

  const sandboxBlocked = Boolean(patrolState?.cloudSandboxBlocked);
  const selfHealEnabled = Boolean(patrolState?.selfHealEnabled) && !sandboxBlocked;
  const dailyLimit = patrolState?.dailyLimit ?? 1;
  const remainingToday = sandboxBlocked ? 0 : (patrolState?.remainingToday ?? dailyLimit);
  const latestRun = patrolState?.latestRun ?? null;
  const stageMeta = latestRun ? resolveSelfHealStageMeta(latestRun.stage) : null;

  return (
    <div className="space-y-4">
      {feedback && (
        <div className={`flex items-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-medium ${feedback.kind === 'ok' ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600 dark:text-red-300'}`}>
          {feedback.kind === 'ok' ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertTriangle size={14} className="shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/35 p-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 font-bold text-[var(--ink)]">
            <Radar size={14} className="text-[var(--accent)]" />
            <span>Stage 3A 零 Token 确定性健康巡检</span>
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)]">
              今日自愈配额：剩余 {remainingToday}/{dailyLimit}
            </span>
          </div>
          <div className="text-[11px] text-[var(--ink-2)]">
            上次巡检：{formatPatrolTime(patrolState?.lastPatrolAt ?? 0)} · 仅采集进程水位/引擎波动/停滞任务/磁盘 WAL，0 LLM 调用
          </div>
        </div>
        <button
          type="button"
          data-testid="evolution-patrol-run-btn"
          disabled={!hostOnline || busyAction !== null}
          onClick={onRunPatrol}
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white disabled:opacity-45"
        >
          <Play size={12} />{busyAction === 'patrol' ? '巡检中…' : '立即 0-Token 巡检'}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 font-bold text-[var(--ink)]">
            <Wrench size={13} className="text-amber-500" />
            <span>Stage 3B 受控隔离工作树自愈（默认关闭 · &lt;=1 次/天）</span>
            {sandboxBlocked && (
              <span data-testid="evolution-selfheal-sandbox-badge" className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                云端沙箱环境已硬禁用
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--ink-2)]">
            仅在隔离工作树生成待审分支，绝不自动合并/推送/重启；最终合入必须由 Owner 手动审查执行
          </div>
        </div>
        <button
          type="button"
          data-testid="evolution-selfheal-toggle"
          aria-pressed={selfHealEnabled}
          disabled={!hostOnline || sandboxBlocked || busyAction !== null}
          onClick={() => onToggleSelfHeal(!selfHealEnabled)}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-45 ${selfHealEnabled ? 'bg-emerald-500' : 'bg-[var(--fill-strong)]'}`}
        >
          <span className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${selfHealEnabled ? 'translate-x-[22px]' : 'translate-x-[3px]'}`} />
        </button>
      </div>

      <section className="space-y-2">
        <h3 className="font-bold text-[var(--ink)]">L1 巡检缺陷列表（{openDefects.length}/10）</h3>
        {openDefects.length === 0 ? (
          <div className="flex items-center gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/25 px-3.5 py-3 text-[11px] text-[var(--ink-2)]">
            <CheckCircle2 size={14} className="text-emerald-500" />当前空间无待处理 L1 健康缺陷。
          </div>
        ) : openDefects.map((defect) => {
          const gate = canStartSelfHeal(patrolState, defect);
          return (
            <div key={defect.id} data-testid={`evolution-defect-card-${defect.id}`} className="space-y-2 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${defect.severity === 'critical' ? 'bg-red-500/12 text-red-600 dark:text-red-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
                    {defect.severity === 'critical' ? '严重' : '告警'}
                  </span>
                  <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">{resolveSignalLabel(defect.signalType)}</span>
                  <span className="font-bold text-[var(--ink)]">{defect.title}</span>
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">命中 {defect.hitCount} 次</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {defect.status === 'open' && (
                    <button type="button" data-testid={`evolution-defect-dismiss-${defect.id}`} disabled={!hostOnline || busyAction !== null} onClick={() => onDismissDefect(defect.id)} className="h-7 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45">忽略</button>
                  )}
                  <button type="button" data-testid={`evolution-selfheal-start-${defect.id}`} title={gate.reason || '在隔离工作树运行 4 门受控自愈候选流'} disabled={!hostOnline || busyAction !== null || !gate.allowed} onClick={() => onStartSelfHeal(defect.id)} className="h-7 rounded-full bg-[var(--accent)] px-3 text-[11px] font-semibold text-white disabled:opacity-45">
                    {busyAction === `start:${defect.id}` ? '执行中…' : '隔离自愈'}
                  </button>
                </div>
              </div>
              {defect.evidence && <div className="rounded-xl bg-[var(--fill)]/45 px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--ink-2)]">{defect.evidence}</div>}
            </div>
          );
        })}
      </section>

      {latestRun && stageMeta && (
        <section data-testid="evolution-selfheal-evidence-card" className="space-y-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/30 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <GitBranch size={14} className="text-[var(--accent)]" />
              <span className="font-bold text-[var(--ink)]">最新隔离自愈证据卡</span>
              <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${stageMeta.toneClass}`}>{stageMeta.label}</span>
            </div>
            {latestRun.stage !== 'cleaned_up' && (
              <button type="button" data-testid="evolution-selfheal-cleanup-btn" disabled={!hostOnline || busyAction !== null} onClick={() => onCleanupSelfHeal(latestRun.id)} className="inline-flex h-7 items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/25 disabled:opacity-45 dark:text-amber-300">
                <Trash2 size={11} />一键清理隔离工作树
              </button>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center text-[10px] font-semibold">
            {['1. 工作树就绪', '2. 红灯留痕', '3. 绿灯验证', '4. 待 Owner 合并'].map((stepLabel, idx) => (
              <div key={stepLabel} className={`rounded-lg px-2 py-1 ${stageMeta.step >= idx + 1 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-[var(--fill)] text-[var(--ink-3)]'}`}>{stepLabel}</div>
            ))}
          </div>
          <div className="space-y-1 rounded-xl bg-[var(--surface-solid)] p-2.5 font-mono text-[10.5px] text-[var(--ink-2)]">
            <div>分支：{latestRun.branchName}</div>
            <div className="truncate">工作树：{latestRun.worktreePath}</div>
            {latestRun.diffStat && <div className="whitespace-pre-wrap">Diff：{latestRun.diffStat}</div>}
            {latestRun.redEvidence && <div className="whitespace-pre-wrap">红灯证据：{latestRun.redEvidence}</div>}
            {latestRun.greenEvidence && <div className="whitespace-pre-wrap">绿灯证据：{latestRun.greenEvidence}</div>}
            {latestRun.errorMsg && <div className="text-red-600 dark:text-red-300">错误：{latestRun.errorMsg}</div>}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
            <ShieldAlert size={12} className="text-amber-500" />系统严禁自动合并、推送或重启节点，请 Owner 手动审查该分支后再决定是否合入。
          </div>
        </section>
      )}
    </div>
  );
}
