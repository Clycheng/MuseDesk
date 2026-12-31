import { useMemo } from 'react';
import { ArrowRight, ExternalLink, Radio } from 'lucide-react';
import { CommandCenterProposalDesk } from '@/features/command-center/CommandCenterProposalDesk';
import { deriveLivePulseSummary, type LivePulseSummary } from '@/features/command-center/livePulse';
import { useT } from '@/lib/i18n';
import type { DraftActionBusyState } from '@/stores/slices/wsDispatchDrafts';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, DraftPlanItem } from '@/types/musedesk';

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
  summary, draftActionBusyById, hostOffline, onSelectThread, onApproveDraft, onRejectDraft, onClose,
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
      <CommandCenterProposalDesk
        proposalItems={summary.proposalItems}
        hasUrgentDecision={summary.hasUrgentDecision}
        draftActionBusyById={draftActionBusyById}
        hostOffline={hostOffline}
        onJumpToThread={jumpToThread}
        onApproveDraft={onApproveDraft}
        onRejectDraft={onRejectDraft}
      />
    </section>
  );
}
