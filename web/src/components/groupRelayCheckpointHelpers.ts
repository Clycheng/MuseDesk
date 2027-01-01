import { isRelayPausedMessage } from '@musedesk/core';
import type { ChatMessage, RelayCheckpoint } from '@/types/musedesk';

export const SUBMIT_LOCK_TIMEOUT_MS = 6000;

export type RelayCheckpointAction = 'continue' | 'stop' | 'execution';

export function shouldHideTrailingRelayPausePill(
  msg: ChatMessage,
  isLastRelayPause: boolean,
  checkpoint?: RelayCheckpoint | null,
): boolean {
  return Boolean(checkpoint?.status === 'paused' && isLastRelayPause && isRelayPausedMessage(msg));
}

export function formatRelayPausedPillText(rawText: string, locale: string): string {
  const isZh = locale === 'zh-CN';
  const trimmed = String(rawText || '').trim();
  if (!isZh) return 'Group auto-relay paused at the checkpoint limit.';
  if (!trimmed) return '群聊协作已达本段上限并暂停，等待确认';
  return '群聊协作已达本段上限并暂停，等待确认';
}

export function deriveRelayCheckpointView(checkpoint: RelayCheckpoint, isZh: boolean) {
  const bonus = checkpoint.nextContinueBonus > 0 ? checkpoint.nextContinueBonus : 10;
  const executed = Math.max(0, checkpoint.executedTurns || 0);
  const pendingNames = Array.isArray(checkpoint.pendingAgentNames)
    ? checkpoint.pendingAgentNames.map((n) => String(n || '').trim()).filter(Boolean)
    : [];
  const summaryItems = Array.isArray(checkpoint.summaryItems) ? checkpoint.summaryItems.slice(0, 5) : [];
  const visibleNames = pendingNames.slice(0, 4);
  const extraCount = pendingNames.length > 4 ? pendingNames.length - 4 : 0;
  const formattedNames = isZh
    ? visibleNames.join('、') + (extraCount > 0 ? ` 等 ${pendingNames.length} 位` : '')
    : visibleNames.join(', ') + (extraCount > 0 ? ` +${extraCount} more` : '');
  return { bonus, executed, pendingNames, formattedNames, summaryItems };
}
