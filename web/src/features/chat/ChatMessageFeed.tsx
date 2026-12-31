import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { WorkflowApprovalCard, WorkflowDeliverableCard, WorkflowProcessFold } from '@/components/WorkflowCards';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { ChatFeedTrailingCards } from '@/features/chat/ChatFeedTrailingCards';
import { ChatSystemMessageRow } from '@/features/chat/ChatSystemMessageRow';
import { ChatUserMessageRow } from '@/features/chat/ChatUserMessageRow';
import { RelayIncomingMessageCard } from '@/features/chat/RelayMessageCard';
import type { InlineLocalImageItem } from '@/features/chat/InlineLocalImageStrip';
import { renderRefFileIcon } from '@/features/chat/chatHelpers';
import type { LocalImageCacheItem } from '@/stores/slices/types';
import { getMinDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

export interface ChatMessageFeedProps {
  activeHost: Host;
  activeThread: Thread;
  agents: Agent[];
  hostAgents: Agent[];
  threads: Thread[];
  uiMode: UIMode;
  isSimple: boolean;
  sessionDividerAnchor: { threadId: string; firstUnreadMsgId: string } | null;
  highlightedStepId: string | null;
  expandedApprovals: Record<string, boolean>;
  setExpandedApprovals: Dispatch<SetStateAction<Record<string, boolean>>>;
  attachmentCache: Record<string, string>;
  attachmentTextCache: Record<string, string>;
  attachmentLoading: Record<string, boolean>;
  localImageCache?: Record<string, LocalImageCacheItem>;
  agentById: (id?: string) => Agent | undefined;
  isHiddenCompletedApproval: (m: ChatMessage) => boolean;
  onRequestAttachmentPreview: (attachmentId: string) => void;
  onOpenLightbox: (url: string, urls?: string[], activeIndex?: number) => void;
  onOpenInlineFilePreview: (file: { name: string; mimeType?: string; size?: number; textContent?: string; dataUrl: string }) => void;
  onOpenLocalImage: (path: string, gallery?: InlineLocalImageItem[]) => void;
  onOpenLocalFile: (path: string) => void;
  onDownloadLocalFile: (path: string, fileName?: string) => void;
  onOpenMemory: () => void;
  onPinConstraint: (text: string) => void;
  onJumpThread: (threadId: string) => void;
  onJumpToAttentionThread: (threadId: string) => void;
  onSwitchToGeek: () => void;
  onAnswerPermission: (threadId: string, msgIndex: number, allow: boolean, trustTarget?: boolean) => void;
  onWorkflowAction: (threadId: string, action: 'approve' | 'accept_blocked' | 'retry' | 'cancel') => void;
  onSetWorkflowPromptMode: (mode: 'revise' | 'supplement' | null) => void;
  onRelayCheckpointAction: (action: 'continue' | 'stop') => void;
}

export function ChatMessageFeed(props: ChatMessageFeedProps) {
  const {
    activeHost, activeThread, agents, hostAgents, threads, uiMode, isSimple,
    sessionDividerAnchor, highlightedStepId, expandedApprovals, setExpandedApprovals,
    attachmentCache, attachmentTextCache, attachmentLoading, localImageCache, agentById, isHiddenCompletedApproval,
    onRequestAttachmentPreview, onOpenLightbox, onOpenInlineFilePreview, onOpenLocalImage,
    onOpenLocalFile, onDownloadLocalFile, onOpenMemory, onPinConstraint, onJumpThread,
    onJumpToAttentionThread, onSwitchToGeek, onAnswerPermission, onWorkflowAction,
    onSetWorkflowPromptMode, onRelayCheckpointAction,
  } = props;
  const { pick } = useT();
  const loadingOlder = useWorkspaceStore((s) => Boolean(s.loadingOlderByThread[activeThread.id]));
  const fetchThreadMessages = useWorkspaceStore((s) => s.fetchThreadMessages);
  const oldestDbId = getMinDbId(activeThread.messages);
  const activeWf = activeThread.type === 'group' ? activeThread.workflow : undefined;
  const hostAgentNames = hostAgents.map((a) => a.name).filter(Boolean);
  const visibleMessages = activeThread.messages
    .map((m, origIdx) => ({ m, origIdx }))
    .filter(({ m }) => !isHiddenCompletedApproval(m));

  const deliverableById = new Map<
    string,
    {
      deliverable: NonNullable<typeof activeWf>['steps'][number]['deliverables'][number];
      step: NonNullable<typeof activeWf>['steps'][number];
      stepIndex: number;
    }
  >();
  activeWf?.steps.forEach((st, sIdx) => {
    st.deliverables.forEach((d) => deliverableById.set(d.id, { deliverable: d, step: st, stepIndex: sIdx }));
  });

  const renderedDeliverableIds = new Set<string>();
  let renderedApproval = false;
  const nodes: ReactNode[] = [];
  let vIdx = 0;

  const dividerMatchesMsg = (msg: ChatMessage) =>
    Boolean(sessionDividerAnchor && sessionDividerAnchor.threadId === activeThread.id && sessionDividerAnchor.firstUnreadMsgId === msg.id);

  const pushNewMessagesDivider = (keySuffix: string) => {
    nodes.push(
      <div key={`new_div_${keySuffix}`} data-testid="new-messages-divider" className="my-3 flex items-center gap-3">
        <div className="h-px flex-1 bg-[var(--accent)]/25" />
        <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
          {pick('以下为新消息', 'New messages')}
        </span>
        <div className="h-px flex-1 bg-[var(--accent)]/25" />
      </div>,
    );
  };

  while (vIdx < visibleMessages.length) {
    const { m, origIdx } = visibleMessages[vIdx];

    if (
      activeWf && isSimple && m.workflowMeta &&
      (m.workflowMeta.kind === 'process' || m.workflowMeta.kind === 'review_reject')
    ) {
      const batch: ChatMessage[] = [];
      while (
        vIdx < visibleMessages.length &&
        (visibleMessages[vIdx].m.workflowMeta?.kind === 'process' ||
          visibleMessages[vIdx].m.workflowMeta?.kind === 'review_reject')
      ) {
        batch.push(visibleMessages[vIdx].m);
        vIdx++;
      }
      if (batch.some(dividerMatchesMsg)) pushNewMessagesDivider(batch[0].id);
      nodes.push(<WorkflowProcessFold key={`wfold_${batch[0].id}`} messages={batch} agents={agents} />);
      continue;
    }

    if (dividerMatchesMsg(m)) pushNewMessagesDivider(m.id);

    if (
      activeWf && m.workflowMeta?.kind === 'deliverable' &&
      m.workflowMeta.deliverableId && deliverableById.has(m.workflowMeta.deliverableId)
    ) {
      const entry = deliverableById.get(m.workflowMeta.deliverableId)!;
      renderedDeliverableIds.add(entry.deliverable.id);
      const isAwaitingHere =
        activeWf.status === 'waiting_approval' &&
        activeWf.currentStepIndex === entry.stepIndex &&
        entry.step.deliverables[entry.step.deliverables.length - 1]?.id === entry.deliverable.id;
      if (isAwaitingHere) renderedApproval = true;
      nodes.push(
        <div key={`wdeliv_${m.id}`} className="w-full">
          <WorkflowDeliverableCard
            deliverable={entry.deliverable} step={entry.step} stepIndex={entry.stepIndex}
            totalSteps={activeWf.steps.length} agent={agentById(entry.deliverable.agentId)}
            isSimple={isSimple} highlighted={highlightedStepId === entry.deliverable.stepId}
            onPreviewFile={onOpenLocalFile} onDownloadFile={onDownloadLocalFile}
          />
          {isAwaitingHere && (
            <WorkflowApprovalCard
              workflow={activeWf} agents={agents}
              onApprove={() => { onSetWorkflowPromptMode(null); onWorkflowAction(activeThread.id, 'approve'); }}
              onRequestRevise={() => onSetWorkflowPromptMode('revise')}
            />
          )}
        </div>,
      );
      vIdx++;
      continue;
    }

    const curIdx = vIdx;
    vIdx++;

    if (m.from === 'system') {
      nodes.push(<ChatSystemMessageRow key={m.id} message={m} activeThread={activeThread} uiMode={uiMode} onOpenMemory={onOpenMemory} />);
      continue;
    }
    if (m.relayMeta) {
      nodes.push(
        <RelayIncomingMessageCard
          key={m.id} message={m} threads={threads} hostAgents={hostAgents} isSimple={isSimple}
          renderRefFileIcon={renderRefFileIcon} onJumpThread={onJumpThread}
          onOpenLocalImage={onOpenLocalImage} onOpenLocalFile={onOpenLocalFile}
        />,
      );
      continue;
    }
    if (m.from === 'user') {
      nodes.push(
        <ChatUserMessageRow
          key={m.id} message={m} activeHost={activeHost} hostAgentNames={hostAgentNames} isSimple={isSimple}
          attachmentCache={attachmentCache} attachmentTextCache={attachmentTextCache} attachmentLoading={attachmentLoading}
          onRequestAttachmentPreview={onRequestAttachmentPreview} onOpenLightbox={onOpenLightbox}
          onOpenInlineFilePreview={onOpenInlineFilePreview} onOpenLocalImage={onOpenLocalImage}
          onOpenLocalFile={onOpenLocalFile} onPinConstraint={onPinConstraint}
        />,
      );
      continue;
    }

    const prev = curIdx > 0 ? visibleMessages[curIdx - 1].m : undefined;
    nodes.push(
      <AgentMessageRow
        key={m.id} message={m} origIdx={origIdx} cont={Boolean(prev && prev.from === m.from && !prev.relayMeta)}
        sender={agentById(m.from)} activeHost={activeHost} activeThread={activeThread} hostAgentNames={hostAgentNames}
        threads={threads} uiMode={uiMode} isSimple={isSimple} isApprovalExpanded={Boolean(expandedApprovals[m.id])}
        attachmentCache={attachmentCache} attachmentTextCache={attachmentTextCache} attachmentLoading={attachmentLoading}
        localImageCache={localImageCache}
        onToggleApprovalExpand={() => setExpandedApprovals((p) => ({ ...p, [m.id]: !p[m.id] }))}
        onRequestAttachmentPreview={onRequestAttachmentPreview} onOpenLightbox={onOpenLightbox}
        onOpenInlineFilePreview={onOpenInlineFilePreview} onOpenLocalImage={onOpenLocalImage}
        onOpenLocalFile={onOpenLocalFile} onPinConstraint={onPinConstraint} onJumpThread={onJumpThread}
        onJumpToAttentionThread={onJumpToAttentionThread} onSwitchToGeek={onSwitchToGeek}
        onAnswerPermission={onAnswerPermission}
      />,
    );
  }

  return (
    <>
      {activeThread.hasMoreBefore && visibleMessages.length > 0 && (
        <div className="mb-2 flex justify-center">
          <button
            type="button"
            data-testid="load-older-messages-btn"
            disabled={loadingOlder}
            onClick={() => fetchThreadMessages(activeThread.id, oldestDbId > 0 ? { beforeId: oldestDbId, limit: 30 } : { limit: 30 })}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)]/85 px-3.5 py-1.5 text-xs font-medium text-[var(--ink-2)] shadow-2xs backdrop-blur-md transition hover:border-[var(--accent)]/40 hover:text-[var(--ink)] disabled:cursor-wait disabled:opacity-60"
          >
            {loadingOlder ? pick('加载中…', 'Loading…') : pick('加载更早消息', 'Load older messages')}
          </button>
        </div>
      )}
      {nodes}
      <ChatFeedTrailingCards
        activeHost={activeHost} activeThread={activeThread} agents={agents} isSimple={isSimple}
        highlightedStepId={highlightedStepId} renderedDeliverableIds={renderedDeliverableIds}
        renderedApproval={renderedApproval} agentById={agentById} onOpenLocalFile={onOpenLocalFile}
        onDownloadLocalFile={onDownloadLocalFile} onWorkflowAction={onWorkflowAction}
        onSetWorkflowPromptMode={onSetWorkflowPromptMode} onRelayCheckpointAction={onRelayCheckpointAction}
      />
    </>
  );
}
