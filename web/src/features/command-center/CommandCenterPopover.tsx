import { useMemo } from 'react';
import { ArrowRight, Check, ExternalLink, Loader2, Radio, Sparkles, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { DraftActionBusyState } from '@/stores/slices/wsDispatchDrafts';
import type { Agent, DraftPlanItem } from '@/types/musedesk';
import { deriveLivePulseSummary, type LivePulseSummary } from '@/features/command-center/livePulse';

const EMPTY_DRAFTS: DraftPlanItem[] = [];

export function useLiveCommandCenter(hostId: string | undefined, agents: Agent[]) {
  const threads = useWorkspaceStore((s) => s.threads);
  const workspaces = useWorkspaceStore((s) => s.workspaces);
  const selectedWorkspaceId = useWorkspaceStore((s) => s.selectedWorkspaceId);
  const pendingDraftsByHost = useWorkspaceStore((s) => s.pendingDraftsByHost);
  const runtimeRecoveryByThread = useWorkspaceStore((s) => s.runtimeRecoveryByThread);
  const draftActionBusyById = useWorkspaceStore((s) => s.draftActionBusyById);
  const selectThread = useWorkspaceStore((s) => s.selectThread);
  const approveDraftPlan = useWorkspaceStore((s) => s.approveDraftPlan);
  const rejectDraftPlan = useWorkspaceStore((s) => s.rejectDraftPlan);
  const pendingDrafts = hostId ? (pendingDraftsByHost[hostId] ?? EMPTY_DRAFTS) : EMPTY_DRAFTS;

  const summary = useMemo(
    () =>
      deriveLivePulseSummary({
        threads, agents, pendingDrafts, activeWorkspaceId: selectedWorkspaceId, workspaces, runtimeRecoveryByThread, hostId,
      }),
    [threads, agents, pendingDrafts, selectedWorkspaceId, workspaces, runtimeRecoveryByThread, hostId],
  );

  return { summary, draftActionBusyById, selectThread, approveDraftPlan, rejectDraftPlan };
}

export function DynamicIslandDecisionBadge({ count, urgent }: { count: number; urgent: boolean }) {
  const { pick } = useT();
  if (count <= 0) return null;
  return (
    <span
      data-testid="dynamic-island-decision-badge"
      title={pick(`${count} 项待拍板`, `${count} awaiting decision`)}
      className={`inline-flex h-4 shrink-0 items-center gap-1 rounded-full px-1.5 text-[10px] font-bold tabular-nums ring-1 ${
        urgent ? 'bg-rose-500/25 text-rose-200 ring-rose-400/40' : 'bg-amber-500/25 text-amber-200 ring-amber-400/40'
      }`}
    >
      <span className={`workflow-pulse-dot h-1.5 w-1.5 rounded-full ${urgent ? 'bg-rose-400' : 'bg-amber-400'}`} />
      {count}
    </span>
  );
}

export interface CommandCenterPopoverProps {
  summary: LivePulseSummary;
  draftActionBusyById: Record<string, DraftActionBusyState>;
  hostOffline: boolean;
  onSelectThread: (threadId: string) => void;
  onApproveDraft: (draftId: string) => void;
  onRejectDraft: (draftId: string) => void;
  onClose?: () => void;
}

export function CommandCenterPopover({
  summary,
  draftActionBusyById,
  hostOffline,
  onSelectThread,
  onApproveDraft,
  onRejectDraft,
  onClose,
}: CommandCenterPopoverProps) {
  const { pick } = useT();
  const jumpToThread = (threadId: string) => {
    if (!threadId) return;
    onSelectThread(threadId);
    onClose?.();
  };
  const hasPulse = summary.workingAgents.length > 0 || summary.handoffEdges.length > 0;

  return (
    <section
      data-testid="ceo-command-center"
      aria-label={pick('CEO 指挥台与 30 秒提案拍板台', 'CEO Command Center & 30s Decision Desk')}
      className="mb-3.5 border-b border-white/10 pb-3.5"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-lg bg-white/10 text-emerald-300 ring-1 ring-white/10">
            <Radio size={12} />
          </span>
          <span className="truncate text-[13px] font-semibold tracking-tight text-white">
            {pick('实时脉动 · CEO 拍板台', 'Live Pulse · Decision Desk')}
          </span>
        </div>
        <span className="shrink-0 truncate rounded-full bg-white/8 px-2 py-0.5 text-[10.5px] font-medium text-white/70 ring-1 ring-white/10">
          {pick(summary.headlineStatusZh, summary.headlineStatusEn)}
        </span>
      </div>

      {/* Section 1: Live Pulse & Handoff Rail */}
      <div className="mb-3 rounded-2xl border border-white/10 bg-white/[0.045] p-2.5 backdrop-blur-md">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10.5px] font-semibold tracking-wide text-white/45 uppercase">
            {pick('活体脉动带', 'Live Pulse & Handoff')}
          </span>
          {summary.workingAgents.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-300/90 tabular-nums">
              <span className="workflow-pulse-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {summary.workingAgents.length}
            </span>
          )}
        </div>

        {!hasPulse ? (
          <div className="flex items-center gap-2 py-0.5 text-[11.5px] text-white/50">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white/30" />
            <span>{pick('当前无进行中的多员工协作任务', 'All agents idle — zero background token spend')}</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {summary.handoffEdges.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {summary.handoffEdges.map((edge) => (
                  <button
                    key={edge.id}
                    type="button"
                    data-testid="command-center-handoff-edge"
                    onClick={() => jumpToThread(edge.threadId)}
                    className="pill-sheen inline-flex max-w-full items-center gap-1.5 rounded-full border border-sky-400/25 bg-gradient-to-r from-emerald-500/12 via-sky-500/15 to-indigo-500/12 px-2.5 py-1 text-[11px] font-medium text-white/90 transition hover:border-sky-400/45 hover:bg-white/12"
                  >
                    <span className="truncate font-semibold text-emerald-200">{edge.fromAgentName}</span>
                    <ArrowRight size={11} className="shrink-0 text-sky-300" />
                    <span className="truncate font-semibold text-sky-200">{edge.toAgentName}</span>
                    {edge.label && (
                      <span className="hidden max-w-[92px] truncate text-[10px] text-white/55 sm:inline">· {edge.label}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {summary.workingAgents.length > 0 && (
              <div className="space-y-1">
                {summary.workingAgents.map((item) => (
                  <button
                    key={`${item.agentId}:${item.threadId}`}
                    type="button"
                    data-testid="command-center-working-agent"
                    disabled={!item.threadId}
                    onClick={() => jumpToThread(item.threadId)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/8 disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="workflow-pulse-dot h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12px] font-medium text-white">
                          <span className="truncate">{item.agentName}</span>
                          {item.threadType === 'group' && (
                            <span className="max-w-[110px] truncate rounded bg-white/10 px-1.5 py-0.2 text-[10px] text-white/60">
                              {item.threadName}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-white/55">{pick(item.stepLabel, item.stepLabelEn)}</div>
                      </div>
                    </div>
                    {item.threadId && <ExternalLink size={11} className="shrink-0 text-white/35" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 2: 30s CEO Proposal Desk */}
      <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-2.5 backdrop-blur-md">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1 text-[10.5px] font-semibold tracking-wide text-white/45 uppercase">
            <Sparkles size={11} className="text-amber-300/80" />
            {pick('30 秒提案拍板台', '30s Decision Desk')}
          </span>
          {summary.proposalItems.length > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                summary.hasUrgentDecision
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/30'
                  : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30'
              }`}
            >
              {summary.proposalItems.length}
            </span>
          )}
        </div>

        {summary.proposalItems.length === 0 ? (
          <div data-testid="command-center-empty-proposals" className="py-1 text-[11.5px] text-white/55">
            {pick('当前无待拍板事项，团队运转平稳', 'No pending decisions. Team operating smoothly.')}
          </div>
        ) : (
          <div className="space-y-2">
            {summary.proposalItems.map((item) => {
              if (item.kind === 'draft_plan' && item.draft) {
                const draft = item.draft;
                const busyState = draftActionBusyById[draft.id];
                const disabled = hostOffline || Boolean(busyState);
                const isDestructive = Boolean(item.hasDestructiveDelete);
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
                      <div
                        data-testid="command-center-delete-warning"
                        className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-rose-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-rose-200 ring-1 ring-rose-400/35"
                      >
                        <span>
                          {pick(
                            `含 ${item.deleteCount ?? 1} 项高危删除 · 须核对明细后批准`,
                            `Contains ${item.deleteCount ?? 1} deletion(s) · Review details before approving`,
                          )}
                        </span>
                      </div>
                    )}
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-white/65">{item.summary}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      {item.threadId && !isDestructive ? (
                        <button
                          type="button"
                          onClick={() => jumpToThread(item.threadId)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-white/55 transition hover:text-white"
                        >
                          <span>{pick('查看对话', 'View thread')}</span>
                          <ExternalLink size={10} />
                        </button>
                      ) : (
                        <span />
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onRejectDraft(draft.id)}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 text-[11px] font-medium text-white/80 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {busyState === 'rejecting' ? <Loader2 size={11} className="animate-spin" /> : <X size={11} />}
                          <span>{busyState === 'rejecting' ? pick('驳回中…', 'Rejecting…') : pick('驳回', 'Reject')}</span>
                        </button>
                        {isDestructive ? (
                          <button
                            type="button"
                            data-testid="command-center-review-delete-btn"
                            disabled={!item.threadId}
                            onClick={() => item.threadId && jumpToThread(item.threadId)}
                            className="inline-flex h-7 items-center gap-1 rounded-full bg-rose-500 px-2.5 text-[11px] font-semibold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <span>{pick('核对删除明细', 'Review Deletions')}</span>
                            <ExternalLink size={10} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => onApproveDraft(draft.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-500 px-2.5 text-[11px] font-semibold text-black transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
                          >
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
                    onClick={() => jumpToThread(item.threadId)}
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
    </section>
  );
}
