import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import {
  buildApproveDraftPayload, clientGlobalSanitizePreviewWarnings,
  type EvolutionDraftSourceKind, type EvolutionDraftsState, type EvolutionDraftTargetKind,
  type EvolutionDraftTargetPreset, partitionEvolutionDrafts, resolveDraftSourceLabel, resolveDraftStatusBadge,
} from './evolutionDraftsLogic';

export interface EvolutionDraftsSectionProps {
  hostOnline: boolean; workspaceId: string; workspaceName: string;
  draftsState: EvolutionDraftsState | null; feedback: { kind: 'ok' | 'err'; text: string } | null;
  busyDraftId: string | null;
  onRecordLesson: (payload: Record<string, unknown>) => void;
  onApproveDraft: (payload: Record<string, unknown>) => void;
  onDismissDraft: (draftId: string) => void;
  onRollbackDraft: (draftId: string) => void;
}

export function EvolutionDraftsSection({
  hostOnline, workspaceId, workspaceName, draftsState, feedback, busyDraftId,
  onRecordLesson, onApproveDraft, onDismissDraft, onRollbackDraft,
}: EvolutionDraftsSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [sourceKind, setSourceKind] = useState<EvolutionDraftSourceKind>('owner_correction');
  const [targetKind, setTargetKind] = useState<EvolutionDraftTargetKind>('skill');
  const [title, setTitle] = useState('');
  const [triggerCond, setTriggerCond] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [correctAction, setCorrectAction] = useState('');
  const [verifyCmd, setVerifyCmd] = useState('');
  const [presetById, setPresetById] = useState<Record<string, EvolutionDraftTargetPreset>>({});
  const [confirmGlobalById, setConfirmGlobalById] = useState<Record<string, boolean>>({});

  const { pending, history } = useMemo(() => partitionEvolutionDrafts(draftsState?.drafts ?? []), [draftsState]);
  const maxPending = draftsState?.maxPending ?? 5;

  const submitLesson = () => {
    if (!hostOnline || !triggerCond.trim() || !rootCause.trim()) return;
    onRecordLesson({
      workspaceId, sourceKind, targetKind, title: title.trim(),
      triggerCond: triggerCond.trim(), rootCause: rootCause.trim(),
      correctAction: correctAction.trim(), verifyCmd: verifyCmd.trim(),
    });
    setTitle(''); setTriggerCond(''); setRootCause(''); setCorrectAction(''); setVerifyCmd('');
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div className={`flex items-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-medium ${feedback.kind === 'ok' ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600 dark:text-red-300'}`}>
          {feedback.kind === 'ok' ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertTriangle size={14} className="shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/35 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-bold text-[var(--ink)]">记录纠偏教训（同模式命中 &gt;= 2 次自动蒸馏草案）</div>
            <div className="text-[11px] text-[var(--ink-2)]">默认仅落当前空间工作区，严禁自动写盘或跳过确认</div>
          </div>
          <button type="button" data-testid="evolution-record-lesson-toggle" onClick={() => setFormOpen((v) => !v)} className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--accent)] px-3 text-[11px] font-semibold text-white">
            <Plus size={12} />{formOpen ? '收起表单' : '记录纠偏'}
          </button>
        </div>

        {formOpen && (
          <div className="mt-3 space-y-2 border-t border-[var(--sep)] pt-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <select value={sourceKind} onChange={(e) => setSourceKind(e.target.value as EvolutionDraftSourceKind)} className="h-8 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)]">
                <option value="owner_correction">来源：Owner 纠偏</option>
                <option value="recurring_fault">来源：反复故障</option>
              </select>
              <select value={targetKind} onChange={(e) => setTargetKind(e.target.value as EvolutionDraftTargetKind)} className="h-8 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-xs text-[var(--ink)]">
                <option value="skill">建议形式：工作区 Skill</option>
                <option value="agents_rule">建议形式：AGENTS.md 规则</option>
              </select>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="简短标题（可选）" className="h-8 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]" />
            </div>
            <input value={triggerCond} onChange={(e) => setTriggerCond(e.target.value)} placeholder="触发条件（必填）：例如修改 Web 状态切片或发版前" className="h-8 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]" />
            <input value={rootCause} onChange={(e) => setRootCause(e.target.value)} placeholder="错因（必填）：例如未校验空间 ID 导致跨空间串账" className="h-8 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]" />
            <input value={correctAction} onChange={(e) => setCorrectAction(e.target.value)} placeholder="正确做法：例如写入与查询统一经 resolveEffectiveScope" className="h-8 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]" />
            <div className="flex flex-wrap gap-2">
              <input value={verifyCmd} onChange={(e) => setVerifyCmd(e.target.value)} placeholder="验证命令（可选）：例如 make check" className="h-8 flex-1 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-2.5 text-xs text-[var(--ink)]" />
              <button type="button" data-testid="evolution-lesson-submit" disabled={!hostOnline || !triggerCond.trim() || !rootCause.trim()} onClick={submitLesson} className="h-8 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white disabled:opacity-45">提交记录</button>
            </div>
          </div>
        )}
      </div>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-bold text-[var(--ink)]"><Sparkles size={13} className="text-[var(--accent)]" />待确认候选补丁（{pending.length}/{maxPending}）</h3>
        </div>
        {pending.length === 0 ? (
          <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill)]/25 px-3.5 py-3 text-[11px] text-[var(--ink-2)]">暂无待确认草案。同类纠偏、CR/QA 打回或故障在本空间累计命中 &gt;= 2 次后自动呈现于此。</div>
        ) : pending.map((draft) => {
          const preset = presetById[draft.id] ?? (draft.targetKind === 'agents_rule' ? 'workspace_agents_rule' : 'workspace_skill');
          const isGlobal = preset === 'global_skill';
          const confirmed = Boolean(confirmGlobalById[draft.id]);
          const warnings = isGlobal ? clientGlobalSanitizePreviewWarnings(draft, workspaceName) : [];
          const busy = busyDraftId === draft.id;
          return (
            <div key={draft.id} data-testid={`evolution-draft-card-${draft.id}`} className="space-y-2.5 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[var(--ink)]">{draft.title}</span>
                  <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">{resolveDraftSourceLabel(draft.sourceKind)}</span>
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">命中 {draft.hitCount} 次</span>
                </div>
                <select value={preset} onChange={(e) => { setPresetById((p) => ({ ...p, [draft.id]: e.target.value as EvolutionDraftTargetPreset })); setConfirmGlobalById((c) => ({ ...c, [draft.id]: false })); }} className="h-7 rounded-xl border border-[var(--sep)] bg-[var(--fill)] px-2 text-[11px] font-medium text-[var(--ink)]">
                  <option value="workspace_skill">默认：当前工作区 Skill</option>
                  <option value="workspace_agents_rule">当前工作区 AGENTS.md</option>
                  <option value="global_skill">全局共享 Skill（需脱敏确认）</option>
                </select>
              </div>
              <div className="grid gap-1.5 rounded-xl bg-[var(--fill)]/40 p-2.5 text-[11px] text-[var(--ink-2)]">
                <div><strong className="text-[var(--ink)]">触发条件：</strong>{draft.triggerCond}</div>
                <div><strong className="text-[var(--ink)]">错因：</strong>{draft.rootCause}</div>
                <div><strong className="text-[var(--ink)]">正确做法：</strong>{draft.correctAction}</div>
                <div><strong className="text-[var(--ink)]">验证命令：</strong>{draft.verifyCmd || '按验收清单逐条核验'}</div>
              </div>
              {isGlobal && (
                <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
                  <div className="flex items-center gap-1.5 font-semibold"><ShieldAlert size={13} />全局共享 Skill 将暴露给所有工作区，后端会再次执行强制脱敏拦截</div>
                  {warnings.length > 0 && <ul className="list-disc pl-4 text-red-600 dark:text-red-300">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
                  <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                    <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmGlobalById((c) => ({ ...c, [draft.id]: e.target.checked }))} />
                    <span>我已核对不含路径、密钥、内网标识及当前空间私有业务名，确认写入全局</span>
                  </label>
                </div>
              )}
              <div className="flex items-center justify-end gap-2">
                <button type="button" data-testid={`evolution-draft-dismiss-${draft.id}`} disabled={!hostOnline || busy} onClick={() => onDismissDraft(draft.id)} className="h-7 rounded-full bg-[var(--fill)] px-3 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45">忽略</button>
                <button type="button" data-testid={`evolution-draft-approve-${draft.id}`} disabled={!hostOnline || busy || (isGlobal && !confirmed)} onClick={() => onApproveDraft(buildApproveDraftPayload({ workspaceId, draftId: draft.id, preset, slug: draft.slug, confirmGlobalSanitized: confirmed }))} className="h-7 rounded-full bg-[var(--accent)] px-3.5 text-[11px] font-semibold text-white disabled:opacity-45">{busy ? '处理中…' : '一键转正'}</button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="space-y-2">
        <h3 className="font-bold text-[var(--ink)]">已转正与历史记录（{history.length}）</h3>
        {history.length === 0 ? <div className="text-[11px] text-[var(--ink-3)]">本空间暂无历史草案记录。</div> : history.map((draft) => {
          const badge = resolveDraftStatusBadge(draft.status);
          return (
            <div key={draft.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-[var(--ink)]">{draft.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.toneClass}`}>{badge.label}</span>
                  <span className="text-[10.5px] text-[var(--ink-3)]">{draft.targetScope === 'global' ? '全局' : '本空间'} · {draft.targetKind === 'agents_rule' ? 'AGENTS.md' : 'Skill'}</span>
                </div>
                {draft.appliedPath && <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--ink-3)]">{draft.appliedPath}</div>}
              </div>
              {draft.status === 'approved' && (
                <button type="button" data-testid={`evolution-draft-rollback-${draft.id}`} disabled={!hostOnline || busyDraftId === draft.id} onClick={() => onRollbackDraft(draft.id)} className="inline-flex h-7 items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/25 disabled:opacity-45 dark:text-amber-300">
                  <RotateCcw size={11} />一键回滚
                </button>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
