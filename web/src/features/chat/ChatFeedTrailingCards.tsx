import { AgentAvatar } from '@/components/Avatar';
import { GroupRelayCheckpointCard } from '@/components/GroupRelayCheckpointCard';
import { RuntimeRecoveryBanner } from '@/components/RuntimeRecoveryBanner';
import {
  WorkflowApprovalCard,
  WorkflowBlockedCard,
  WorkflowDeliverableCard,
} from '@/components/WorkflowCards';
import { hasVisibleAgentMessageContent } from '@/features/chat/AgentMessageRow';
import { DraftPlanApprovalCard } from '@/features/chat/DraftPlanApprovalCard';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

export function shouldSuppressTypingIndicator(messages: ChatMessage[], aid: string): boolean {
  if (!aid || messages.length === 0) return false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!hasVisibleAgentMessageContent(m)) continue;
    if (!m.streaming) return false;
    if (m.from === aid) return true;
  }
  return false;
}

export function ChatFeedTrailingCards({
  activeHost,
  activeThread,
  agents,
  isSimple,
  highlightedStepId,
  renderedDeliverableIds,
  renderedApproval,
  agentById,
  onOpenLocalFile,
  onDownloadLocalFile,
  onWorkflowAction,
  onSetWorkflowPromptMode,
  onRelayCheckpointAction,
}: {
  activeHost: Host;
  activeThread: Thread;
  agents: Agent[];
  isSimple: boolean;
  highlightedStepId: string | null;
  renderedDeliverableIds: Set<string>;
  renderedApproval: boolean;
  agentById: (id?: string) => Agent | undefined;
  onOpenLocalFile: (path: string) => void;
  onDownloadLocalFile: (path: string, fileName?: string) => void;
  onWorkflowAction: (threadId: string, action: 'approve' | 'accept_blocked' | 'retry' | 'cancel') => void;
  onSetWorkflowPromptMode: (mode: 'revise' | 'supplement' | null) => void;
  onRelayCheckpointAction: (action: 'continue' | 'stop') => void;
}) {
  const activeWf = activeThread.type === 'group' ? activeThread.workflow : undefined;
  const recoveryCard = useWorkspaceStore((s) => s.runtimeRecoveryByThread[activeThread.id] ?? null);
  const sendRuntimeResume = useWorkspaceStore((s) => s.sendRuntimeResume);
  const clearRuntimeStall = useWorkspaceStore((s) => s.clearRuntimeStall);
  const switchGroupToExecutionAndContinue = useWorkspaceStore((s) => s.switchGroupToExecutionAndContinue);
  const hostPendingDrafts = useWorkspaceStore((s) => s.pendingDraftsByHost[activeHost.id]);
  const draftActionBusyById = useWorkspaceStore((s) => s.draftActionBusyById);
  const approveDraftPlan = useWorkspaceStore((s) => s.approveDraftPlan);
  const rejectDraftPlan = useWorkspaceStore((s) => s.rejectDraftPlan);
  const threadPendingDrafts = (hostPendingDrafts ?? []).filter(
    (d) => d.status === 'pending' && d.sourceThreadId === activeThread.rawId,
  );
  let approvalShown = renderedApproval;

  return (
    <>
      {activeWf && (
        <>
          {activeWf.steps.map((st, stepIdx) => {
            if (st.status !== 'done' && st.status !== 'waiting_approval') return null;
            const latestDeliv = st.deliverables[st.deliverables.length - 1];
            if (!latestDeliv || renderedDeliverableIds.has(latestDeliv.id)) return null;
            const isAwaitingHere = activeWf.status === 'waiting_approval' && activeWf.currentStepIndex === stepIdx && !approvalShown;
            if (isAwaitingHere) approvalShown = true;
            return (
              <div key={`wf_deliv_tail_${st.stepId}_${latestDeliv.id}`} className="w-full">
                <WorkflowDeliverableCard
                  deliverable={latestDeliv}
                  step={st}
                  stepIndex={stepIdx}
                  totalSteps={activeWf.steps.length}
                  agent={agentById(latestDeliv.agentId)}
                  isSimple={isSimple}
                  highlighted={highlightedStepId === (latestDeliv.stepId || st.stepId)}
                  onPreviewFile={onOpenLocalFile}
                  onDownloadFile={onDownloadLocalFile}
                />
                {isAwaitingHere && (
                  <WorkflowApprovalCard
                    workflow={activeWf}
                    agents={agents}
                    onApprove={() => {
                      onSetWorkflowPromptMode(null);
                      onWorkflowAction(activeThread.id, 'approve');
                    }}
                    onRequestRevise={() => onSetWorkflowPromptMode('revise')}
                  />
                )}
              </div>
            );
          })}
          {activeWf.status === 'waiting_approval' && !approvalShown && (
            <div key="wf_approval_tail" className="w-full">
              <WorkflowApprovalCard
                workflow={activeWf}
                agents={agents}
                onApprove={() => {
                  onSetWorkflowPromptMode(null);
                  onWorkflowAction(activeThread.id, 'approve');
                }}
                onRequestRevise={() => onSetWorkflowPromptMode('revise')}
              />
            </div>
          )}
          {activeWf.status === 'blocked' && (
            <WorkflowBlockedCard
              key="wf_blocked_tail"
              workflow={activeWf}
              agents={agents}
              onAcceptBlocked={() => {
                onSetWorkflowPromptMode(null);
                onWorkflowAction(activeThread.id, 'accept_blocked');
              }}
              onRetryStep={() => {
                onSetWorkflowPromptMode(null);
                onWorkflowAction(activeThread.id, 'retry');
              }}
              onSupplement={() => onSetWorkflowPromptMode('supplement')}
              onCancelTask={() => {
                onSetWorkflowPromptMode(null);
                onWorkflowAction(activeThread.id, 'cancel');
              }}
            />
          )}
        </>
      )}

      {activeThread.type === 'group' && !activeThread.workflow && activeThread.relayCheckpoint?.status === 'paused' && (
        <GroupRelayCheckpointCard
          threadId={activeThread.id}
          checkpoint={activeThread.relayCheckpoint}
          hostOffline={activeHost.status !== 'online'}
          onAction={onRelayCheckpointAction}
          onSwitchToExecution={() => switchGroupToExecutionAndContinue(activeThread.id)}
        />
      )}

      <RuntimeRecoveryBanner
        threadId={activeThread.id}
        status={activeThread.runStatus}
        pausedReason={activeThread.runPausedReason}
        hasSideEffect={activeThread.runHasSideEffect}
        recoveryCard={recoveryCard}
        hasDedicatedWorkflowCard={Boolean(
          activeWf && (activeWf.status === 'waiting_approval' || activeWf.status === 'blocked'),
        )}
        hasDedicatedCheckpointCard={Boolean(
          activeThread.type === 'group' && !activeThread.workflow && activeThread.relayCheckpoint?.status === 'paused',
        )}
        hostOffline={activeHost.status !== 'online'}
        onResume={(action) => sendRuntimeResume(activeThread.id, action)}
        onClearStall={() => clearRuntimeStall(activeThread.id)}
      />

      {threadPendingDrafts.map((draft) => (
        <DraftPlanApprovalCard
          key={draft.id}
          draft={draft}
          busyState={draftActionBusyById[draft.id]}
          hostOffline={activeHost.status !== 'online'}
          onApprove={approveDraftPlan}
          onReject={rejectDraftPlan}
        />
      ))}

      {activeThread.typing.map((aid) => {
        if (shouldSuppressTypingIndicator(activeThread.messages, aid)) return null;
        const a = agentById(aid);
        if (!a) return null;
        return (
          <div key={aid} data-testid="typing-indicator-row" data-typing-agent-id={aid} className="flex items-start gap-2.5">
            <div className="w-7.5 pt-5">
              <AgentAvatar name={a.name} grad={a.grad} size={30} />
            </div>
            <div>
              <div className="mb-1 pl-1 text-xs text-[var(--ink-2)]">{a.name}</div>
              <div className="inline-flex gap-1 rounded-[20px] rounded-bl-md bg-[var(--bubble-in)] px-4 py-3.5 shadow-xs">
                <i className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--ink-3)]" />
                <i className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--ink-3)] [animation-delay:0.15s]" />
                <i className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--ink-3)] [animation-delay:0.3s]" />
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
