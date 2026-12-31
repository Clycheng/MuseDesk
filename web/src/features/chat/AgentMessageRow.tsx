import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, ChevronDown, History, Loader2, Pin, Sparkles } from 'lucide-react';
import { APPLE_SPRING, getEngineInfo } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AIBadge } from '@/components/AIBadge';
import { AttachmentGallery } from '@/components/AttachmentGallery';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import { PlatformAdminPlanCard, PlatformAdminReceiptCard } from '@/components/PlatformAdminCards';
import { parseLegacySteps, WorkLogCard } from '@/components/WorkLogCard';
import { ApprovalMessageCard } from '@/features/chat/ApprovalMessageCard';
import { CollapsibleMessageBody } from '@/features/chat/CollapsibleMessageBody';
import { InlineLocalImageStrip, type InlineLocalImageItem } from '@/features/chat/InlineLocalImageStrip';
import { extractRulePinText } from '@/features/chat/messageDetails';
import { RelayReceiptList } from '@/features/chat/RelayMessageCard';
import { isSharedMemberHost } from '@/features/team/teamApi';
import type { LocalImageCacheItem } from '@/stores/slices/types';
import { messageLazyKey } from '@/stores/slices/wsDispatchMessagesPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

export function hasVisibleAgentMessageContent(m: ChatMessage): boolean {
  if (m.text && m.text.trim().length > 0) return true;
  if (m.citations && m.citations.length > 0) return true;
  const workLogEntries = m.workLog && m.workLog.length > 0 ? m.workLog : parseLegacySteps(m.steps);
  if (workLogEntries.length > 0) return true;
  if ((m.stepCount ?? 0) > 0 && Boolean(m.dbId)) return true;
  if (m.thought && m.thought.trim().length > 0) return true;
  if (m.attachments && m.attachments.length > 0) return true;
  if (m.approval && (m.approval.kind === 'platform_admin_plan' || !m.approval.done)) return true;
  if (m.relayReceipts && m.relayReceipts.length > 0) return true;
  if (m.adminReceipts && m.adminReceipts.length > 0) return true;
  return false;
}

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
}

export function AgentMessageRow({
  message: m,
  origIdx,
  cont,
  sender,
  activeHost,
  activeThread,
  hostAgentNames,
  threads,
  uiMode,
  isSimple,
  isApprovalExpanded,
  attachmentCache,
  attachmentTextCache,
  attachmentLoading,
  localImageCache = {},
  onToggleApprovalExpand,
  onRequestAttachmentPreview,
  onOpenLightbox,
  onOpenInlineFilePreview,
  onOpenLocalImage,
  onOpenLocalFile,
  onPinConstraint,
  onJumpThread,
  onJumpToAttentionThread,
  onSwitchToGeek,
  onAnswerPermission,
}: AgentMessageRowProps) {
  const { pick } = useT();
  const [autoExpandSteps, setAutoExpandSteps] = useState(false);
  const lazyKey = m.dbId ? messageLazyKey(activeThread.id, m.dbId) : '';
  const loadingSteps = useWorkspaceStore((s) => Boolean(lazyKey && s.loadingStepsByMsg[lazyKey]));
  const loadingBody = useWorkspaceStore((s) => Boolean(lazyKey && s.loadingBodyByMsg[lazyKey]));
  const fetchMessageSteps = useWorkspaceStore((s) => s.fetchMessageSteps);
  const fetchMessageBody = useWorkspaceStore((s) => s.fetchMessageBody);
  const eng = m.engine || sender?.engine || 'Antigravity';
  const workLogEntries = m.workLog && m.workLog.length > 0 ? m.workLog : parseLegacySteps(m.steps);
  const hasText = Boolean(m.text && m.text.trim());
  const hasThought = Boolean(m.thought && m.thought.trim());
  const showLazyStepsPill =
    workLogEntries.length === 0 && !m.steps && (m.stepCount ?? 0) > 0 && Boolean(m.dbId);

  if (!hasVisibleAgentMessageContent(m)) return null;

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
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-2)]">
          <AgentAvatar name={sender?.name || 'A'} grad={sender?.grad || 0} size={24} />
          <span className="font-semibold text-[var(--ink)]">{sender?.name || (isSimple ? pick('成员', 'Member') : 'Agent')}</span>
          {isSimple && sender && <AIBadge />}
          {!isSimple && <EnginePill engine={eng} info={getEngineInfo(activeHost, eng)} />}
          {activeThread.type === 'group' && activeThread.lead === sender?.id && (
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold">{pick('组长', 'Lead')}</span>
          )}
        </div>
      )}
      <div className="flex w-full min-w-0 flex-col items-start gap-1.5">
        {m.citations && m.citations.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {m.citations.map((c, cIdx) => (
              <motion.span
                key={`${c.kind}-${c.id}-${cIdx}`}
                initial={{ opacity: 0, scale: 0.88, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ ...APPLE_SPRING, delay: cIdx * 0.05 }}
                title={c.summary || c.title}
                className={`pill-sheen inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                  c.kind === 'skill'
                    ? 'bg-violet-500/12 text-violet-600 dark:text-violet-300'
                    : 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
                }`}
              >
                {c.kind === 'skill' ? <Sparkles size={11} /> : <History size={11} />}
                {c.title}
              </motion.span>
            ))}
          </div>
        )}
        {(workLogEntries.length > 0 || hasThought) && (
          <WorkLogCard
            entries={workLogEntries}
            thought={m.thought}
            streaming={Boolean(m.streaming)}
            hasFinalText={hasText}
            defaultExpanded={autoExpandSteps}
            uiMode={uiMode}
            onSwitchToGeek={onSwitchToGeek}
          />
        )}
        {showLazyStepsPill && m.dbId && (
          <div className="w-full max-w-[min(620px,85vw)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]/85 shadow-2xs backdrop-blur-xl">
            <button
              type="button"
              data-testid="lazy-steps-btn"
              disabled={loadingSteps}
              onClick={() => {
                if (!m.dbId) return;
                setAutoExpandSteps(true);
                fetchMessageSteps(activeThread.id, m.dbId);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-[var(--fill-2)]/70 disabled:cursor-wait"
            >
              {loadingSteps ? (
                <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
              ) : (
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#34c759]/15 text-[#34c759]">
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">
                {loadingSteps
                  ? pick(`正在加载 ${m.stepCount} 个步骤…`, `Loading ${m.stepCount} steps…`)
                  : pick(`已完成 ${m.stepCount} 个步骤`, `Completed ${m.stepCount} steps`)}
              </span>
              <ChevronDown size={13} className="shrink-0 text-[var(--ink-3)]" />
            </button>
          </div>
        )}
        {m.attachments && m.attachments.length > 0 && (
          <AttachmentGallery
            attachments={m.attachments}
            variant="agent"
            cache={attachmentCache}
            textCache={attachmentTextCache}
            loadingIds={attachmentLoading}
            onRequestPreview={onRequestAttachmentPreview}
            onOpenLightbox={onOpenLightbox}
            onOpenFile={onOpenInlineFilePreview}
          />
        )}
        {hasText && (
          <div className="group/bubble relative max-w-full">
            <div className="max-w-full overflow-hidden rounded-[20px] rounded-tl-md bg-[var(--bubble-in)] px-4 py-3 shadow-xs ring-1 ring-black/5 dark:ring-white/8">
              <CollapsibleMessageBody
                text={m.text}
                streaming={Boolean(m.streaming)}
                agentNames={hostAgentNames}
                onOpenLocalImage={onOpenLocalImage}
                onOpenLocalFile={onOpenLocalFile}
              />
              {m.textTruncated && m.dbId && (
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--sep)] pt-2">
                  <span className="text-[11.5px] text-[var(--ink-3)]">
                    {pick('长文已折叠以加速加载', 'Long message folded for fast sync')}
                  </span>
                  <button
                    type="button"
                    data-testid="lazy-body-btn"
                    disabled={loadingBody}
                    onClick={() => m.dbId && fetchMessageBody(activeThread.id, m.dbId)}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 disabled:cursor-wait disabled:opacity-60 dark:text-[#60a5fa]"
                  >
                    {loadingBody ? (
                      <>
                        <Loader2 size={11} className="animate-spin" />
                        <span>{pick('加载中…', 'Loading…')}</span>
                      </>
                    ) : (
                      <span>{pick('查看完整长文', 'View full message')}</span>
                    )}
                  </button>
                </div>
              )}
            </div>
            {!m.streaming && m.text.trim() && (
              <div className="mt-1.5 flex justify-start md:pointer-events-none md:absolute md:-bottom-3 md:left-2 md:z-10 md:mt-0 md:opacity-0 md:transition-opacity md:duration-150 md:group-hover/bubble:pointer-events-auto md:group-hover/bubble:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100">
                <button
                  type="button"
                  data-testid="save-message-memory-btn"
                  onClick={() => onPinConstraint(extractRulePinText(m.text))}
                  title="存为当前空间长期规则（永久保留且严格隔离在当前空间）"
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-2 text-[11px] font-medium text-[var(--ink-2)] shadow-xs backdrop-blur-md transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                >
                  <Pin size={10.5} />
                  <span>存为空间规则</span>
                </button>
              </div>
            )}
          </div>
        )}
        {hasText && !m.streaming && onOpenLocalImage && !isSharedMemberHost(activeHost) && (
          <InlineLocalImageStrip
            text={m.text}
            localImageCache={localImageCache}
            onOpenLocalImage={onOpenLocalImage}
          />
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
          <PlatformAdminPlanCard
            approval={m.approval}
            uiMode={uiMode}
            onAnswer={(allow) => onAnswerPermission(activeThread.id, origIdx, allow, false)}
          />
        )}
        <ApprovalMessageCard
          message={m}
          isSimple={isSimple}
          isOpen={isApprovalExpanded}
          onToggleExpand={onToggleApprovalExpand}
          onAnswer={(allow, trustTarget) => onAnswerPermission(activeThread.id, origIdx, allow, trustTarget)}
        />
      </div>
    </motion.div>
  );
}
