import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Info, Sparkles } from 'lucide-react';
import {
  type EvolutionScoreboardState,
  formatCooldownRemaining,
  formatDurationSec,
  formatPercent,
  resolveEngineHealthBadge,
  sortAgentsForScoreboard,
  sortEnginesForScoreboard,
  summarizeScoreboardOverview,
} from './evolutionScoreboardLogic';

export function EvolutionScoreboardTab({
  scoreboard,
  windowDays,
}: {
  scoreboard: EvolutionScoreboardState | null;
  windowDays: 7 | 30;
}) {
  const overview = useMemo(() => summarizeScoreboardOverview(scoreboard), [scoreboard]);
  const engines = useMemo(() => sortEnginesForScoreboard(scoreboard?.engines ?? []), [scoreboard]);
  const agents = useMemo(() => sortAgentsForScoreboard(scoreboard?.agents ?? []), [scoreboard]);
  const skills = useMemo(() => [...(scoreboard?.skills ?? [])].sort((a, b) => b.readCount - a.readCount), [scoreboard]);
  const recs = scoreboard?.recommendations ?? [];

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {([['总回合', overview.totalTurns], ['冷却引擎', overview.coolingEngineCount], ['空间员工', overview.agentCount], ['优化建议', overview.recommendationCount], ['Skill 命中', overview.totalSkillReads]] as const).map(([label, val]) => (
          <div key={label} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/45 px-3 py-2">
            <div className="text-[10.5px] text-[var(--ink-3)]">{label}</div>
            <div className="mt-0.5 text-base font-bold tabular-nums text-[var(--ink)]">{val}</div>
          </div>
        ))}
      </div>

      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]"><Sparkles size={13} className="text-[var(--accent)]" />只读优化建议</h3>
        {recs.length === 0 ? (
          <div className="flex items-center gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/35 px-3 py-2.5 text-[var(--ink-2)]"><CheckCircle2 size={14} className="text-emerald-500" />当前空间运行平稳，暂无优化建议。</div>
        ) : (
          <div className="space-y-1.5">
            {recs.map((rec) => (
              <div key={rec.id} className="rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/35 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--ink)]">
                  {rec.severity === 'warn' ? <AlertTriangle size={13} className="text-amber-500" /> : <Info size={13} className="text-[var(--accent)]" />}
                  <span>{rec.title}</span>
                  {rec.suggestedAlternative && <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] text-[var(--accent)]">建议备选：{rec.suggestedAlternative}</span>}
                </div>
                <p className="mt-1 text-[11px] text-[var(--ink-2)]">{rec.detail}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold text-[var(--ink)]">引擎健康与冷却态</h3>
        <div className="grid gap-2 sm:grid-cols-3">
          {engines.map((eng) => {
            const badge = resolveEngineHealthBadge(eng.status);
            return (
              <div key={eng.engine} className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3">
                <div className="flex items-center justify-between gap-2"><span className="font-bold text-[var(--ink)]">{eng.displayName}</span><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.toneClass}`}>{badge.label}</span></div>
                <div className="mt-2 space-y-1 text-[11px] text-[var(--ink-2)]">
                  <div>回合 {eng.totalTurns}（成功 {eng.okTurns} · 429 {eng.rateLimitTurns} · 超时 {eng.timeoutTurns}）</div>
                  <div>均耗时 {formatDurationSec(eng.avgDurationMs)} · 近 15m 异常 {formatPercent(eng.recentErrorRate)}</div>
                  {eng.coolingDown && <div className="font-semibold text-red-600 dark:text-red-300">{formatCooldownRemaining(eng.cooldownUntil)}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold text-[var(--ink)]">AI 员工战绩（本空间）</h3>
        {agents.length === 0 ? <div className="text-[11px] text-[var(--ink-3)]">本空间暂无 AI 员工战绩记录。</div> : (
          <div className="space-y-1.5">
            {agents.map((ag) => (
              <div key={ag.agentId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] px-3 py-2">
                <div><span className="font-semibold text-[var(--ink)]">{ag.name}</span> <span className="text-[11px] text-[var(--ink-3)]">{ag.role} · {ag.engine}</span></div>
                <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--ink-2)]"><span>步数 {ag.totalSteps}</span><span>首过 {formatPercent(ag.firstPassRate)}</span><span>返工 {ag.reworkCount}</span><span>闲置 {ag.idleDays} 天</span></div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold text-[var(--ink)]">Skill 命中统计</h3>
        {skills.length === 0 ? <div className="text-[11px] text-[var(--ink-3)]">近 {windowDays} 天暂无 Skill 调用记录。</div> : (
          <div className="flex flex-wrap gap-1.5">{skills.map((s) => (<span key={s.skillId} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] text-[var(--ink)]"><span>{s.displayName}</span><strong className="tabular-nums text-[var(--accent)]">{s.readCount}</strong></span>))}</div>
        )}
      </section>
    </>
  );
}
