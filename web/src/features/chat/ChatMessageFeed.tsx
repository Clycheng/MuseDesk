import { type Dispatch, type MutableRefObject, type ReactNode, type RefObject, type SetStateAction, useMemo } from 'react';
import { WorkflowApprovalCard, WorkflowDeliverableCard, WorkflowProcessFold } from '@/components/WorkflowCards';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { ChatFeedTrailingCards } from '@/features/chat/ChatFeedTrailingCards';
import { ChatSystemMessageRow } from '@/features/chat/ChatSystemMessageRow';
import { ChatUserMessageRow } from '@/features/chat/ChatUserMessageRow';
import { renderRefFileIcon } from '@/features/chat/chatHelpers';
import { buildChatFeedPlan, type SessionDividerAnchor } from '@/features/chat/chatMessageFeedLogic';
import type { InlineLocalImageItem } from '@/features/chat/InlineLocalImageStrip';
import { RelayIncomingMessageCard } from '@/features/chat/RelayMessageCard';
import { useChatFeedTopLoader } from '@/features/chat/useChatFeedTopLoader';
import { formatSenderIdentityBadge } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import { toggleStarredMessage, useStarredMessages } from '@/lib/starredMessages';
import type { UIMode } from '@/lib/uiMode';
import { extractUserMessageFileRefs } from '@/lib/workspaceFiles';
import type { LocalImageCacheItem } from '@/stores/slices/types';
import { getMinDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

export interface ChatMessageFeedProps {
  activeHost: Host; activeThread: Thread; agents: Agent[]; hostAgents: Agent[]; threads: Thread[];
  uiMode: UIMode; isSimple: boolean; sessionDividerAnchor: SessionDividerAnchor; highlightedStepId: string | null;
  highlightedMessageId?: string | null;
  feedRef?: RefObject<HTMLDivElement | null>; autoFollowRef?: MutableRefObject<boolean>;
  expandedApprovals: Record<string, boolean>; setExpandedApprovals: Dispatch<SetStateAction<Record<string, boolean>>>;
  attachmentCache: Record<string, string>; attachmentTextCache: Record<string, string>; attachmentLoading: Record<string, boolean>;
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
  onQuoteReply?: (quoteBlock: string) => void;
  onFlash?: (msg: string) => void;
}

export function ChatMessageFeed(props: ChatMessageFeedProps) {
  const {
    activeHost, activeThread, agents, hostAgents, threads, uiMode, isSimple,
    sessionDividerAnchor, highlightedStepId, highlightedMessageId, feedRef, autoFollowRef, expandedApprovals, setExpandedApprovals,
    attachmentCache, attachmentTextCache, attachmentLoading, localImageCache, agentById, isHiddenCompletedApproval,
    onRequestAttachmentPreview, onOpenLightbox, onOpenInlineFilePreview, onOpenLocalImage,
    onOpenLocalFile, onDownloadLocalFile, onOpenMemory, onPinConstraint, onJumpThread,
    onJumpToAttentionThread, onSwitchToGeek, onAnswerPermission, onWorkflowAction,
    onSetWorkflowPromptMode, onRelayCheckpointAction, onQuoteReply, onFlash,
  } = props;
  const { pick, locale } = useT();
  const loadingOlder = useWorkspaceStore((s) => Boolean(s.loadingOlderByThread[activeThread.id]));
  const fetchThreadMessages = useWorkspaceStore((s) => s.fetchThreadMessages);
  const starredItems = useStarredMessages(activeHost.id, activeThread.id);
  const starredIdSet = useMemo(() => new Set(starredItems.map((it) => it.messageId)), [starredItems]);
  const handleToggleStar = (msg: ChatMessage, senderLabel: string, rawText: string) => {
    const res = toggleStarredMessage(activeHost.id, activeThread.id, { messageId: msg.id, dbId: msg.dbId, senderLabel, rawText, ts: msg.ts });
    onFlash?.(res.starred ? pick('已收藏消息', 'Message starred') : pick('已取消收藏', 'Message unstarred'));
  };
  const oldestDbId = getMinDbId(activeThread.messages);
  const activeWf = activeThread.type === 'group' ? activeThread.workflow : undefined;
  const hostAgentNames = hostAgents.map((a) => a.name).filter(Boolean);
  const topLoader = useChatFeedTopLoader({
    threadId: activeThread.id,
    messageCount: activeThread.messages.length,
    oldestDbId,
    hasMoreBefore: Boolean(activeThread.hasMoreBefore),
    loadingOlder,
    feedRef,
    autoFollowRef,
    fetchThreadMessages,
  });
  const plan = buildChatFeedPlan(activeThread.messages, {
    threadId: activeThread.id,
    workflow: activeWf,
    isSimple,
    sessionDividerAnchor,
    isHiddenCompletedApproval,
    windowSize: topLoader.visibleLimit,
    highlightedStepId,
    forceIncludeMessageId: topLoader.revealMessageId,
    forceIncludeDbId: topLoader.revealDbId,
  });
  topLoader.syncHiddenMemoryCount(plan.hiddenMemoryCount);
  const canLoadOlder = (plan.hiddenMemoryCount > 0 || Boolean(activeThread.hasMoreBefore)) && plan.visibleCount > 0;
  const wrapHighlighted = (msgId: string, key: string, node: ReactNode) =>
    highlightedMessageId && highlightedMessageId === msgId ? (
      <div key={key} data-message-id={msgId} data-search-highlighted="true" className="rounded-2xl ring-2 ring-[var(--accent)]/60 ring-offset-2 ring-offset-[var(--bg)] transition-shadow">
        {node}
      </div>
    ) : node;

  return (
    <>
      {canLoadOlder && (
        <div className="mb-2 flex justify-center">
          <button
            type="button" data-testid="load-older-messages-btn" disabled={loadingOlder}
            onClick={topLoader.handleManualLoadOlder}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)]/85 px-3.5 py-1.5 text-xs font-medium text-[var(--ink-2)] shadow-2xs backdrop-blur-md transition hover:border-[var(--accent)]/40 hover:text-[var(--ink)] disabled:cursor-wait disabled:opacity-60"
          >
            {loadingOlder
              ? pick('加载中…', 'Loading…')
              : plan.hiddenMemoryCount > 0
                ? pick(`上滑或点击查看更早消息（还有 ${plan.hiddenMemoryCount} 条）`, `Load older messages (${plan.hiddenMemoryCount} cached)`)
                : pick('加载更早消息', 'Load older messages')}
          </button>
        </div>
      )}
      {plan.items.map((item) => {
        if (item.kind === 'divider') {
          return (
            <div key={item.key} data-testid="new-messages-divider" className="my-3 flex items-center gap-3">
              <div className="h-px flex-1 bg-[var(--accent)]/25" />
              <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                {pick('以下为新消息', 'New messages')}
              </span>
              <div className="h-px flex-1 bg-[var(--accent)]/25" />
            </div>
          );
        }
        if (item.kind === 'workflow_fold') return <WorkflowProcessFold key={item.key} messages={item.messages} agents={agents} />;
        if (item.kind === 'deliverable' && activeWf) {
          const { entry, isAwaitingApproval } = item;
          return (
            <div key={item.key} className="w-full">
              <WorkflowDeliverableCard
                deliverable={entry.deliverable} step={entry.step} stepIndex={entry.stepIndex}
                totalSteps={activeWf.steps.length} agent={agentById(entry.deliverable.agentId)}
                isSimple={isSimple} highlighted={highlightedStepId === entry.deliverable.stepId}
                onPreviewFile={onOpenLocalFile} onDownloadFile={onDownloadLocalFile}
              />
              {isAwaitingApproval && (
                <WorkflowApprovalCard
                  workflow={activeWf} agents={agents}
                  onApprove={() => { onSetWorkflowPromptMode(null); onWorkflowAction(activeThread.id, 'approve'); }}
                  onRequestRevise={() => onSetWorkflowPromptMode('revise')}
                />
              )}
            </div>
          );
        }
        if (item.kind === 'system') {
          return wrapHighlighted(item.message.id, item.key, <ChatSystemMessageRow key={item.key} message={item.message} activeThread={activeThread} uiMode={uiMode} onOpenMemory={onOpenMemory} />);
        }
        if (item.kind === 'relay') {
          return wrapHighlighted(item.message.id, item.key, <RelayIncomingMessageCard key={item.key} message={item.message} threads={threads} hostAgents={hostAgents} isSimple={isSimple} renderRefFileIcon={renderRefFileIcon} onJumpThread={onJumpThread} onOpenLocalImage={onOpenLocalImage} onOpenLocalFile={onOpenLocalFile} />);
        }
        if (item.kind === 'user') {
          const parsedRefs = extractUserMessageFileRefs(item.message.text || '');
          const cleanBody = parsedRefs.refs.length > 0 ? parsedRefs.body : item.message.text;
          const userLabel = formatSenderIdentityBadge(item.message, locale !== 'en')?.label || (locale !== 'en' ? '我' : 'User');
          return wrapHighlighted(item.message.id, item.key, <ChatUserMessageRow key={item.key} message={item.message} activeHost={activeHost} hostAgentNames={hostAgentNames} isSimple={isSimple} attachmentCache={attachmentCache} attachmentTextCache={attachmentTextCache} attachmentLoading={attachmentLoading} onRequestAttachmentPreview={onRequestAttachmentPreview} onOpenLightbox={onOpenLightbox} onOpenInlineFilePreview={onOpenInlineFilePreview} onOpenLocalImage={onOpenLocalImage} onOpenLocalFile={onOpenLocalFile} onPinConstraint={onPinConstraint} onQuoteReply={onQuoteReply} onFlash={onFlash} isStarred={starredIdSet.has(item.message.id)} onToggleStar={() => handleToggleStar(item.message, userLabel, cleanBody)} />);
        }
        if (item.kind !== 'agent') return null;
        const agentSender = agentById(item.message.from);
        return wrapHighlighted(
          item.message.id,
          item.key,
          <AgentMessageRow
            key={item.key} message={item.message} origIdx={item.origIdx} cont={item.cont}
            sender={agentSender} activeHost={activeHost} activeThread={activeThread} hostAgentNames={hostAgentNames}
            threads={threads} uiMode={uiMode} isSimple={isSimple} isApprovalExpanded={Boolean(expandedApprovals[item.message.id])}
            attachmentCache={attachmentCache} attachmentTextCache={attachmentTextCache} attachmentLoading={attachmentLoading}
            localImageCache={localImageCache}
            onToggleApprovalExpand={() => setExpandedApprovals((p) => ({ ...p, [item.message.id]: !p[item.message.id] }))}
            onRequestAttachmentPreview={onRequestAttachmentPreview} onOpenLightbox={onOpenLightbox}
            onOpenInlineFilePreview={onOpenInlineFilePreview} onOpenLocalImage={onOpenLocalImage}
            onOpenLocalFile={onOpenLocalFile} onPinConstraint={onPinConstraint} onJumpThread={onJumpThread}
            onJumpToAttentionThread={onJumpToAttentionThread} onSwitchToGeek={onSwitchToGeek} onAnswerPermission={onAnswerPermission}
            onQuoteReply={onQuoteReply} onFlash={onFlash}
            isStarred={starredIdSet.has(item.message.id)}
            onToggleStar={() => handleToggleStar(item.message, agentSender?.name || item.message.senderName || item.message.from, item.message.text)}
          />,
        );
      })}
      <ChatFeedTrailingCards
        activeHost={activeHost} activeThread={activeThread} agents={agents} isSimple={isSimple}
        highlightedStepId={highlightedStepId} renderedDeliverableIds={plan.renderedDeliverableIds}
        renderedApproval={plan.renderedApproval} agentById={agentById} onOpenLocalFile={onOpenLocalFile}
        onDownloadLocalFile={onDownloadLocalFile} onWorkflowAction={onWorkflowAction}
        onSetWorkflowPromptMode={onSetWorkflowPromptMode} onRelayCheckpointAction={onRelayCheckpointAction}
      />
    </>
  );
}
