import { parseLegacySteps } from '@/components/WorkLogCard';
import type { ChatMessage, EngineKey, WorkLogEntry } from '@/types/musedesk';

export interface AgentMessageViewState {
  eng: EngineKey;
  workLogEntries: WorkLogEntry[];
  hasText: boolean;
  hasThought: boolean;
  showLazyStepsPill: boolean;
  showPinRuleButton: boolean;
  showInlineLocalImages: boolean;
}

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

export function deriveAgentMessageViewState(params: {
  message: ChatMessage;
  senderEngine?: EngineKey;
  hasLocalImageHandler?: boolean;
  isSharedMember?: boolean;
}): AgentMessageViewState {
  const { message: m, senderEngine, hasLocalImageHandler, isSharedMember } = params;
  const eng: EngineKey = m.engine || senderEngine || 'Antigravity';
  const workLogEntries = m.workLog && m.workLog.length > 0 ? m.workLog : parseLegacySteps(m.steps);
  const hasText = Boolean(m.text && m.text.trim());
  const hasThought = Boolean(m.thought && m.thought.trim());
  const showLazyStepsPill = workLogEntries.length === 0 && !m.steps && (m.stepCount ?? 0) > 0 && Boolean(m.dbId);
  const showPinRuleButton = Boolean(!m.streaming && hasText);
  const showInlineLocalImages = Boolean(hasText && !m.streaming && hasLocalImageHandler && !isSharedMember);
  return { eng, workLogEntries, hasText, hasThought, showLazyStepsPill, showPinRuleButton, showInlineLocalImages };
}
