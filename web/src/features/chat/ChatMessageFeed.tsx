import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { motion } from 'framer-motion';
import { Info, Pin } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { extractUserMessageFileRefs, isLocalImageExt } from '@/lib/workspaceFiles';
import { isRelayPausedMessage } from '@musedesk/core';
import { AttachmentGallery } from '@/components/AttachmentGallery';
import {
  formatRelayPausedPillText,
  shouldHideTrailingRelayPausePill,
} from '@/components/GroupRelayCheckpointCard';
import { HandoffDividerCard, isHandoffDividerMessage } from '@/components/ContextHealthPill';
import {
  WorkflowApprovalCard,
  WorkflowDeliverableCard,
  WorkflowProcessFold,
} from '@/components/WorkflowCards';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { ChatFeedTrailingCards } from '@/features/chat/ChatFeedTrailingCards';
import { CollabNoticeBanner, parseCollabSystemNotice } from '@/features/chat/CollabNoticeBanner';
import { RelayIncomingMessageCard } from '@/features/chat/RelayMessageCard';
import { formatSenderIdentityBadge, isSharedMemberHost } from '@/features/team/teamApi';
import { renderHighlightedMentions, renderRefFileIcon } from '@/features/chat/chatHelpers';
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
  agentById: (id?: string) => Agent | undefined;
  isHiddenCompletedApproval: (m: ChatMessage) => boolean;
  onRequestAttachmentPreview: (attachmentId: string) => void;
  onOpenLightbox: (url: string) => void;
  onOpenInlineFilePreview: (file: { name: string; mimeType?: string; size?: number; textContent?: string; dataUrl: string }) => void;
  onOpenLocalImage: (path: string) => void;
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

export function ChatMessageFeed({
  activeHost,
  activeThread,
  agents,
  hostAgents,
  threads,
  uiMode,
  isSimple,
  sessionDividerAnchor,
  highlightedStepId,
  expandedApprovals,
  setExpandedApprovals,
  attachmentCache,
  attachmentTextCache,
  attachmentLoading,
  agentById,
  isHiddenCompletedApproval,
  onRequestAttachmentPreview,
  onOpenLightbox,
  onOpenInlineFilePreview,
  onOpenLocalImage,
  onOpenLocalFile,
  onDownloadLocalFile,
  onOpenMemory,
  onPinConstraint,
  onJumpThread,
  onJumpToAttentionThread,
  onSwitchToGeek,
  onAnswerPermission,
  onWorkflowAction,
  onSetWorkflowPromptMode,
  onRelayCheckpointAction,
}: ChatMessageFeedProps) {
  const { pick, locale } = useT();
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
  if (activeWf) {
    activeWf.steps.forEach((st, sIdx) => {
      st.deliverables.forEach((d) => {
        deliverableById.set(d.id, { deliverable: d, step: st, stepIndex: sIdx });
      });
    });
  }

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
      activeWf &&
      isSimple &&
      m.workflowMeta &&
      (m.workflowMeta.kind === 'process' || m.workflowMeta.kind === 'review_reject')
    ) {
      const batch: ChatMessage[] = [];
      while (
        vIdx < visibleMessages.length &&
        visibleMessages[vIdx].m.workflowMeta &&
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
      activeWf &&
      m.workflowMeta?.kind === 'deliverable' &&
      m.workflowMeta.deliverableId &&
      deliverableById.has(m.workflowMeta.deliverableId)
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
            deliverable={entry.deliverable}
            step={entry.step}
            stepIndex={entry.stepIndex}
            totalSteps={activeWf.steps.length}
            agent={agentById(entry.deliverable.agentId)}
            isSimple={isSimple}
            highlighted={highlightedStepId === entry.deliverable.stepId}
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
        </div>,
      );
      vIdx++;
      continue;
    }

    const curIdx = vIdx;
    vIdx++;

    if (m.from === 'system') {
      const collabNotice = parseCollabSystemNotice(m.text || '');
      if (isHandoffDividerMessage(m.text)) {
        nodes.push(<HandoffDividerCard key={m.id} text={m.text} uiMode={uiMode} onOpenMemory={onOpenMemory} />);
      } else if (collabNotice) {
        nodes.push(<CollabNoticeBanner key={m.id} notice={collabNotice} />);
      } else if (/不支持工具调用|does not support tool calling/i.test(m.text || '')) {
        nodes.push(
          <div
            key={m.id}
            data-testid="tools-degraded-notice"
            className="mx-auto flex max-w-[min(520px,92%)] items-start gap-2 rounded-2xl border border-amber-500/20 bg-amber-500/[0.08] px-3.5 py-2 text-left text-xs leading-relaxed text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/12 dark:text-amber-200"
          >
            <Info size={14} className="mt-0.5 shrink-0" />
            <span>{m.text}</span>
          </div>,
        );
      } else {
        const isRelayPaused = isRelayPausedMessage(m);
        const isLastRelayPause =
          isRelayPaused && !activeThread.messages.slice(activeThread.messages.lastIndexOf(m) + 1).some(isRelayPausedMessage);
        if (!shouldHideTrailingRelayPausePill(m, isLastRelayPause, activeThread.relayCheckpoint)) {
          const showActiveRed =
            isRelayPaused &&
            activeThread.relayCheckpoint === undefined &&
            isLastRelayPause &&
            !activeThread.messages.slice(activeThread.messages.lastIndexOf(m) + 1).some((x) => x.from === 'user');
          nodes.push(
            <div
              key={m.id}
              data-relay-paused-card={showActiveRed ? 'true' : undefined}
              className={`self-center rounded-full px-3 py-1 text-xs ${
                showActiveRed
                  ? 'bg-[#fee2e2] font-medium text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
              }`}
            >
              {isRelayPaused ? formatRelayPausedPillText(m.text, locale) : m.text}
            </div>,
          );
        }
      }
      continue;
    }

    if (m.relayMeta) {
      nodes.push(
        <RelayIncomingMessageCard
          key={m.id}
          message={m}
          threads={threads}
          hostAgents={hostAgents}
          isSimple={isSimple}
          renderRefFileIcon={renderRefFileIcon}
          onJumpThread={onJumpThread}
          onOpenLocalImage={onOpenLocalImage}
          onOpenLocalFile={onOpenLocalFile}
        />,
      );
      continue;
    }

    if (m.from === 'user') {
      const hasAtts = Boolean(m.attachments && m.attachments.length > 0);
      const parsedRefs = extractUserMessageFileRefs(m.text || '');
      const hasFileRefs = parsedRefs.refs.length > 0;
      const displayBody = hasFileRefs ? parsedRefs.body : m.text;
      const senderBadge = formatSenderIdentityBadge(m, locale !== 'en');
      const isMemberBubble = senderBadge?.isMember === true;
      const isSharedView = isSharedMemberHost(activeHost);
      nodes.push(
        <motion.div
          key={m.id}
          data-testid="chat-user-message"
          data-message-id={m.id}
          data-message-db-id={m.dbId ?? undefined}
          data-sender-role={m.senderRole || undefined}
          data-client-msg-id={m.clientMsgId || undefined}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex justify-end hover:z-10"
        >
          <div className="group/bubble relative max-w-[min(560px,82%)]">
            {senderBadge && (
              <div className="mb-1 flex justify-end">
                <span
                  data-testid="user-sender-badge"
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                    isMemberBubble
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-[var(--fill)] text-[var(--ink-2)]'
                  }`}
                >
                  {senderBadge.label}
                </span>
              </div>
            )}
            <div
              className={`overflow-hidden rounded-[20px] rounded-br-md ${
                isMemberBubble
                  ? 'bg-emerald-600 text-white shadow-[0_6px_16px_-10px_rgba(16,185,129,0.55)]'
                  : 'bg-[var(--accent)] text-white shadow-[0_6px_16px_-10px_var(--accent)]'
              } ${hasAtts ? 'p-2' : 'px-3.5 py-2.5'}`}
            >
              {hasAtts && m.attachments && (
                <AttachmentGallery
                  attachments={m.attachments}
                  variant="user"
                  cache={attachmentCache}
                  textCache={attachmentTextCache}
                  loadingIds={attachmentLoading}
                  onRequestPreview={onRequestAttachmentPreview}
                  onOpenLightbox={onOpenLightbox}
                  onOpenFile={onOpenInlineFilePreview}
                />
              )}
              {hasFileRefs && (
                <div className={`flex flex-wrap gap-1.5 ${hasAtts ? 'px-1.5 pt-1' : ''} ${displayBody ? 'mb-1.5' : ''}`}>
                  {parsedRefs.refs.map((ref) => (
                    <button
                      key={ref.path}
                      type="button"
                      data-testid="message-file-ref-pill"
                      title={isSimple ? ref.name : ref.path}
                      onClick={() => (ref.isImage || isLocalImageExt(ref.ext || ref.name) ? onOpenLocalImage(ref.path) : onOpenLocalFile(ref.path))}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/18 px-2.5 py-1 text-xs font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/28"
                    >
                      {renderRefFileIcon(ref, 12)}
                      <span className="max-w-[200px] truncate">{ref.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {displayBody && (
                <div className={`text-[15px] leading-relaxed whitespace-pre-wrap ${hasAtts ? 'px-1.5 pt-0.5 pb-1' : ''}`}>
                  {renderHighlightedMentions(displayBody, hostAgentNames)}
                </div>
              )}
            </div>
            {!isSimple && !isSharedView && (displayBody || m.text)?.trim() && (
              <div className="absolute right-2 -bottom-3 z-10 opacity-75 transition-opacity duration-150 md:pointer-events-none md:opacity-0 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100">
                <button
                  type="button"
                  onClick={() => onPinConstraint(displayBody || m.text)}
                  title="固定为「必须遵守」记忆（新开一轮时永久保留）"
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                >
                  <Pin size={10.5} />
                  <span>固定记忆</span>
                </button>
              </div>
            )}
          </div>
        </motion.div>,
      );
      continue;
    }

    const sender = agentById(m.from);
    const prev = curIdx > 0 ? visibleMessages[curIdx - 1].m : undefined;
    const cont = Boolean(prev && prev.from === m.from && !prev.relayMeta);

    nodes.push(
      <AgentMessageRow
        key={m.id}
        message={m}
        origIdx={origIdx}
        cont={cont}
        sender={sender}
        activeHost={activeHost}
        activeThread={activeThread}
        hostAgentNames={hostAgentNames}
        threads={threads}
        uiMode={uiMode}
        isSimple={isSimple}
        isApprovalExpanded={Boolean(expandedApprovals[m.id])}
        attachmentCache={attachmentCache}
        attachmentTextCache={attachmentTextCache}
        attachmentLoading={attachmentLoading}
        onToggleApprovalExpand={() => setExpandedApprovals((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
        onRequestAttachmentPreview={onRequestAttachmentPreview}
        onOpenLightbox={onOpenLightbox}
        onOpenInlineFilePreview={onOpenInlineFilePreview}
        onOpenLocalImage={onOpenLocalImage}
        onOpenLocalFile={onOpenLocalFile}
        onPinConstraint={onPinConstraint}
        onJumpThread={onJumpThread}
        onJumpToAttentionThread={onJumpToAttentionThread}
        onSwitchToGeek={onSwitchToGeek}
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
            onClick={() => {
              if (oldestDbId > 0) {
                fetchThreadMessages(activeThread.id, { beforeId: oldestDbId, limit: 30 });
              } else {
                fetchThreadMessages(activeThread.id, { limit: 30 });
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)]/85 px-3.5 py-1.5 text-xs font-medium text-[var(--ink-2)] shadow-2xs backdrop-blur-md transition hover:border-[var(--accent)]/40 hover:text-[var(--ink)] disabled:cursor-wait disabled:opacity-60"
          >
            {loadingOlder ? pick('加载中…', 'Loading…') : pick('加载更早消息', 'Load older messages')}
          </button>
        </div>
      )}
      {nodes}
      <ChatFeedTrailingCards
        activeHost={activeHost}
        activeThread={activeThread}
        agents={agents}
        isSimple={isSimple}
        highlightedStepId={highlightedStepId}
        renderedDeliverableIds={renderedDeliverableIds}
        renderedApproval={renderedApproval}
        agentById={agentById}
        onOpenLocalFile={onOpenLocalFile}
        onDownloadLocalFile={onDownloadLocalFile}
        onWorkflowAction={onWorkflowAction}
        onSetWorkflowPromptMode={onSetWorkflowPromptMode}
        onRelayCheckpointAction={onRelayCheckpointAction}
      />
    </>
  );
}
