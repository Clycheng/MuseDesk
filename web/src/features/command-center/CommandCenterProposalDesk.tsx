import { Check, ExternalLink, Loader2, Sparkles, X } from 'lucide-react';
import type { CeoProposalItem } from '@/features/command-center/livePulse';
import { useT } from '@/lib/i18n';
import type { DraftActionBusyState } from '@/stores/slices/wsDispatchDrafts';

export function isDraftProposalActionDisabled(hostOffline: boolean, busyState?: DraftActionBusyState): boolean {
  return hostOffline || Boolean(busyState);
}

export function resolveDraftProposalControlMode(hasDestructiveDelete?: boolean): 'review-delete' | 'one-click-approve' {
  return hasDestructiveDelete ? 'review-delete' : 'one-click-approve';
}

export interface CommandCenterProposalDeskProps {
  proposalItems: CeoProposalItem[];
  hasUrgentDecision: boolean;
  draftActionBusyById: Record<string, DraftActionBusyState>;
  hostOffline: boolean;
  onJumpToThread: (threadId: string) => void;
  onApproveDraft: (draftId: string) => void;
  onRejectDraft: (draftId: string) => void;
}

export function CommandCenterProposalDesk({
  proposalItems, hasUrgentDecision, draftActionBusyById, hostOffline,
  onJumpToThread, onApproveDraft, onRejectDraft,
}: CommandCenterProposalDeskProps) {
  const { pick } = useT();

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-2.5 backdrop-blur-md">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="flex items-center gap-1 text-[10.5px] font-semibold tracking-wide text-white/45 uppercase">
          <Sparkles size={11} className="text-amber-300/80" />
          {pick('30 秒提案拍板台', '30s Decision Desk')}
        </span>
        {proposalItems.length > 0 && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
              hasUrgentDecision
                ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/30'
                : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30'
            }`}
          >
            {proposalItems.length}
          </span>
        )}
      </div>

      {proposalItems.length === 0 ? (
        <div data-testid="command-center-empty-proposals" className="py-1 text-[11.5px] text-white/55">
          {pick('当前无待拍板事项，团队运转平稳', 'No pending decisions. Team operating smoothly.')}
        </div>
      ) : (
        <div className="space-y-2">
          {proposalItems.map((item) => {
            if (item.kind === 'draft_plan' && item.draft) {
              const draft = item.draft;
              const busyState = draftActionBusyById[draft.id];
              const disabled = isDraftProposalActionDisabled(hostOffline, busyState);
              const controlMode = resolveDraftProposalControlMode(item.hasDestructiveDelete);
              const isDestructive = controlMode === 'review-delete';
              return (
                <div
                  key={item.id}
                  data-testid="command-center-proposal-draft"
                  data-draft-id={draft.id}
                  data-destructive-delete={isDestructive ? 'true' : 'false'}
                  className={`rounded-xl border p-2.5 ${
                    isDestructive ? 'border-rose-400/35 bg-rose-500/[0.09]' : 'border-amber-400/20 bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 text-[12.5px] leading-snug font-semibold text-white">{item.title}</span>
                    {item.workspaceName && (
                      <span className="max-w-[96px] shrink-0 truncate rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/70">
                        {item.workspaceName}
                      </span>
                    )}
                  </div>
                  {isDestructive && (
                    <div data-testid="command-center-delete-warning" className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-rose-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-rose-200 ring-1 ring-rose-400/35">
                      <span>{pick(`含 ${item.deleteCount ?? 1} 项高危删除 · 须核对明细后批准`, `Contains ${item.deleteCount ?? 1} deletion(s) · Review details before approving`)}</span>
                    </div>
                  )}
                  <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-white/65">{item.summary}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                    {item.threadId && !isDestructive ? (
                      <button type="button" onClick={() => onJumpToThread(item.threadId)} className="inline-flex items-center gap-1 text-[11px] font-medium text-white/55 transition hover:text-white">
                        <span>{pick('查看对话', 'View thread')}</span>
                        <ExternalLink size={10} />
                      </button>
                    ) : <span />}
                    <div className="flex items-center gap-1.5">
                      <button type="button" disabled={disabled} onClick={() => onRejectDraft(draft.id)} className="inline-flex h-7 items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 text-[11px] font-medium text-white/80 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-45">
                        {busyState === 'rejecting' ? <Loader2 size={11} className="animate-spin" /> : <X size={11} />}
                        <span>{busyState === 'rejecting' ? pick('驳回中…', 'Rejecting…') : pick('驳回', 'Reject')}</span>
                      </button>
                      {isDestructive ? (
                        <button type="button" data-testid="command-center-review-delete-btn" disabled={!item.threadId} onClick={() => item.threadId && onJumpToThread(item.threadId)} className="inline-flex h-7 items-center gap-1 rounded-full bg-rose-500 px-2.5 text-[11px] font-semibold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-45">
                          <span>{pick('核对删除明细', 'Review Deletions')}</span>
                          <ExternalLink size={10} />
                        </button>
                      ) : (
                        <button type="button" disabled={disabled} onClick={() => onApproveDraft(draft.id)} className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-500 px-2.5 text-[11px] font-semibold text-black transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45">
                          {busyState === 'approving' ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} strokeWidth={2.75} />}
                          <span>{busyState === 'approving' ? pick('执行中…', 'Applying…') : pick('批准执行', 'Approve')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            }
            const badgeCls =
              item.tone === 'rose'
                ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/25'
                : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/25';
            return (
              <div
                key={item.id}
                data-testid="command-center-proposal-thread"
                data-proposal-kind={item.kind}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${badgeCls}`}>
                      {pick(item.statusLabelZh, item.statusLabelEn)}
                    </span>
                    <span className="truncate text-[12px] font-semibold text-white">{item.title}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-white/60">{item.summary}</p>
                </div>
                <button
                  type="button"
                  disabled={!item.threadId}
                  onClick={() => onJumpToThread(item.threadId)}
                  className="shrink-0 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {pick('直达拍板', 'Decide')}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
