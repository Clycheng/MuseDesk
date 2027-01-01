import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { hostWS } from '@/lib/ws';
import type { WsEnvelope } from '@/types/musedesk';
import { EvolutionDraftsSection } from './EvolutionDraftsSection';
import {
  type EvolutionDraftsState, isDraftsStateForWorkspace,
  parseEvolutionDraftActionResult, parseEvolutionDraftsPayload,
} from './evolutionDraftsLogic';
import { EvolutionPatrolSection } from './EvolutionPatrolSection';
import {
  type EvolutionPatrolState, isPatrolStateForWorkspace,
  parseEvolutionPatrolActionResult, parseEvolutionPatrolState,
} from './evolutionPatrolLogic';
import {
  type EvolutionScoreboardState, isScoreboardForWorkspace, parseEvolutionScoreboardPayload,
} from './evolutionScoreboardLogic';
import { EvolutionScoreboardTab } from './EvolutionScoreboardTab';

export interface EvolutionScoreboardPanelProps {
  open: boolean; onClose: () => void; hostOnline: boolean;
  workspaceId: string; workspaceName: string; workspaceColor?: string;
}

export function EvolutionScoreboardPanel({
  open, onClose, hostOnline, workspaceId, workspaceName, workspaceColor = '#0071e3',
}: EvolutionScoreboardPanelProps) {
  const [activeTab, setActiveTab] = useState<'scoreboard' | 'drafts' | 'patrol'>('scoreboard');
  const [windowDays, setWindowDays] = useState<7 | 30>(7);
  const [loading, setLoading] = useState(false);
  const [scoreboard, setScoreboard] = useState<EvolutionScoreboardState | null>(null);
  const [draftsState, setDraftsState] = useState<EvolutionDraftsState | null>(null);
  const [patrolState, setPatrolState] = useState<EvolutionPatrolState | null>(null);
  const [draftFeedback, setDraftFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [patrolFeedback, setPatrolFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busyDraftId, setBusyDraftId] = useState<string | null>(null);
  const [busyPatrolAction, setBusyPatrolAction] = useState<string | null>(null);

  const requestAll = (days: 7 | 30) => {
    if (!hostOnline || !workspaceId) return;
    setLoading(true);
    const sOk = hostWS.send('evolution.scoreboard.get', '', '', { workspaceId, windowDays: days });
    const dOk = hostWS.send('evolution.drafts.list', '', '', { workspaceId });
    const pOk = hostWS.send('evolution.patrol.get', '', '', { workspaceId });
    if (!sOk && !dOk && !pOk) setLoading(false);
  };

  useEffect(() => {
    setScoreboard(null); setDraftsState(null); setPatrolState(null);
    setDraftFeedback(null); setPatrolFeedback(null); setBusyDraftId(null); setBusyPatrolAction(null);
  }, [workspaceId]);

  useEffect(() => {
    if (!open || !hostOnline || !workspaceId) return;
    setLoading(true);
    const sOk = hostWS.send('evolution.scoreboard.get', '', '', { workspaceId, windowDays });
    const dOk = hostWS.send('evolution.drafts.list', '', '', { workspaceId });
    const pOk = hostWS.send('evolution.patrol.get', '', '', { workspaceId });
    if (!sOk && !dOk && !pOk) setLoading(false);
  }, [open, hostOnline, workspaceId, windowDays]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (evt: Event) => {
      const env = (evt as CustomEvent<WsEnvelope>).detail;
      if (env?.type === 'evolution.scoreboard.state') {
        const parsed = parseEvolutionScoreboardPayload(env.body);
        if (!parsed || !isScoreboardForWorkspace(parsed, workspaceId) || parsed.windowDays !== windowDays) return;
        setScoreboard(parsed); setLoading(false);
      } else if (env?.type === 'evolution.drafts.state') {
        const parsed = parseEvolutionDraftsPayload(env.body);
        if (!parsed || !isDraftsStateForWorkspace(parsed, workspaceId)) return;
        setDraftsState(parsed); setLoading(false);
      } else if (env?.type === 'evolution.drafts.action.result') {
        const res = parseEvolutionDraftActionResult(env.body);
        if (!res || !isDraftsStateForWorkspace(res, workspaceId)) return;
        setBusyDraftId(null);
        if (!res.ok) { setDraftFeedback({ kind: 'err', text: res.error || '操作失败' }); return; }
        const okText = res.action === 'record'
          ? (res.thresholdReached ? `已记录（累计 ${res.hitCount ?? 2} 次），已生成待确认草案` : `已记录负反馈（当前第 ${res.hitCount ?? 1} 次，同模式满 2 次将生成草案）`)
          : res.action === 'approve' ? `已转正写入 ${res.draft?.appliedPath || '目标文件'}，支持随时一键回滚`
          : res.action === 'rollback' ? '已原子回滚到转正前状态' : '已忽略该候选草案';
        setDraftFeedback({ kind: 'ok', text: okText });
      } else if (env?.type === 'evolution.patrol.state') {
        const parsed = parseEvolutionPatrolState(env.body);
        if (!parsed || !isPatrolStateForWorkspace(parsed, workspaceId)) return;
        setPatrolState(parsed); setLoading(false);
      } else if (env?.type === 'evolution.patrol.action.result') {
        const res = parseEvolutionPatrolActionResult(env.body);
        if (!res || !isPatrolStateForWorkspace(res, workspaceId)) return;
        setBusyPatrolAction(null);
        if (!res.ok) { setPatrolFeedback({ kind: 'err', text: res.error || '操作失败' }); return; }
        const okText = res.action === 'patrol' ? `0-Token 巡检完成：新增 ${res.newCount ?? 0} 条，刷新 ${res.updatedCount ?? 0} 条`
          : res.action === 'setEnabled' ? (res.selfHealEnabled ? '已开启本空间 Stage 3B 受控隔离自愈（<=1 次/天）' : '已关闭本空间受控自愈开关')
          : res.action === 'start' ? `隔离工作树自愈候选已完成：分支 ${res.run?.branchName || ''} 待 Owner 手动审查合并`
          : res.action === 'cleanup' ? '已安全清理隔离工作树与临时自愈分支' : '已忽略该巡检缺陷';
        setPatrolFeedback({ kind: 'ok', text: okText });
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    document.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('musedesk:ws-envelope', onEnv); document.removeEventListener('keydown', onKey); };
  }, [open, workspaceId, windowDays, onClose]);

  const pendingCount = draftsState?.pendingCount ?? 0;
  const openDefectCount = (patrolState?.defects ?? []).filter((d) => d.status === 'open').length;

  if (!open) return null;

  const modal = (
    <div data-testid="evolution-scoreboard-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} className="fixed inset-0 z-[75] flex items-center justify-center bg-black/45 p-3 backdrop-blur-md">
      <div className="flex max-h-[88vh] w-full max-w-[740px] flex-col overflow-hidden rounded-[24px] border border-[var(--sep)] bg-[var(--surface-solid)] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Activity size={17} /></span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-bold text-[var(--ink)]">自主进化中心</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspaceColor }} />{workspaceName}
                </span>
              </div>
              <p className="text-[11px] text-[var(--ink-2)]">空间硬隔离运行战绩、经验补丁蒸馏与 0-Token 巡检受控自愈</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {activeTab === 'scoreboard' && ([7, 30] as const).map((d) => (
              <button key={d} type="button" onClick={() => setWindowDays(d)} className={`h-7 rounded-full px-2.5 text-[11px] font-semibold transition ${windowDays === d ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>近 {d} 天</button>
            ))}
            <button type="button" data-testid="evolution-refresh-btn" disabled={!hostOnline || loading} onClick={() => requestAll(windowDays)} className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-50">
              <RefreshCw size={11} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />刷新
            </button>
            <button type="button" onClick={onClose} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)]"><X size={14} /></button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 border-b border-[var(--sep)] bg-[var(--fill-2)]/40 px-5 py-2">
          <button type="button" data-testid="evolution-tab-scoreboard" onClick={() => setActiveTab('scoreboard')} className={`h-7 rounded-full px-3 text-xs font-semibold transition ${activeTab === 'scoreboard' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>战绩总览</button>
          <button type="button" data-testid="evolution-tab-drafts" onClick={() => setActiveTab('drafts')} className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${activeTab === 'drafts' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
            <span>经验蒸馏</span>{pendingCount > 0 && <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-bold text-white">{pendingCount}</span>}
          </button>
          <button type="button" data-testid="evolution-tab-patrol" onClick={() => setActiveTab('patrol')} className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${activeTab === 'patrol' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
            <span>巡检自愈</span>{openDefectCount > 0 && <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">{openDefectCount}</span>}
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {!hostOnline && <div className="rounded-xl bg-amber-500/12 px-3 py-2 font-medium text-amber-700 dark:text-amber-300">主机离线，恢复连接后自动拉取最新数据。</div>}
          {activeTab === 'scoreboard' && <EvolutionScoreboardTab scoreboard={scoreboard} windowDays={windowDays} />}
          {activeTab === 'drafts' && (
            <EvolutionDraftsSection
              hostOnline={hostOnline} workspaceId={workspaceId} workspaceName={workspaceName}
              draftsState={draftsState} feedback={draftFeedback} busyDraftId={busyDraftId}
              onRecordLesson={(p) => { setDraftFeedback(null); hostWS.send('evolution.lesson.record', '', '', p); }}
              onApproveDraft={(p) => { setDraftFeedback(null); setBusyDraftId(String(p.draftId || '')); if (!hostWS.send('evolution.drafts.approve', '', '', p)) setBusyDraftId(null); }}
              onDismissDraft={(id) => { setDraftFeedback(null); setBusyDraftId(id); if (!hostWS.send('evolution.drafts.dismiss', '', '', { workspaceId, draftId: id })) setBusyDraftId(null); }}
              onRollbackDraft={(id) => { setDraftFeedback(null); setBusyDraftId(id); if (!hostWS.send('evolution.drafts.rollback', '', '', { workspaceId, draftId: id })) setBusyDraftId(null); }}
            />
          )}
          {activeTab === 'patrol' && (
            <EvolutionPatrolSection
              hostOnline={hostOnline} patrolState={patrolState} feedback={patrolFeedback} busyAction={busyPatrolAction}
              onRunPatrol={() => { setPatrolFeedback(null); setBusyPatrolAction('patrol'); if (!hostWS.send('evolution.patrol.run', '', '', { workspaceId })) setBusyPatrolAction(null); }}
              onDismissDefect={(id) => { setPatrolFeedback(null); setBusyPatrolAction(`dismiss:${id}`); if (!hostWS.send('evolution.defect.dismiss', '', '', { workspaceId, defectId: id })) setBusyPatrolAction(null); }}
              onToggleSelfHeal={(enabled) => { setPatrolFeedback(null); setBusyPatrolAction('toggle'); if (!hostWS.send('evolution.selfheal.setEnabled', '', '', { workspaceId, enabled })) setBusyPatrolAction(null); }}
              onStartSelfHeal={(id) => { setPatrolFeedback(null); setBusyPatrolAction(`start:${id}`); if (!hostWS.send('evolution.selfheal.start', '', '', { workspaceId, defectId: id })) setBusyPatrolAction(null); }}
              onCleanupSelfHeal={(runId) => { setPatrolFeedback(null); setBusyPatrolAction('cleanup'); if (!hostWS.send('evolution.selfheal.cleanup', '', '', { workspaceId, runId })) setBusyPatrolAction(null); }}
            />
          )}
        </div>

        <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
          <ShieldCheck size={12} className="text-emerald-500" />进化自由 · 上线锁门 · 绝不自动合并推送或重启节点
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
