import { CheckCircle2, RotateCcw, ShieldAlert, XCircle } from 'lucide-react';
import type { HeroWorkspaceSeed } from './landingStageData';
import type { HeroApprovalDecision } from './realWorkspaceHeroHelpers';

interface HeroApprovalCardProps {
  ws: HeroWorkspaceSeed;
  decision: HeroApprovalDecision;
  onDecisionChange: (next: HeroApprovalDecision) => void;
  pick: (zh: string, en: string) => string;
}

export function HeroApprovalCard({ ws, decision, onDecisionChange, pick }: HeroApprovalCardProps) {
  return (
    <div
      data-testid="hero-approval-card"
      className="mt-3 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs"
    >
      {decision === 'pending' ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-start gap-2">
            <ShieldAlert size={15} className="mt-0.5 shrink-0 text-amber-500" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--ink)]">
                {pick(ws.approvalTitle.zh, ws.approvalTitle.en)}
              </div>
              <div className="text-[11px] text-[var(--ink-2)]">
                {pick(ws.approvalDetail.zh, ws.approvalDetail.en)}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="hero-reject-btn"
              onClick={() => onDecisionChange('paused')}
              className="inline-flex h-8 items-center rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"
            >
              {pick('先暂停', 'Pause')}
            </button>
            <button
              type="button"
              data-testid="hero-approve-btn"
              data-track="cta_showcase_approve"
              onClick={() => onDecisionChange('approved')}
              className="inline-flex h-8 items-center rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:brightness-110"
            >
              {pick('批准执行', 'Approve')}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            {decision === 'approved' ? (
              <>
                <CheckCircle2 size={15} className="shrink-0 text-emerald-500" />
                <span data-testid="hero-approval-status" className="text-emerald-700 dark:text-emerald-300">
                  {pick(ws.approvedResult.zh, ws.approvedResult.en)}
                </span>
              </>
            ) : (
              <>
                <XCircle size={15} className="shrink-0 text-amber-500" />
                <span data-testid="hero-approval-status" className="text-amber-700 dark:text-amber-300">
                  {pick('已暂停该步骤，等待你重新指示', 'Step paused awaiting your instruction')}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            data-testid="hero-reset-approval-btn"
            onClick={() => onDecisionChange('pending')}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <RotateCcw size={11} />
            {pick('重置演示', 'Reset')}
          </button>
        </div>
      )}
    </div>
  );
}
