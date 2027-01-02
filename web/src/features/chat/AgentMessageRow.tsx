import { useState } from 'react';
import { motion } from 'framer-motion';
import { Loader2, Star } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AttachmentGallery } from '@/components/AttachmentGallery';
import { PlatformAdminPlanCard, PlatformAdminReceiptCard } from '@/components/PlatformAdminCards';
import { WorkLogCard } from '@/components/WorkLogCard';
import { AgentMessageCitations, AgentMessageHeader, AgentMessageLazyStepsPill } from '@/features/chat/AgentMessageMetaBlocks';
import { deriveAgentMessageViewState, hasVisibleAgentMessageContent } from '@/features/chat/agentMessageRowHelpers';
import { ApprovalMessageCard } from '@/features/chat/ApprovalMessageCard';
import { CollapsibleMessageBody } from '@/features/chat/CollapsibleMessageBody';
import { InlineLocalImageStrip, type InlineLocalImageItem } from '@/features/chat/InlineLocalImageStrip';
import { MessageBubbleActionsBar } from '@/features/chat/MessageBubbleActionsBar';
import { extractRulePinText } from '@/features/chat/messageDetails';
import { buildQuotedReplyText } from '@/features/chat/messageQuickActions';
import { RelayReceiptList } from '@/features/chat/RelayMessageCard';
import { isSharedMemberHost } from '@/features/team/teamApi';
import type { LocalImageCacheItem } from '@/stores/slices/types';
import { messageLazyKey } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

export { hasVisibleAgentMessageContent };

export interface AgentMessageRowProps {
  message: ChatMessage;
  origIdx: number;
  cont: boolean;
  sender: Agent | undefined;
  activeHost: Host;
  activeThread: Thread;
  hostAgentNames: string[];
  threads: Thread[];
  uiMode: UIMode;
  isSimple: boolean;
  isApprovalExpanded: boolean;
  attachmentCache: Record<string, string>;
  attachmentTextCache: Record<string, string>;
  attachmentLoading: Record<string, boolean>;
  localImageCache?: Record<string, LocalImageCacheItem>;
  onToggleApprovalExpand: () => void;
  onRequestAttachmentPreview: (attachmentId: string) => void;
  onOpenLightbox: (url: string, urls?: string[], activeIndex?: number) => void;
  onOpenInlineFilePreview: (file: { name: string; mimeType?: string; size?: number; textContent?: string; dataUrl: string }) => void;
  onOpenLocalImage: (path: string, gallery?: InlineLocalImageItem[]) => void;
  onOpenLocalFile: (path: string) => void;
  onPinConstraint: (text: string) => void;
  onJumpThread: (threadId: string) => void;
  onJumpToAttentionThread: (threadId: string) => void;
  onSwitchToGeek: () => void;
  onAnswerPermission: (threadId: string, msgIndex: number, allow: boolean, trustTarget?: boolean) => void;
  onQuoteReply?: (quoteBlock: string) => void;
  onFlash?: (msg: string) => void;
  isStarred?: boolean;
  onToggleStar?: () => void;
}

export function AgentMessageRow(props: AgentMessageRowProps) {
  const {
    message: m, origIdx, cont, sender, activeHost, activeThread, hostAgentNames, threads,
    uiMode, isSimple, isApprovalExpanded, attachmentCache, attachmentTextCache, attachmentLoading,
    localImageCache = {}, onToggleApprovalExpand, onRequestAttachmentPreview, onOpenLightbox,
    onOpenInlineFilePreview, onOpenLocalImage, onOpenLocalFile, onPinConstraint, onJumpThread,
    onJumpToAttentionThread, onSwitchToGeek, onAnswerPermission, onQuoteReply, onFlash, isStarred, onToggleStar,
  } = props;
  const { pick, locale } = useT();
  const [autoExpandSteps, setAutoExpandSteps] = useState(false);
  const lazyKey = m.dbId ? messageLazyKey(activeThread.id, m.dbId) : '';
  const loadingSteps = useWorkspaceStore((s) => Boolean(lazyKey && s.loadingStepsByMsg[lazyKey]));
  const loadingBody = useWorkspaceStore((s) => Boolean(lazyKey && s.loadingBodyByMsg[lazyKey]));
  const fetchMessageSteps = useWorkspaceStore((s) => s.fetchMessageSteps);
  const fetchMessageBody = useWorkspaceStore((s) => s.fetchMessageBody);

  if (!hasVisibleAgentMessageContent(m)) return null;

  const isSharedView = isSharedMemberHost(activeHost);
  const { eng, workLogEntries, hasText, hasThought, showLazyStepsPill, showPinRuleButton, showInlineLocalImages } =
    deriveAgentMessageViewState({ message: m, senderEngine: sender?.engine, hasLocalImageHandler: Boolean(onOpenLocalImage), isSharedMember: isSharedView });

  return (
    <motion.div
      data-testid="agent-message-item"
      data-message-id={m.id}
      data-message-db-id={m.dbId ?? undefined}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex w-full min-w-0 flex-col items-start gap-1.5 hover:z-10 ${cont ? '-mt-2' : ''}`}
    >
      {!cont && (
        <AgentMessageHeader sender={sender} activeHost={activeHost} activeThread={activeThread} eng={eng} isSimple={isSimple} />
      )}
      <div className="flex w-full min-w-0 flex-col items-start gap-1.5">
        {m.citations && m.citations.length > 0 && <AgentMessageCitations citations={m.citations} />}
        {(workLogEntries.length > 0 || hasThought) && (
          <WorkLogCard
            entries={workLogEntries} thought={m.thought} streaming={Boolean(m.streaming)}
            interrupted={Boolean(m.interrupted)} hasFinalText={hasText} defaultExpanded={autoExpandSteps}
            uiMode={uiMode} onSwitchToGeek={onSwitchToGeek}
          />
        )}
        {showLazyStepsPill && m.dbId && (
          <AgentMessageLazyStepsPill
            stepCount={m.stepCount} loadingSteps={loadingSteps}
            onLoadSteps={() => { if (!m.dbId) return; setAutoExpandSteps(true); fetchMessageSteps(activeThread.id, m.dbId); }}
          />
        )}
        {m.attachments && m.attachments.length > 0 && (
          <AttachmentGallery
            attachments={m.attachments} variant="agent" cache={attachmentCache} textCache={attachmentTextCache}
            loadingIds={attachmentLoading} onRequestPreview={onRequestAttachmentPreview}
            onOpenLightbox={onOpenLightbox} onOpenFile={onOpenInlineFilePreview}
          />
        )}
        {hasText && (
          <div className="group/bubble relative max-w-full">
            <div className={`max-w-full overflow-hidden rounded-[20px] rounded-tl-md bg-[var(--bubble-in)] px-4 py-3 shadow-xs ring-1 ${isStarred ? 'ring-amber-400/55' : 'ring-black/5 dark:ring-white/8'}`}>
              {isStarred && (
                <div data-testid="msg-starred-indicator" className="mb-1 inline-flex items-center gap-1 text-[10.5px] font-medium text-amber-600 dark:text-amber-300">
                  <Star size={10} className="fill-amber-400 text-amber-500" aria-hidden="true" />
                  <span>{pick('已收藏', 'Starred')}</span>
                </div>
              )}
              <CollapsibleMessageBody
                text={m.text} streaming={Boolean(m.streaming)} agentNames={hostAgentNames}
                onOpenLocalImage={onOpenLocalImage} onOpenLocalFile={onOpenLocalFile}
              />
              {m.textTruncated && m.dbId && (
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--sep)] pt-2">
                  <span className="text-[11.5px] text-[var(--ink-3)]">
                    {pick('长文已折叠以加速加载', 'Long message folded for fast sync')}
                  </span>
                  <button
                    type="button" data-testid="lazy-body-btn" disabled={loadingBody}
                    onClick={() => m.dbId && fetchMessageBody(activeThread.id, m.dbId)}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 disabled:cursor-wait disabled:opacity-60 dark:text-[#60a5fa]"
                  >
                    {loadingBody ? (<><Loader2 size={11} className="animate-spin" /><span>{pick('加载中…', 'Loading…')}</span></>) : (<span>{pick('查看完整长文', 'View full message')}</span>)}
                  </button>
                </div>
              )}
            </div>
            {!m.streaming && (
              <MessageBubbleActionsBar
                align="left" copyText={m.text} onFlash={onFlash}
                onQuoteReply={!isSharedView && onQuoteReply ? () => {
                  const q = buildQuotedReplyText({ rawText: m.text, senderLabel: sender?.name || m.senderName || m.from, mentionAgentName: activeThread.type === 'group' ? sender?.name : undefined, isZh: locale !== 'en' });
                  if (q) onQuoteReply(q);
                } : undefined}
                pinButton={showPinRuleButton ? { label: '存为空间规则', testId: 'save-message-memory-btn', title: '存为当前空间长期规则（永久保留且严格隔离在当前空间）', onClick: () => onPinConstraint(extractRulePinText(m.text)) } : undefined}
                starButton={onToggleStar ? { starred: Boolean(isStarred), onClick: onToggleStar } : undefined}
              />
            )}
          </div>
        )}
        {showInlineLocalImages && (
          <InlineLocalImageStrip text={m.text} localImageCache={localImageCache} onOpenLocalImage={onOpenLocalImage} />
        )}
        {m.relayReceipts && m.relayReceipts.length > 0 && (
          <RelayReceiptList receipts={m.relayReceipts} threads={threads} isSimple={isSimple} onJumpThread={onJumpThread} />
        )}
        {m.adminReceipts && m.adminReceipts.length > 0 && (
          <div className="mt-1 flex w-full max-w-[min(580px,94%)] flex-col gap-1.5">
            {m.adminReceipts.map((rcpt) => (
              <PlatformAdminReceiptCard key={rcpt.id} receipt={rcpt} threads={threads} onJumpToThread={onJumpToAttentionThread} />
            ))}
          </div>
        )}
        {m.approval?.kind === 'platform_admin_plan' && (
          <PlatformAdminPlanCard approval={m.approval} uiMode={uiMode} onAnswer={(allow) => onAnswerPermission(activeThread.id, origIdx, allow, false)} />
        )}
        <ApprovalMessageCard
          message={m} isSimple={isSimple} isOpen={isApprovalExpanded} onToggleExpand={onToggleApprovalExpand}
          onAnswer={(allow, trustTarget) => onAnswerPermission(activeThread.id, origIdx, allow, trustTarget)}
        />
      </div>
    </motion.div>
  );
}
