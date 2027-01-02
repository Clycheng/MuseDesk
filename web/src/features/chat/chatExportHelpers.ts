import {
  buildSafeMarkdownFilename,
  formatExportTimestamp,
  redactSensitiveTokens,
  sanitizeMarkdownHeading,
  sanitizeMarkdownInline,
} from '@/lib/markdownExport';
import type { Agent, ChatMessage, MessageAttachment, Thread } from '@/types/musedesk';

export interface BuildThreadChatMarkdownArgs {
  thread: Thread;
  agents?: Agent[];
  isZh: boolean;
  generatedAtMs?: number;
}

export function buildThreadExportFilename(threadName?: string, nowMs = Date.now()): string {
  return buildSafeMarkdownFilename('thread', threadName, 'chat', nowMs);
}

export function isExportableChatMessage(msg: ChatMessage): boolean {
  const hasText = Boolean(msg.text?.trim());
  const hasAttachments = (msg.attachments?.length ?? 0) > 0;
  const hasCitations = (msg.citations?.length ?? 0) > 0;
  return hasText || hasAttachments || hasCitations;
}

export function getExportableChatMessages(thread: Thread | null | undefined): ChatMessage[] {
  return (thread?.messages ?? []).filter(isExportableChatMessage);
}

function extractAttachmentBasename(rawName: string): string {
  const parts = rawName.split(/[\\/]+/).filter(Boolean);
  const tail = parts[parts.length - 1] ?? rawName;
  return sanitizeMarkdownInline(tail) || 'attachment';
}

function formatAttachmentSize(bytes?: number): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatAttachmentSummary(att: MessageAttachment): string {
  const name = extractAttachmentBasename(att.name || '');
  const mime = sanitizeMarkdownInline(att.mimeType || '');
  const size = formatAttachmentSize(att.size);
  const meta = [mime, size].filter(Boolean).join(', ');
  return meta ? `${name} (${meta})` : name;
}

function resolveSenderLabel(msg: ChatMessage, agents: Agent[], isZh: boolean): string {
  if (msg.from === 'user') {
    return sanitizeMarkdownInline(msg.senderName || '') || (isZh ? '我' : 'User');
  }
  if (msg.from === 'system') return isZh ? '系统' : 'System';
  if (msg.from === 'relay') return isZh ? '协作中继' : 'Relay';

  const agent = agents.find((a) => a.id === msg.from || a.rawId === msg.from);
  const name = sanitizeMarkdownInline(agent?.name || msg.senderName || msg.from) || (isZh ? 'AI 成员' : 'Agent');
  const role = sanitizeMarkdownInline(agent?.role || '');
  const engine = sanitizeMarkdownInline(String(msg.engine || agent?.engine || ''));
  const showRole = Boolean(role) && role !== name && !name.includes(role);
  const titlePart = showRole ? `${name} · ${role}` : name;
  return engine ? `${titlePart} (${engine})` : titlePart;
}

export function buildThreadChatMarkdown({
  thread,
  agents = [],
  isZh,
  generatedAtMs = Date.now(),
}: BuildThreadChatMarkdownArgs): string {
  const title = sanitizeMarkdownHeading(thread.name, isZh ? '未命名对话' : 'Untitled Chat');
  const typeLabel = thread.type === 'group' ? (isZh ? '群聊' : 'Group') : (isZh ? '单聊' : 'DM');
  const exportedAt = formatExportTimestamp(Number.isFinite(generatedAtMs) && generatedAtMs > 0 ? generatedAtMs : Date.now());
  const messages = getExportableChatMessages(thread);

  const lines: string[] = [
    `# ${title}`,
    '',
    `- ${isZh ? '会话类型' : 'Thread Type'}: ${typeLabel}`,
    `- ${isZh ? '导出时间' : 'Exported'}: ${exportedAt}`,
    `- ${isZh ? '已加载消息数' : 'Loaded Messages'}: ${messages.length}`,
  ];

  for (const msg of messages) {
    const sender = resolveSenderLabel(msg, agents, isZh);
    const ts = msg.ts ? formatExportTimestamp(msg.ts) : '';
    const interruptedTag = msg.interrupted ? (isZh ? ' [已中断]' : ' [Interrupted]') : '';
    lines.push('', `### ${sender}${ts ? ` · ${ts}` : ''}${interruptedTag}`);

    const body = redactSensitiveTokens(msg.text ?? '', { preserveNewlines: true }).trimEnd();
    if (body) lines.push('', body);
    if (msg.textTruncated) {
      lines.push('', isZh ? '> [注：该消息正文已截断，未展开全文]' : '> [Note: Message body was truncated]');
    }

    if ((msg.attachments?.length ?? 0) > 0) {
      lines.push('', isZh ? '**附件：**' : '**Attachments:**');
      for (const att of msg.attachments ?? []) {
        lines.push(`- ${formatAttachmentSummary(att)}`);
      }
    }

    if ((msg.citations?.length ?? 0) > 0) {
      lines.push('', isZh ? '**引用：**' : '**Citations:**');
      for (const cit of msg.citations ?? []) {
        const kind = sanitizeMarkdownInline(cit.kind || '') || 'ref';
        const citTitle = sanitizeMarkdownInline(cit.title || '') || sanitizeMarkdownInline(cit.id || '') || 'item';
        lines.push(`- ${kind}: ${citTitle}`);
      }
    }
  }

  return `${lines.join('\n')}\n`;
}
