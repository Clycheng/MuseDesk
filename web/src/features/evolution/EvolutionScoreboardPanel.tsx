import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, AlertTriangle, CheckCircle2, Info, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { hostWS } from '@/lib/ws';
import type { WsEnvelope } from '@/types/musedesk';
import {
  type EvolutionScoreboardState, formatCooldownRemaining, formatDurationSec, formatPercent,
  isScoreboardForWorkspace, parseEvolutionScoreboardPayload, resolveEngineHealthBadge,
  sortAgentsForScoreboard, sortEnginesForScoreboard, summarizeScoreboardOverview,
} from './evolutionScoreboardLogic';

export interface EvolutionScoreboardPanelProps {
  open: boolean; onClose: () => void; hostOnline: boolean;
  workspaceId: string; workspaceName: string; workspaceColor?: string;
}

export function EvolutionScoreboardPanel({
  open, onClose, hostOnline, workspaceId, workspaceName, workspaceColor = '#0071e3',
}: EvolutionScoreboardPanelProps) {
  const [windowDays, setWindowDays] = useState<7 | 30>(7);
  const [loading, setLoading] = useState(false);
  const [scoreboard, setScoreboard] = useState<EvolutionScoreboardState | null>(null);

  const requestScoreboard = (days: 7 | 30) => {
    if (!hostOnline || !workspaceId) return;
    setLoading(true);
    if (!hostWS.send('evolution.scoreboard.get', '', '', { workspaceId, windowDays: days })) setLoading(false);
  };

  useEffect(() => { setScoreboard(null); }, [workspaceId]);

  useEffect(() => {
    if (!open || !hostOnline || !workspaceId) return;
    setLoading(true);
    if (!hostWS.send('evolution.scoreboard.get', '', '', { workspaceId, windowDays })) setLoading(false);
  }, [open, hostOnline, workspaceId, windowDays]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (env?.type !== 'evolution.scoreboard.state') return;
      const parsed = parseEvolutionScoreboardPayload(env.body);
      if (!isScoreboardForWorkspace(parsed, workspaceId)) return;
      setScoreboard(parsed);
      setLoading(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    document.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('musedesk:ws-envelope', onEnv); document.removeEventListener('keydown', onKey); };
  }, [open, workspaceId, onClose]);

  const overview = useMemo(() => summarizeScoreboardOverview(scoreboard), [scoreboard]);
  const engines = useMemo(() => sortEnginesForScoreboard(scoreboard?.engines ?? []), [scoreboard]);
  const agents = useMemo(() => sortAgentsForScoreboard(scoreboard?.agents ?? []), [scoreboard]);
  const skills = useMemo(() => [...(scoreboard?.skills ?? [])].sort((a, b) => b.readCount - a.readCount), [scoreboard]);
  const recs = scoreboard?.recommendations ?? [];

  if (!open) return null;

  const modal = (
    <div data-testid="evolution-scoreboard-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-[75] flex items-center justify-center bg-black/45 p-3 backdrop-blur-md">
      <div className="flex max-h-[88vh] w-full max-w-[740px] flex-col overflow-hidden rounded-[24px] border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Activity size={17} /></span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-bold text-[var(--ink)]">进化战绩与优化建议</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor }} />{workspaceName}
                </span>
              </div>
              <p className="text-[11px] text-[var(--ink-2)]">按当前空间硬隔离统计真实运行战绩，所有优化建议仅只读提示</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {([7, 30] as const).map((d) => (
              <button key={d} type="button" onClick={() => setWindowDays(d)} className={`h-7 rounded-full px-2.5 text-[11px] font-semibold transition ${windowDays === d ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>近 {d} 天</button>
            ))}
            <button type="button" data-testid="evolution-refresh-btn" disabled={!hostOnline || loading} onClick={() => requestScoreboard(windowDays)} className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-50">
              <RefreshCw size={11} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />刷新
            </button>
            <button type="button" onClick={onClose} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]"><X size={14} /></button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {!hostOnline && <div className="rounded-xl bg-amber-500/12 px-3 py-2 font-medium text-amber-700 dark:text-amber-300">主机离线，恢复连接后自动拉取最新战绩。</div>}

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
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--ink)]">{eng.displayName}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.toneClass}`}>{badge.label}</span>
                    </div>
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
                    <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--ink-2)]">
                      <span>步数 {ag.totalSteps}</span><span>首过 {formatPercent(ag.firstPassRate)}</span><span>返工 {ag.reworkCount}</span><span>闲置 {ag.idleDays} 天</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-bold text-[var(--ink)]">Skill 命中统计</h3>
            {skills.length === 0 ? <div className="text-[11px] text-[var(--ink-3)]">近 {windowDays} 天暂无 Skill 调用记录。</div> : (
              <div className="flex flex-wrap gap-1.5">
                {skills.map((s) => (
                  <span key={s.skillId} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] text-[var(--ink)]">
                    <span>{s.displayName}</span><strong className="tabular-nums text-[var(--accent)]">{s.readCount}</strong>
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
          <ShieldCheck size={12} className="text-emerald-500" />
          只读战绩看板 · 绝不保存聊天原文 · 绝不静默删除员工或改写配置
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
