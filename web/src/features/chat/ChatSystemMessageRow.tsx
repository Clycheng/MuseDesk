import { Info } from 'lucide-react';
import { isRelayPausedMessage } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import {
  formatRelayPausedPillText,
  shouldHideTrailingRelayPausePill,
} from '@/components/GroupRelayCheckpointCard';
import { HandoffDividerCard, isHandoffDividerMessage } from '@/components/ContextHealthPill';
import { AutopilotSummaryCard } from '@/features/chat/AutopilotSummaryCard';
import { CollabNoticeBanner, parseCollabSystemNotice } from '@/features/chat/CollabNoticeBanner';
import { parseAutopilotSummaryNotice } from '@/features/group/drawers/groupAutopilotHelpers';
import type { ChatMessage, Thread } from '@/types/musedesk';

export interface ChatSystemMessageRowProps {
  message: ChatMessage;
  activeThread: Thread;
  uiMode: UIMode;
  onOpenMemory: () => void;
}

export function ChatSystemMessageRow({
  message,
  activeThread,
  uiMode,
  onOpenMemory,
}: ChatSystemMessageRowProps) {
  const { locale } = useT();
  const collabNotice = parseCollabSystemNotice(message.text || '');
  const autopilotSummary = parseAutopilotSummaryNotice(message.text || '');

  if (isHandoffDividerMessage(message.text)) {
    return <HandoffDividerCard text={message.text} uiMode={uiMode} onOpenMemory={onOpenMemory} />;
  }
  if (collabNotice) {
    return <CollabNoticeBanner notice={collabNotice} />;
  }
  if (autopilotSummary) {
    return <AutopilotSummaryCard summary={autopilotSummary} />;
  }
  if (/不支持工具调用|does not support tool calling/i.test(message.text || '')) {
    return (
      <div
        data-testid="tools-degraded-notice"
        className="mx-auto flex max-w-[min(520px,92%)] items-start gap-2 rounded-2xl border border-amber-500/20 bg-amber-500/[0.08] px-3.5 py-2 text-left text-xs leading-relaxed text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/12 dark:text-amber-200"
      >
        <Info size={14} className="mt-0.5 shrink-0" />
        <span>{message.text}</span>
      </div>
    );
  }

  const isRelayPaused = isRelayPausedMessage(message);
  const msgPos = activeThread.messages.lastIndexOf(message);
  const trailing = activeThread.messages.slice(msgPos + 1);
  const isLastRelayPause = isRelayPaused && !trailing.some(isRelayPausedMessage);
  if (shouldHideTrailingRelayPausePill(message, isLastRelayPause, activeThread.relayCheckpoint)) {
    return null;
  }

  const showActiveRed =
    isRelayPaused &&
    activeThread.relayCheckpoint === undefined &&
    isLastRelayPause &&
    !trailing.some((x) => x.from === 'user');

  return (
    <div
      data-relay-paused-card={showActiveRed ? 'true' : undefined}
      className={`self-center rounded-full px-3 py-1 text-xs ${
        showActiveRed
          ? 'bg-[#fee2e2] font-medium text-[#991b1b] dark:bg-[#3a1618] dark:text-[#fca5a5]'
          : 'bg-[var(--fill-2)] text-[var(--ink-2)]'
      }`}
    >
      {isRelayPaused ? formatRelayPausedPillText(message.text, locale) : message.text}
    </div>
  );
}
